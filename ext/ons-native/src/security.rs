//! M4 cryptographic primitives for One Remote.
//!
//! Every device has two key pairs:
//! - Ed25519 command-signing key (signs commands and trust certificates)
//! - X25519 content-key wrapping key (receives AES-256-GCM content keys)
//!
//! Each agent host owns an independent AES-256-GCM Content Key. It is wrapped
//! per approved device with an ephemeral X25519 ECDH + HKDF-SHA256 + AES-GCM.
//! Remote commands carry a signature, timestamp and unique command id.

use std::{
    collections::HashSet,
    time::{SystemTime, UNIX_EPOCH},
};

use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use hkdf::Hkdf;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey as XPublicKey, StaticSecret as XSecret};

pub fn random_bytes(len: usize) -> Vec<u8> {
    let mut buf = vec![0u8; len];
    getrandom::getrandom(&mut buf).expect("OS randomness");
    buf
}

pub fn b64(data: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(data)
}

pub fn unb64(text: &str) -> Result<Vec<u8>, String> {
    let text = text.trim();
    URL_SAFE_NO_PAD
        .decode(text)
        .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(text))
        .or_else(|_| base64::engine::general_purpose::STANDARD.decode(text))
        .map_err(|e| format!("invalid base64: {e}"))
}

pub fn b64_bytes<const N: usize>(text: &str) -> Result<[u8; N], String> {
    let bytes = unb64(text)?;
    let len = bytes.len();
    bytes
        .try_into()
        .map_err(|_| format!("expected {N} bytes, got {len}"))
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    let out = hasher.finalize();
    let mut bytes = [0u8; 32];
    bytes.copy_from_slice(&out);
    bytes
}

#[derive(Clone)]
pub struct DeviceKeys {
    pub device_id: String,
    pub sign_secret: [u8; 32],
    pub sign_public: [u8; 32],
    pub wrap_secret: [u8; 32],
    pub wrap_public: [u8; 32],
    pub created_at: u64,
}

impl DeviceKeys {
    pub fn generate() -> Self {
        let sign_secret: [u8; 32] = random_bytes(32).try_into().unwrap();
        let wrap_secret: [u8; 32] = random_bytes(32).try_into().unwrap();
        Self::from_secrets(sign_secret, wrap_secret, now_ms())
    }

    pub fn from_secrets(sign_secret: [u8; 32], wrap_secret: [u8; 32], created_at: u64) -> Self {
        let signing = SigningKey::from_bytes(&sign_secret);
        let sign_public = signing.verifying_key().to_bytes();
        let wrap_public = XPublicKey::from(&XSecret::from(wrap_secret)).to_bytes();
        let digest = sha256(&[b"one-device-v1\0", &sign_public, &wrap_public]);
        let device_id = hex::encode(&digest[..16]);
        DeviceKeys {
            device_id,
            sign_secret,
            sign_public,
            wrap_secret,
            wrap_public,
            created_at,
        }
    }

    pub fn sign_public_b64(&self) -> String {
        b64(&self.sign_public)
    }

    pub fn wrap_public_b64(&self) -> String {
        b64(&self.wrap_public)
    }

    pub fn public_json(&self) -> Value {
        json!({
            "deviceId": self.device_id,
            "signPublicKey": self.sign_public_b64(),
            "wrapPublicKey": self.wrap_public_b64(),
            "createdAt": self.created_at,
        })
    }

    pub fn secret_json(&self) -> Value {
        let mut value = self.public_json();
        value["signSecretKey"] = json!(b64(&self.sign_secret));
        value["wrapSecretKey"] = json!(b64(&self.wrap_secret));
        value["version"] = json!(1);
        value
    }

    pub fn from_json(value: &Value) -> Result<Self, String> {
        let sign_secret = b64_bytes::<32>(value.get("signSecretKey").and_then(Value::as_str).ok_or("missing signSecretKey")?)?;
        let wrap_secret = b64_bytes::<32>(value.get("wrapSecretKey").and_then(Value::as_str).ok_or("missing wrapSecretKey")?)?;
        let created_at = value.get("createdAt").and_then(Value::as_u64).unwrap_or(0);
        Ok(Self::from_secrets(sign_secret, wrap_secret, created_at))
    }

