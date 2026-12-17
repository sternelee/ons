//! M4: device trust, E2EE content keys, pairing, rotation and demo remote
//! transport. Local files hold private material with 0600 permissions and are
//! never returned to TSX or sent over the network.

use std::{
    fs,
    path::PathBuf,
};

use serde_json::{Value, json};

use crate::security::{
    DeviceKeys, b64, b64_bytes, decrypt_payload, decrypt_string, derive_device_id,
    encrypt_payload, encrypt_string, now_ms, pairing_code, random_bytes, sign_command,
    sign_trust_certificate, unb64, unwrap_content_key, verify_command, verify_trust_certificate,
    wrap_content_key,
};
use crate::store::config_dir;

const INLINE_LIMIT: u64 = 5 * 1024 * 1024;
const TRANSFER_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_TRANSFER_SIZE: u64 = 100 * 1024 * 1024;

fn device_path() -> PathBuf {
    config_dir().join("device.json")
}

fn remote_path() -> PathBuf {
    config_dir().join("remote.json")
}

fn demo_devices_path() -> PathBuf {
    config_dir().join("demo-devices.json")
}

fn transfers_dir() -> PathBuf {
    config_dir().join("transfers")
}

fn write_secret(path: &PathBuf, value: &Value) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    }
    let tmp = path.with_file_name(format!(
        "{}.tmp.{}",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file"),
        std::process::id()
    ));
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("replace {}: {e}", path.display()))
}

fn read_json(path: &PathBuf) -> Option<Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
}

fn load_or_create_device() -> Result<DeviceKeys, String> {
    let path = device_path();
    if let Some(value) = read_json(&path) {
        return DeviceKeys::from_json(&value);
    }
    let device = DeviceKeys::generate();
    write_secret(&path, &device.secret_json())?;
    Ok(device)
}

struct RemoteState {
    content_key: [u8; 32],
    key_id: String,
    key_version: u32,
    created_at: u64,
    approved: Vec<Value>,
}

fn new_key(version: u32) -> ([u8; 32], String) {
    let key: [u8; 32] = random_bytes(32).try_into().unwrap();
    let id = format!("key-v{}-{}", version, hex::encode(&random_bytes(4)));
    (key, id)
}

fn load_or_create_state() -> Result<RemoteState, String> {
    let path = remote_path();
    if let Some(value) = read_json(&path) {
        let key_bytes = unb64(value.get("contentKey").and_then(Value::as_str).ok_or("remote.json missing contentKey")?)?;
        let content_key: [u8; 32] = key_bytes
            .as_slice()
            .try_into()
            .map_err(|_| "remote.json contentKey has wrong length".to_owned())?;
        return Ok(RemoteState {
            content_key,
            key_id: value.get("keyId").and_then(Value::as_str).unwrap_or("key-v1").to_owned(),
            key_version: value.get("keyVersion").and_then(Value::as_u64).unwrap_or(1) as u32,
            created_at: value.get("createdAt").and_then(Value::as_u64).unwrap_or_else(now_ms),
            approved: value.get("approvedDevices").and_then(Value::as_array).cloned().unwrap_or_default(),
        });
    }
    let (content_key, key_id) = new_key(1);
    let state = RemoteState {
        content_key,
        key_id,
        key_version: 1,
        created_at: now_ms(),
        approved: Vec::new(),
    };
    save_state(&state)?;
    Ok(state)
}

fn save_state(state: &RemoteState) -> Result<(), String> {
    let value = json!({
        "version": 1,
        "createdAt": state.created_at,
        "keyId": state.key_id,
        "keyVersion": state.key_version,
        "contentKey": b64(&state.content_key),
        "approvedDevices": state.approved,
        "seenCommands": [],
    });
    write_secret(&remote_path(), &value)
}

fn load_demo_devices() -> Value {
    read_json(&demo_devices_path()).unwrap_or_else(|| json!({}))
}