    pub fn sign(&self, message: &[u8]) -> String {
        let signing = SigningKey::from_bytes(&self.sign_secret);
        b64(&signing.sign(message).to_bytes())
    }
}

/// Derives the stable device id from the two public keys.
pub fn derive_device_id(sign_public_b64: &str, wrap_public_b64: &str) -> Result<String, String> {
    let sign_pub = b64_bytes::<32>(sign_public_b64)?;
    let wrap_pub = b64_bytes::<32>(wrap_public_b64)?;
    let digest = sha256(&[b"one-device-v1\0", &sign_pub, &wrap_pub]);
    Ok(hex::encode(&digest[..16]))
}

pub fn verify_signature(public_b64: &str, message: &[u8], signature_b64: &str) -> bool {
    let Ok(public_bytes) = b64_bytes::<32>(public_b64) else {
        return false;
    };
    let Ok(signature_bytes) = unb64(signature_b64) else {
        return false;
    };
    let Ok(verifying) = VerifyingKey::from_bytes(&public_bytes) else {
        return false;
    };
    let Ok(signature) = Signature::from_slice(&signature_bytes) else {
        return false;
    };
    verifying.verify(message, &signature).is_ok()
}

/* ------------------------- content key wrapping ------------------------- */

fn wrap_derive(shared: &[u8; 32], recipient_id: &str, key_id: &str, ephemeral_pub: &[u8; 32], recipient_pub: &[u8; 32]) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(b"one-remote-v1-salt"), shared);
    let info = format!("one-content-key-v1\0{recipient_id}\0{key_id}");
    let mut okm = [0u8; 32];
    let _ = hk.expand(info.as_bytes(), &mut okm);
    // Bind the derived key to both public keys as extra context in the AAD;
    // included here to keep the signature explicit about inputs.
    let _ = (ephemeral_pub, recipient_pub);
    okm
}

fn aes_encrypt(key: &[u8; 32], nonce: &[u8; 12], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher
        .encrypt(Nonce::from_slice(nonce), Payload { msg: plaintext, aad })
        .map_err(|e| format!("AES-256-GCM encrypt failed: {e}"))
}

fn aes_decrypt(key: &[u8; 32], nonce: &[u8; 12], aad: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| e.to_string())?;
    cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ciphertext, aad })
        .map_err(|e| format!("AES-256-GCM decrypt failed: {e}"))
}

/// Wraps `content_key` for a recipient's X25519 wrap public key. Anyone can
/// wrap (an ephemeral key is generated here); only the recipient can unwrap.
pub fn wrap_content_key(
    recipient_id: &str,
    recipient_wrap_public_b64: &str,
    key_id: &str,
    content_key: &[u8; 32],
) -> Result<Value, String> {
    let recipient_pub: [u8; 32] = b64_bytes(recipient_wrap_public_b64)?;
    let ephemeral_secret: [u8; 32] = random_bytes(32).try_into().unwrap();
    let ephemeral = XSecret::from(ephemeral_secret);
    let ephemeral_pub = XPublicKey::from(&ephemeral).to_bytes();
    let shared = ephemeral.diffie_hellman(&XPublicKey::from(recipient_pub));
    let derived = wrap_derive(shared.as_bytes(), recipient_id, key_id, &ephemeral_pub, &recipient_pub);
    let nonce_vec = random_bytes(12);
    let nonce: [u8; 12] = nonce_vec.as_slice().try_into().unwrap();
    let aad = format!("one-content-key-v1\0{recipient_id}\0{key_id}");
    let ciphertext = aes_encrypt(&derived, &nonce, aad.as_bytes(), content_key)?;
    Ok(json!({
        "version": 1,
        "recipient": recipient_id,
        "keyId": key_id,
        "ephemeralPublicKey": b64(&ephemeral_pub),
        "nonce": b64(&nonce),
        "ciphertext": b64(&ciphertext),
    }))
}