fn save_demo_devices(value: &Value) -> Result<(), String> {
    write_secret(&demo_devices_path(), value)
}

fn approved_summary(state: &RemoteState) -> Vec<Value> {
    let demo = load_demo_devices();
    state
        .approved
        .iter()
        .map(|d| {
            let is_demo = d
                .get("deviceId")
                .and_then(Value::as_str)
                .map(|id| demo.get(id).is_some())
                .unwrap_or(false);
            json!({
                "demo": is_demo,
                "deviceId": d.get("deviceId").cloned().unwrap_or(Value::Null),
                "name": d.get("name").cloned().unwrap_or(Value::Null),
                "signPublicKey": d.get("signPublicKey").cloned().unwrap_or(Value::Null),
                "wrapPublicKey": d.get("wrapPublicKey").cloned().unwrap_or(Value::Null),
                "approvedAt": d.get("approvedAt").cloned().unwrap_or(Value::Null),
                "code": d.get("code").cloned().unwrap_or(Value::Null),
                "keyId": d.get("keyId").cloned().unwrap_or(Value::Null),
                "keyVersion": d.get("keyVersion").cloned().unwrap_or(Value::Null),
            })
        })
        .collect()
}

fn cleanup_transfers() {
    let dir = transfers_dir();
    let Ok(entries) = fs::read_dir(&dir) else { return };
    let now = now_ms();
    for entry in entries.flatten() {
        let path = entry.path();
        if let Some(value) = read_json(&path) {
            let expires = value.get("expiresAt").and_then(Value::as_u64).unwrap_or(0);
            if expires != 0 && expires <= now {
                let _ = fs::remove_file(path);
            }
        }
    }
}

/// Sanitized device + host state for the Remote UI (never private keys).
pub fn info_json() -> String {
    match (load_or_create_device(), load_or_create_state()) {
        (Ok(device), Ok(state)) => {
            cleanup_transfers();
            json!({
                "ok": true,
                "device": {
                    "deviceId": device.device_id,
                    "signPublicKey": device.sign_public_b64(),
                    "wrapPublicKey": device.wrap_public_b64(),
                    "createdAt": device.created_at,
                    "backend": "software-ed25519+x25519",
                    "secureEnclave": false,
                },
                "host": {
                    "keyId": state.key_id,
                    "keyVersion": state.key_version,
                    "approvedCount": state.approved.len(),
                    "approvedDevices": approved_summary(&state),
                },
                "devicePath": device_path().display().to_string(),
                "remotePath": remote_path().display().to_string(),
            })
            .to_string()
        }
        (Err(error), _) | (_, Err(error)) => json!({ "ok": false, "error": error }).to_string(),
    }
}