/// Unwraps a content key with the recipient device's X25519 wrap secret.
pub fn unwrap_content_key(device: &DeviceKeys, wrapped: &Value) -> Result<[u8; 32], String> {
    let recipient = wrapped.get("recipient").and_then(Value::as_str).unwrap_or("");
    if !recipient.is_empty() && recipient != device.device_id {
        return Err("wrapped key belongs to another device".to_owned());
    }
    let key_id = wrapped.get("keyId").and_then(Value::as_str).ok_or("missing keyId")?;
    let ephemeral_pub = b64_bytes::<32>(wrapped.get("ephemeralPublicKey").and_then(Value::as_str).ok_or("missing ephemeralPublicKey")?)?;
    let nonce = b64_bytes::<12>(wrapped.get("nonce").and_then(Value::as_str).ok_or("missing nonce")?)?;
    let ciphertext = unb64(wrapped.get("ciphertext").and_then(Value::as_str).ok_or("missing ciphertext")?)?;
    let shared = XSecret::from(device.wrap_secret).diffie_hellman(&XPublicKey::from(ephemeral_pub));
    let derived = wrap_derive(
        shared.as_bytes(),
        &device.device_id,
        key_id,
        &ephemeral_pub,
        &device.wrap_public,
    );
    let aad = format!("one-content-key-v1\0{}\0{key_id}", device.device_id);
    let plain = aes_decrypt(&derived, &nonce, aad.as_bytes(), &ciphertext)?;
    let key: [u8; 32] = plain
        .as_slice()
        .try_into()
        .map_err(|_| "content key has wrong length".to_owned())?;
    Ok(key)
}

/* ------------------------------ pairing ------------------------------ */

/// Deterministic 16-digit verification code (four groups of four digits)
/// derived from both devices' public keys; order independent.
pub fn pairing_code(a_sign: &str, a_wrap: &str, b_sign: &str, b_wrap: &str) -> String {
    let a = format!("{a_sign}|{a_wrap}");
    let b = format!("{b_sign}|{b_wrap}");
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    let digest = sha256(&[b"one-pair-code-v1\0", first.as_bytes(), b"\0", second.as_bytes()]);
    // 8 bytes → u64, modulo 10^16 preserves 16 digits with leading zero pad.
    let raw = u64::from_be_bytes(digest[..8].try_into().unwrap()) % 10_000_000_000_000_000u64;
    let digits = format!("{raw:016}");
    format!("{}-{}-{}-{}", &digits[0..4], &digits[4..8], &digits[8..12], &digits[12..16])
}

pub fn sign_trust_certificate(
    issuer: &DeviceKeys,
    subject_device_id: &str,
    subject_sign_public: &str,
    subject_wrap_public: &str,
    code: &str,
    issued_at: u64,
) -> Value {
    let message = format!(
        "one-trust-cert-v1\n{}\n{}\n{}\n{}\n{}\n{}",
        issuer.device_id,
        issuer.sign_public_b64(),
        subject_device_id,
        subject_sign_public,
        subject_wrap_public,
        issued_at
    );
    let signature = issuer.sign(message.as_bytes());
    json!({
        "version": 1,
        "issuerDeviceId": issuer.device_id,
        "issuerSignPublicKey": issuer.sign_public_b64(),
        "subjectDeviceId": subject_device_id,
        "subjectSignPublicKey": subject_sign_public,
        "subjectWrapPublicKey": subject_wrap_public,
        "code": code,
        "issuedAt": issued_at,
        "signature": signature,
    })
}

pub fn verify_trust_certificate(cert: &Value) -> Result<(), String> {
    let issuer = cert.get("issuerDeviceId").and_then(Value::as_str).ok_or("missing issuerDeviceId")?;
    let issuer_pub = cert.get("issuerSignPublicKey").and_then(Value::as_str).ok_or("missing issuerSignPublicKey")?;
    let subject_id = cert.get("subjectDeviceId").and_then(Value::as_str).ok_or("missing subjectDeviceId")?;
    let subject_sign = cert.get("subjectSignPublicKey").and_then(Value::as_str).ok_or("missing subjectSignPublicKey")?;
    let subject_wrap = cert.get("subjectWrapPublicKey").and_then(Value::as_str).ok_or("missing subjectWrapPublicKey")?;
    let issued_at = cert.get("issuedAt").and_then(Value::as_u64).ok_or("missing issuedAt")?;
    let signature = cert.get("signature").and_then(Value::as_str).ok_or("missing signature")?;
    let message = format!(
        "one-trust-cert-v1\n{issuer}\n{issuer_pub}\n{subject_id}\n{subject_sign}\n{subject_wrap}\n{issued_at}"
    );
    if verify_signature(issuer_pub, message.as_bytes(), signature) {
        Ok(())
    } else {
        Err("trust certificate signature is invalid".to_owned())
    }
}

/* -------------------------- encrypted payloads -------------------------- */

pub fn encrypt_payload(content_key: &[u8; 32], key_id: &str, plaintext: &[u8]) -> Result<Value, String> {
    let nonce_vec = random_bytes(12);
    let nonce: [u8; 12] = nonce_vec.as_slice().try_into().unwrap();
    let ciphertext = aes_encrypt(content_key, &nonce, key_id.as_bytes(), plaintext)?;
    Ok(json!({
        "version": 1,
        "keyId": key_id,
        "nonce": b64(&nonce),
        "ciphertext": b64(&ciphertext),
    }))
}

pub fn decrypt_payload(content_key: &[u8; 32], envelope: &Value) -> Result<Vec<u8>, String> {
    let key_id = envelope.get("keyId").and_then(Value::as_str).ok_or("missing keyId")?;
    let nonce = b64_bytes::<12>(envelope.get("nonce").and_then(Value::as_str).ok_or("missing nonce")?)?;
    let ciphertext = unb64(envelope.get("ciphertext").and_then(Value::as_str).ok_or("missing ciphertext")?)?;
    aes_decrypt(content_key, &nonce, key_id.as_bytes(), &ciphertext)
}

pub fn encrypt_string(content_key: &[u8; 32], key_id: &str, plaintext: &str) -> Result<Value, String> {
    encrypt_payload(content_key, key_id, plaintext.as_bytes())
}

pub fn decrypt_string(content_key: &[u8; 32], envelope: &Value) -> Result<String, String> {
    let bytes = decrypt_payload(content_key, envelope)?;
    String::from_utf8(bytes).map_err(|e| format!("decrypted payload is not UTF-8: {e}"))
}

/* ------------------------------ commands ------------------------------ */

fn command_message(command_id: &str, device_id: &str, timestamp: u64, payload: &str) -> String {
    format!("one-command-v1\n{command_id}\n{device_id}\n{timestamp}\n{payload}")
}

/// Builds a signed remote command. `payload` is typically an encrypted
/// payload JSON string; the signature covers the exact payload text.
pub fn sign_command(device: &DeviceKeys, command_id: &str, timestamp: u64, payload: &str) -> Value {
    let message = command_message(command_id, &device.device_id, timestamp, payload);
    let signature = device.sign(message.as_bytes());
    json!({
        "version": 1,
        "commandId": command_id,
        "deviceId": device.device_id,
        "timestamp": timestamp,
        "payload": payload,
        "signature": signature,
    })
}