pub fn pairing_code_for_json(payload_json: &str) -> String {
    let payload: Value = match serde_json::from_str(payload_json) {
        Ok(value) => value,
        Err(error) => return json!({ "ok": false, "error": format!("invalid device payload: {error}") }).to_string(),
    };
    let sign = match payload.get("signPublicKey").and_then(Value::as_str) {
        Some(v) => v,
        None => return json!({ "ok": false, "error": "payload missing signPublicKey" }).to_string(),
    };
    let wrap = match payload.get("wrapPublicKey").and_then(Value::as_str) {
        Some(v) => v,
        None => return json!({ "ok": false, "error": "payload missing wrapPublicKey" }).to_string(),
    };
    let host = match load_or_create_device() {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let their_id = match derive_device_id(sign, wrap) {
        Ok(id) => id,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let code = pairing_code(&host.sign_public_b64(), &host.wrap_public_b64(), sign, wrap);
    json!({
        "ok": true,
        "code": code,
        "thisDeviceId": host.device_id,
        "theirDeviceId": their_id,
        "theirPayload": {
            "deviceId": their_id,
            "signPublicKey": sign,
            "wrapPublicKey": wrap,
        }
    })
    .to_string()
}

fn approve(host: &DeviceKeys, state: &mut RemoteState, name: &str, sign: &str, wrap: &str, code: &str) -> Result<Value, String> {
    let _: [u8; 32] = b64_bytes(sign)?;
    let _: [u8; 32] = b64_bytes(wrap)?;
    let device_id = derive_device_id(sign, wrap)?;
    let expected = pairing_code(&host.sign_public_b64(), &host.wrap_public_b64(), sign, wrap);
    if code.trim() != expected {
        return Err("pairing_code_mismatch: the 16-digit code does not match this device".to_owned());
    }
    if let Some(existing) = state.approved.iter().find(|d| d.get("deviceId").and_then(Value::as_str) == Some(device_id.as_str())) {
        return Ok(json!({
            "ok": true,
            "alreadyApproved": true,
            "deviceId": device_id,
            "name": existing.get("name").cloned().unwrap_or(Value::Null),
            "code": expected,
        }));
    }
    let issued_at = now_ms();
    let name = if name.trim().is_empty() { "Device" } else { name.trim() };
    let certificate = sign_trust_certificate(host, &device_id, sign, wrap, &expected, issued_at);
    verify_trust_certificate(&certificate)?;
    let wrapped = wrap_content_key(&device_id, wrap, &state.key_id, &state.content_key)?;
    let record = json!({
        "deviceId": device_id,
        "name": name,
        "signPublicKey": sign,
        "wrapPublicKey": wrap,
        "approvedAt": issued_at,
        "code": expected,
        "certificate": certificate,
        "wrappedKey": wrapped,
        "keyId": state.key_id,
        "keyVersion": state.key_version,
    });
    state.approved.push(record.clone());
    save_state(state)?;
    Ok(json!({
        "ok": true,
        "deviceId": device_id,
        "name": name,
        "code": expected,
        "certificate": record["certificate"],
        "wrappedKey": record["wrappedKey"],
        "keyId": state.key_id,
        "keyVersion": state.key_version,
    }))
}

/// Approve a new device after the user compared the 16-digit code.
/// Payload: `{ name?, signPublicKey, wrapPublicKey, code }`.
pub fn approve_device_json(payload_json: &str) -> String {
    let payload: Value = match serde_json::from_str(payload_json) {
        Ok(value) => value,
        Err(error) => return json!({ "ok": false, "error": format!("invalid payload: {error}") }).to_string(),
    };
    let sign = match payload.get("signPublicKey").and_then(Value::as_str) {
        Some(v) => v,
        None => return json!({ "ok": false, "error": "payload missing signPublicKey" }).to_string(),
    };
    let wrap = match payload.get("wrapPublicKey").and_then(Value::as_str) {
        Some(v) => v,
        None => return json!({ "ok": false, "error": "payload missing wrapPublicKey" }).to_string(),
    };
    let code = payload.get("code").and_then(Value::as_str).unwrap_or("");
    let name = payload.get("name").and_then(Value::as_str).unwrap_or("Device");
    let host = match load_or_create_device() {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let mut state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    match approve(&host, &mut state, name, sign, wrap, code) {
        Ok(mut value) => {
            value["deviceCount"] = json!(state.approved.len());
            value.to_string()
        }
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

/// Removes a device and immediately rotates the AES-256-GCM content key for
/// every remaining approved device.
pub fn remove_device_json(device_id: &str) -> String {
    let host = match load_or_create_device() {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let mut state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let before = state.approved.len();
    state.approved.retain(|d| d.get("deviceId").and_then(Value::as_str) != Some(device_id));
    if state.approved.len() == before {
        return json!({ "ok": false, "error": "device not found" }).to_string();
    }
    let version = state.key_version + 1;
    let (key, key_id) = new_key(version);
    state.content_key = key;
    state.key_id = key_id.clone();
    state.key_version = version;
    for device in &mut state.approved {
        let id = device.get("deviceId").and_then(Value::as_str).unwrap_or("").to_owned();
        let wrap = device.get("wrapPublicKey").and_then(Value::as_str).unwrap_or("").to_owned();
        if let Ok(wrapped) = wrap_content_key(&id, &wrap, &state.key_id, &state.content_key) {
            device["wrappedKey"] = wrapped;
            device["keyId"] = json!(state.key_id);
            device["keyVersion"] = json!(state.key_version);
        }
    }
    if let Err(error) = save_state(&state) {
        return json!({ "ok": false, "error": error }).to_string();
    }
    // Re-sign certificates? Existing certificates remain valid identity proofs;
    // content key rotation is reflected in the new wrappedKey/keyId.
    let _ = host;
    json!({
        "ok": true,
        "removed": device_id,
        "rotated": true,
        "keyId": state.key_id,
        "keyVersion": state.key_version,
        "approvedCount": state.approved.len(),
        "approvedDevices": approved_summary(&state),
    })
    .to_string()
}

/// Demo helper: generates a second device identity (as the phone/browser
/// would), verifies the pairing code and approves it. Its keys are kept in
/// demo-devices.json for local E2EE / command verification tests.
pub fn pair_demo_device_json(name: &str) -> String {
    let host = match load_or_create_device() {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let mut state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let device = DeviceKeys::generate();
    let code = pairing_code(
        &host.sign_public_b64(),
        &host.wrap_public_b64(),
        &device.sign_public_b64(),
        &device.wrap_public_b64(),
    );
    let name = if name.trim().is_empty() { "Demo device" } else { name.trim() };
    let result = match approve(
        &host,
        &mut state,
        name,
        &device.sign_public_b64(),
        &device.wrap_public_b64(),
        &code,
    ) {
        Ok(v) => v,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let mut demo = load_demo_devices();
    demo[&device.device_id] = device.secret_json();
    if let Err(error) = save_demo_devices(&demo) {
        return json!({ "ok": false, "error": error }).to_string();
    }
    json!({
        "ok": true,
        "demo": true,
        "deviceId": device.device_id,
        "name": name,
        "code": code,
        "certificate": result["certificate"],
        "wrappedKey": result["wrappedKey"],
        "keyId": state.key_id,
        "keyVersion": state.key_version,
        "deviceCount": state.approved.len(),
    })
    .to_string()
}

fn demo_device(device_id: &str) -> Result<DeviceKeys, String> {
    let demo = load_demo_devices();
    let secret = demo
        .get(device_id)
        .ok_or_else(|| "demo device keys not found".to_owned())?;
    DeviceKeys::from_json(secret)
}

/// Verifies the full trust chain for a demo device: unwrap the content key
/// with the device's X25519 secret, check it matches the host key, then run
/// AES-256-GCM both ways.
pub fn demo_e2ee_json(device_id: &str, text: &str) -> String {
    let state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let device = match demo_device(device_id) {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let Some(record) = state
        .approved
        .iter()
        .find(|d| d.get("deviceId").and_then(Value::as_str) == Some(device_id))
    else {
        return json!({ "ok": false, "error": "device is not approved" }).to_string();
    };
    let wrapped = match record.get("wrappedKey") {
        Some(w) => w,
        None => return json!({ "ok": false, "error": "device has no wrapped content key" }).to_string(),
    };
    let device_key = match unwrap_content_key(&device, wrapped) {
        Ok(k) => k,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    if device_key != state.content_key {
        return json!({ "ok": false, "error": "unwrapped content key does not match host key" }).to_string();
    }
    let host_to_device = match encrypt_string(&state.content_key, &state.key_id, text) {
        Ok(e) => e,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let decrypted_on_device = match decrypt_string(&device_key, &host_to_device) {
        Ok(t) => t,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let device_to_host = match encrypt_string(&device_key, &state.key_id, text) {
        Ok(e) => e,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let decrypted_on_host = match decrypt_string(&state.content_key, &device_to_host) {
        Ok(t) => t,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let ciphertext_bytes = host_to_device
        .get("ciphertext")
        .and_then(Value::as_str)
        .and_then(|s| unb64(s).ok())
        .map(|b| b.len())
        .unwrap_or(0);
    json!({
        "ok": true,
        "deviceId": device_id,
        "keyId": state.key_id,
        "keyVersion": state.key_version,
        "roundTrip": decrypted_on_device == text && decrypted_on_host == text,
        "plaintextLength": text.chars().count(),
        "ciphertextBytes": ciphertext_bytes,
        "cipherPreview": host_to_device.get("ciphertext").and_then(Value::as_str).map(|s| s.chars().take(24).collect::<String>()),
    })
    .to_string()
}

/// Signs and verifies one demo remote command from an approved device and
/// returns the decrypted payload. Exercises signature, timestamp, replay and
/// AES-256-GCM encryption end to end.
pub fn test_command_json(device_id: &str, action_json: &str) -> String {
    let state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let device = match demo_device(device_id) {
        Ok(d) => d,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    if !state
        .approved
        .iter()
        .any(|d| d.get("deviceId").and_then(Value::as_str) == Some(device_id))
    {
        return json!({ "ok": false, "error": "device is not approved" }).to_string();
    }
    let encrypted = match encrypt_string(&state.content_key, &state.key_id, action_json) {
        Ok(e) => e,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let payload = encrypted.to_string();
    let now = now_ms();
    let command_id = format!("cmd-{}", hex::encode(&random_bytes(6)));
    let envelope = sign_command(&device, &command_id, now, &payload);
    let approved: Vec<(String, String)> = state
        .approved
        .iter()
        .filter_map(|d| {
            Some((
                d.get("deviceId").and_then(Value::as_str)?.to_owned(),
                d.get("signPublicKey").and_then(Value::as_str)?.to_owned(),
            ))
        })
        .collect();
    let mut seen = std::collections::HashSet::new();
    let verified = match verify_command(&envelope, &approved, now, 300_000, &mut seen) {
        Ok(v) => v,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let decrypted = match decrypt_string(&state.content_key, &encrypted) {
        Ok(t) => t,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    json!({
        "ok": true,
        "deviceId": device_id,
        "commandId": command_id,
        "verified": true,
        "keyId": state.key_id,
        "timestamp": now,
        "payload": decrypted,
        "signatureVerified": verified.get("commandId").and_then(Value::as_str) == Some(command_id.as_str()),
        "replayRejected": verify_command(&envelope, &approved, now, 300_000, &mut seen).is_err(),
    })
    .to_string()
}

/* ---------------------------- file transfer ---------------------------- */

/// Segmented file transfer: <= 5 MB is encrypted inline with the content key;
/// larger files use a one-time AES-256-GCM key stored temporarily for up to
/// 24 hours and destroyed on fetch.
pub fn prepare_file_json(path: &str) -> String {
    let state = match load_or_create_state() {
        Ok(s) => s,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let source = PathBuf::from(path);
    let meta = match fs::metadata(&source) {
        Ok(m) => m,
        Err(error) => return json!({ "ok": false, "error": format!("read {}: {error}", source.display()) }).to_string(),
    };
    let size = meta.len();
    if size > MAX_TRANSFER_SIZE {
        return json!({ "ok": false, "error": format!("file is larger than {} bytes", MAX_TRANSFER_SIZE) }).to_string();
    }
    let bytes = match fs::read(&source) {
        Ok(b) => b,
        Err(error) => return json!({ "ok": false, "error": format!("read {}: {error}", source.display()) }).to_string(),
    };
    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file")
        .to_owned();
    if size <= INLINE_LIMIT {
        let envelope = match encrypt_payload(&state.content_key, &state.key_id, &bytes) {
            Ok(e) => e,
            Err(error) => return json!({ "ok": false, "error": error }).to_string(),
        };
        return json!({
            "ok": true,
            "mode": "inline",
            "name": name,
            "size": size,
            "keyId": state.key_id,
            "envelope": envelope,
        })
        .to_string();
    }
    let transfer_id = hex::encode(&random_bytes(10));
    let one_time_key: [u8; 32] = random_bytes(32).try_into().unwrap();
    let key_id = format!("transfer-{transfer_id}");
    let envelope = match encrypt_payload(&one_time_key, &key_id, &bytes) {
        Ok(e) => e,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let dir = transfers_dir();
    if let Err(error) = fs::create_dir_all(&dir) {
        return json!({ "ok": false, "error": format!("create {}: {error}", dir.display()) }).to_string();
    }
    let expires_at = now_ms() + TRANSFER_TTL_MS;
    let record = json!({
        "version": 1,
        "transferId": transfer_id,
        "name": name,
        "size": size,
        "expiresAt": expires_at,
        "envelope": envelope,
    });
    let record_path = dir.join(format!("{transfer_id}.json"));
    let text = match serde_json::to_string(&record) {
        Ok(t) => t,
        Err(error) => return json!({ "ok": false, "error": error.to_string() }).to_string(),
    };
    if let Err(error) = fs::write(&record_path, text) {
        return json!({ "ok": false, "error": format!("write {}: {error}", record_path.display()) }).to_string();
    }
    json!({
        "ok": true,
        "mode": "temporary",
        "transferId": transfer_id,
        "name": name,
        "size": size,
        "expiresAt": expires_at,
        "keyBase64": b64(&one_time_key),
        "note": "Send keyBase64 inside the E2EE message; the stored ciphertext is deleted on fetch or after 24h.",
    })
    .to_string()
}

/// Fetches and decrypts a temporary transfer with its one-time key, deleting
/// the stored ciphertext immediately after.
pub fn fetch_transfer_json(transfer_id: &str, key_b64: &str) -> String {
    if transfer_id.is_empty()
        || !transfer_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return json!({ "ok": false, "error": "invalid transfer id" }).to_string();
    }
    let path = transfers_dir().join(format!("{transfer_id}.json"));
    let Some(record) = read_json(&path) else {
        return json!({ "ok": false, "error": "transfer not found or already destroyed" }).to_string();
    };
    let expires = record.get("expiresAt").and_then(Value::as_u64).unwrap_or(0);
    if expires != 0 && expires <= now_ms() {
        let _ = fs::remove_file(&path);
        return json!({ "ok": false, "error": "transfer expired and was destroyed" }).to_string();
    }
    let key_bytes = match unb64(key_b64) {
        Ok(b) => b,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let key: [u8; 32] = match key_bytes.as_slice().try_into() {
        Ok(k) => k,
        Err(_) => return json!({ "ok": false, "error": "transfer key has wrong length" }).to_string(),
    };
    let Some(envelope) = record.get("envelope") else {
        return json!({ "ok": false, "error": "transfer record missing envelope" }).to_string();
    };
    let plain = match decrypt_payload(&key, envelope) {
        Ok(p) => p,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let _ = fs::remove_file(&path);
    json!({
        "ok": true,
        "transferId": transfer_id,
        "name": record.get("name").cloned().unwrap_or(Value::Null),
        "size": plain.len(),
        "dataBase64": b64(&plain),
        "destroyed": true,
    })
    .to_string()
}

pub fn status_label() -> String {
    "E2EE ready · AES-256-GCM · Ed25519 commands · X25519 key wrapping".to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_file_uses_content_key() {
        let state = load_or_create_state();
        if state.is_err() {
            return; // keep tests safe in read-only environments
        }
        let dir = std::env::temp_dir().join(format!("ons-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("small.txt");
        fs::write(&path, b"hello one").unwrap();
        let value: Value = serde_json::from_str(&prepare_file_json(&path.display().to_string())).unwrap();
        assert_eq!(value["ok"], true);
        assert_eq!(value["mode"], "inline");
        assert_eq!(value["size"], 9);
        let _ = fs::remove_dir_all(&dir);
    }
}