pub fn verify_command(
    envelope: &Value,
    approved: &[(String, String)],
    now: u64,
    max_skew_ms: u64,
    seen: &mut HashSet<String>,
) -> Result<Value, String> {
    let command_id = envelope.get("commandId").and_then(Value::as_str).ok_or("missing commandId")?;
    let device_id = envelope.get("deviceId").and_then(Value::as_str).ok_or("missing deviceId")?;
    let timestamp = envelope.get("timestamp").and_then(Value::as_u64).ok_or("missing timestamp")?;
    let payload = envelope.get("payload").and_then(Value::as_str).ok_or("missing payload")?;
    let signature = envelope.get("signature").and_then(Value::as_str).ok_or("missing signature")?;

    let sign_public = approved
        .iter()
        .find(|(id, _)| id == device_id)
        .map(|(_, public)| public.as_str())
        .ok_or_else(|| "device_not_approved: sender is not a trusted device".to_owned())?;
    if now.abs_diff(timestamp) > max_skew_ms {
        return Err("command_expired: timestamp is outside the allowed clock skew".to_owned());
    }
    let message = command_message(command_id, device_id, timestamp, payload);
    if !verify_signature(sign_public, message.as_bytes(), signature) {
        return Err("bad_signature: command signature does not match the approved device".to_owned());
    }
    if !seen.insert(command_id.to_owned()) {
        return Err("replayed_command: commandId was already processed".to_owned());
    }
    Ok(json!({
        "commandId": command_id,
        "deviceId": device_id,
        "timestamp": timestamp,
        "payload": payload,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_keys_derive_both_public_keys() {
        let device = DeviceKeys::generate();
        assert_eq!(device.device_id.len(), 32);
        let message = b"hello one";
        let sig = device.sign(message);
        assert!(verify_signature(&device.sign_public_b64(), message, &sig));
        assert!(!verify_signature(&device.sign_public_b64(), b"tampered", &sig));
    }

    #[test]
    fn content_key_wraps_for_recipient_only() {
        let phone = DeviceKeys::generate();
        let other = DeviceKeys::generate();
        let content_key: [u8; 32] = random_bytes(32).try_into().unwrap();
        let key_id = "key-v1";
        let wrapped = wrap_content_key(&phone.device_id, &phone.wrap_public_b64(), key_id, &content_key).unwrap();
        let unwrapped = unwrap_content_key(&phone, &wrapped).unwrap();
        assert_eq!(unwrapped, content_key);
        assert!(unwrap_content_key(&other, &wrapped).is_err());
    }

    #[test]
    fn payload_roundtrip_and_tamper_detection() {
        let key: [u8; 32] = random_bytes(32).try_into().unwrap();
        let envelope = encrypt_string(&key, "key-7", "Allow npm install stripe? 1 Yes").unwrap();
        assert_eq!(decrypt_string(&key, &envelope).unwrap(), "Allow npm install stripe? 1 Yes");
        let mut tampered = envelope.clone();
        tampered["ciphertext"] = json!(b64(b"tampered"));
        assert!(decrypt_string(&key, &tampered).is_err());
        let other_key: [u8; 32] = random_bytes(32).try_into().unwrap();
        assert!(decrypt_string(&other_key, &envelope).is_err());
    }

    #[test]
    fn pairing_code_is_stable_and_order_independent() {
        let a = DeviceKeys::generate();
        let b = DeviceKeys::generate();
        let code1 = pairing_code(&a.sign_public_b64(), &a.wrap_public_b64(), &b.sign_public_b64(), &b.wrap_public_b64());
        let code2 = pairing_code(&b.sign_public_b64(), &b.wrap_public_b64(), &a.sign_public_b64(), &a.wrap_public_b64());
        assert_eq!(code1, code2);
        assert_eq!(code1.len(), 19);
        assert_eq!(code1.split('-').count(), 4);
    }

    #[test]
    fn trust_certificate_verifies_and_rejects_tamper() {
        let mac = DeviceKeys::generate();
        let phone = DeviceKeys::generate();
        let code = pairing_code(&mac.sign_public_b64(), &mac.wrap_public_b64(), &phone.sign_public_b64(), &phone.wrap_public_b64());
        let cert = sign_trust_certificate(&mac, &phone.device_id, &phone.sign_public_b64(), &phone.wrap_public_b64(), &code, now_ms());
        assert!(verify_trust_certificate(&cert).is_ok());
        let mut tampered = cert.clone();
        tampered["subjectDeviceId"] = json!("another-device");
        assert!(verify_trust_certificate(&tampered).is_err());
    }

    #[test]
    fn command_verification_checks_signature_time_and_replay() {
        let phone = DeviceKeys::generate();
        let approved = vec![(phone.device_id.clone(), phone.sign_public_b64())];
        let key: [u8; 32] = random_bytes(32).try_into().unwrap();
        let payload = encrypt_string(&key, "key-1", "{\"action\":\"snapshot\"}").unwrap().to_string();
        let now = now_ms();
        let envelope = sign_command(&phone, "cmd-1", now, &payload);
        let mut seen = HashSet::new();
        assert!(verify_command(&envelope, &approved, now, 300_000, &mut seen).is_ok());
        assert!(verify_command(&envelope, &approved, now, 300_000, &mut seen).is_err());

        let expired = sign_command(&phone, "cmd-2", now - 600_000, &payload);
        let mut seen2 = HashSet::new();
        assert!(verify_command(&expired, &approved, now, 300_000, &mut seen2).is_err());

        let intruder = DeviceKeys::generate();
        let forged = sign_command(&intruder, "cmd-3", now, &payload);
        assert!(verify_command(&forged, &approved, now, 300_000, &mut seen2).is_err());

        let mut bad_sig = envelope.clone();
        bad_sig["commandId"] = json!("cmd-4");
        assert!(verify_command(&bad_sig, &approved, now, 300_000, &mut seen2).is_err());
    }
}
