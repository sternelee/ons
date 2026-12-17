//! Linux outbound One Connector: connects outward to the relay (no inbound
//! port), verifies signed commands from approved devices, decrypts payloads
//! with the AES-256-GCM content key, executes against herdr and returns an
//! E2EE response.
//!
//! Usage:
//!   ons-connector --relay host:port [--config-dir ~/.config/nsh-one]
//!                 [--host-id linux-vps] [--token SECRET] [--socket ...]

use std::{
    collections::HashSet,
    env,
    io::{BufRead, BufReader, Write},
    net::TcpStream,
    os::unix::net::UnixStream,
    path::PathBuf,
    thread,
    time::Duration,
};

use serde_json::{Value, json};

use ons_native::security::{decrypt_string, encrypt_string, now_ms, unb64, verify_command};

struct ConnectorState {
    host_id: String,
    content_key: [u8; 32],
    key_id: String,
    approved: Vec<(String, String)>,
    seen: HashSet<String>,
    herdr_socket: PathBuf,
}

fn arg_value(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn home_dir() -> PathBuf {
    env::var("HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."))
}

fn config_dir(args: &[String]) -> PathBuf {
    if let Some(dir) = arg_value(args, "--config-dir") {
        return PathBuf::from(dir);
    }
    if let Ok(dir) = env::var("NSH_ONE_CONFIG_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    home_dir().join(".config").join("nsh-one")
}

fn herdr_socket(args: &[String]) -> PathBuf {
    if let Some(path) = arg_value(args, "--socket") {
        return PathBuf::from(path);
    }
    if let Ok(path) = env::var("HERDR_SOCKET") {
        if !path.trim().is_empty() {
            return PathBuf::from(path);
        }
    }
    if let Ok(config) = env::var("HERDR_CONFIG_PATH") {
        if let Some(parent) = PathBuf::from(config).parent() {
            return parent.join("herdr.sock");
        }
    }
    home_dir().join(".config").join("herdr").join("herdr.sock")
}

fn load_state(args: &[String]) -> Result<ConnectorState, String> {
    let dir = config_dir(args);
    let remote_path = dir.join("remote.json");
    let text = std::fs::read_to_string(&remote_path)
        .map_err(|e| format!("read {}: {e}", remote_path.display()))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| format!("parse remote.json: {e}"))?;
    let key_bytes = unb64(value.get("contentKey").and_then(Value::as_str).ok_or("remote.json missing contentKey")?)?;
    let content_key: [u8; 32] = key_bytes
        .as_slice()
        .try_into()
        .map_err(|_| "contentKey has wrong length".to_owned())?;
    let key_id = value.get("keyId").and_then(Value::as_str).unwrap_or("key-v1").to_owned();
    let approved = value
        .get("approvedDevices")
        .and_then(Value::as_array)
        .map(|devices| {
            devices
                .iter()
                .filter_map(|d| {
                    Some((
                        d.get("deviceId").and_then(Value::as_str)?.to_owned(),
                        d.get("signPublicKey").and_then(Value::as_str)?.to_owned(),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();

    let host_id = arg_value(args, "--host-id")
        .or_else(|| env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "linux-connector".to_owned());
    Ok(ConnectorState {
        host_id,
        content_key,
        key_id,
        approved,
        seen: HashSet::new(),
        herdr_socket: herdr_socket(args),
    })
}

fn herdr_rpc(socket: &PathBuf, method: &str, params: Value) -> Result<Value, String> {
    let stream = UnixStream::connect(socket)
        .map_err(|e| format!("herdr socket {}: {e}", socket.display()))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    let id = format!("connector-{}", now_ms());
    let request = json!({ "id": id, "method": method, "params": params });
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    let mut line = request.to_string();
    line.push('\n');
    writer.write_all(line.as_bytes()).map_err(|e| format!("write herdr: {e}"))?;
    writer.flush().ok();
    let reader = BufReader::new(stream);
    for incoming in reader.lines() {
        let incoming = incoming.map_err(|e| format!("read herdr: {e}"))?;
        if incoming.trim().is_empty() {
            continue;
        }
        let value: Value = match serde_json::from_str(&incoming) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if value.get("id").and_then(Value::as_str) != Some(id.as_str()) {
            continue;
        }
        if let Some(error) = value.get("error") {
            let code = error.get("code").and_then(Value::as_str).unwrap_or("error");
            let message = error.get("message").and_then(Value::as_str).unwrap_or("request failed");
            return Err(format!("{code}: {message}"));
        }
        return Ok(value.get("result").cloned().unwrap_or(Value::Null));
    }
    Err(format!("herdr closed before answering {method}"))
}

fn execute(state: &ConnectorState, action: &Value) -> Result<Value, String> {
    let kind = action.get("action").and_then(Value::as_str).unwrap_or("");
    match kind {
        "snapshot" => {
            let result = herdr_rpc(&state.herdr_socket, "session.snapshot", json!({}))?;
            Ok(json!({ "ok": true, "snapshot": result.get("snapshot").cloned().unwrap_or(result) }))
        }
        "list" => {
            let result = herdr_rpc(&state.herdr_socket, "agent.list", json!({}))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "prompt" => {
            let target = action.get("target").and_then(Value::as_str).ok_or("prompt missing target")?;
            let text = action.get("text").and_then(Value::as_str).ok_or("prompt missing text")?;
            let result = herdr_rpc(&state.herdr_socket, "agent.prompt", json!({ "target": target, "text": text }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "send_keys" => {
            let target = action.get("target").and_then(Value::as_str).ok_or("send_keys missing target")?;
            let keys = action.get("keys").cloned().unwrap_or_else(|| json!([]));
            let result = herdr_rpc(&state.herdr_socket, "agent.send_keys", json!({ "target": target, "keys": keys }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "read" => {
            let target = action.get("target").and_then(Value::as_str).ok_or("read missing target")?;
            let source = action.get("source").and_then(Value::as_str).unwrap_or("recent_unwrapped");
            let lines = action.get("lines").and_then(Value::as_u64).unwrap_or(80);
            let result = herdr_rpc(&state.herdr_socket, "agent.read", json!({ "target": target, "source": source, "lines": lines }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "pane_read" => {
            let pane_id = action.get("paneId").and_then(Value::as_str).or_else(|| action.get("pane_id").and_then(Value::as_str)).ok_or("pane_read missing paneId")?;
            let source = action.get("source").and_then(Value::as_str).unwrap_or("recent_unwrapped");
            let lines = action.get("lines").and_then(Value::as_u64).unwrap_or(80);
            let result = herdr_rpc(&state.herdr_socket, "pane.read", json!({ "pane_id": pane_id, "source": source, "lines": lines }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "start_agent" => {
            let name = action.get("name").and_then(Value::as_str).ok_or("start_agent missing name")?;
            let agent_kind = action.get("kind").and_then(Value::as_str).ok_or("start_agent missing kind")?;
            let pane_id = action.get("paneId").and_then(Value::as_str).ok_or("start_agent missing paneId")?;
            let args = action.get("args").cloned().unwrap_or_else(|| json!([]));
            let result = herdr_rpc(&state.herdr_socket, "agent.start", json!({ "name": name, "kind": agent_kind, "pane_id": pane_id, "args": args }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "focus" => {
            let target = action.get("target").and_then(Value::as_str).ok_or("focus missing target")?;
            let result = herdr_rpc(&state.herdr_socket, "agent.focus", json!({ "target": target }))?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "echo" => Ok(json!({ "ok": true, "echo": action.get("payload").cloned().unwrap_or(Value::Null) })),
        other => Err(format!("unsupported remote action: {other}")),
    }
}

fn handle_command(state: &mut ConnectorState, request_id: &str, envelope: &Value) -> Value {
    let now = now_ms();
    let verified = match verify_command(envelope, &state.approved, now, 300_000, &mut state.seen) {
        Ok(v) => v,
        Err(error) => return json!({ "type": "response", "requestId": request_id, "ok": false, "error": error }),
    };
    let payload_text = verified.get("payload").and_then(Value::as_str).unwrap_or("");
    let encrypted: Value = match serde_json::from_str(payload_text) {
        Ok(v) => v,
        Err(error) => return json!({ "type": "response", "requestId": request_id, "ok": false, "error": format!("payload is not an encrypted envelope: {error}") }),
    };
    let plaintext = match decrypt_string(&state.content_key, &encrypted) {
        Ok(v) => v,
        Err(error) => return json!({ "type": "response", "requestId": request_id, "ok": false, "error": error }),
    };
    let action: Value = match serde_json::from_str(&plaintext) {
        Ok(v) => v,
        Err(error) => return json!({ "type": "response", "requestId": request_id, "ok": false, "error": format!("decrypted payload is not JSON: {error}") }),
    };
    let response = match execute(state, &action) {
        Ok(v) => v,
        Err(error) => json!({ "ok": false, "error": error }),
    };
    let response_text = response.to_string();
    match encrypt_string(&state.content_key, &state.key_id, &response_text) {
        Ok(encrypted_response) => json!({
            "type": "response",
            "requestId": request_id,
            "ok": true,
            "payload": encrypted_response,
        }),
        Err(error) => json!({ "type": "response", "requestId": request_id, "ok": false, "error": error }),
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let relay = match arg_value(&args, "--relay") {
        Some(v) => v,
        None => {
            eprintln!("ons-connector: --relay host:port is required");
            std::process::exit(2);
        }
    };
    let token = arg_value(&args, "--token").or_else(|| env::var("ONS_RELAY_TOKEN").ok());
    let mut state = match load_state(&args) {
        Ok(s) => s,
        Err(error) => {
            eprintln!("ons-connector: {error}");
            std::process::exit(1);
        }
    };
    eprintln!(
        "ons-connector: outbound relay {relay}, host {} ({} approved devices, herdr {})",
        state.host_id,
        state.approved.len(),
        state.herdr_socket.display()
    );

    loop {
        match TcpStream::connect(&relay) {
            Ok(mut stream) => {
                let _ = stream.set_nodelay(true);
                let register = json!({
                    "type": "register",
                    "hostId": state.host_id,
                    "token": token,
                    "capabilities": ["herdr"],
                    "protocol": 1,
                });
                let mut line = register.to_string();
                line.push('\n');
                if stream.write_all(line.as_bytes()).is_err() {
                    thread::sleep(Duration::from_secs(1));
                    continue;
                }
                let _ = stream.flush();
                let Ok(read_stream) = stream.try_clone() else {
                    thread::sleep(Duration::from_secs(1));
                    continue;
                };
                let reader = BufReader::new(read_stream);
                for incoming in reader.lines() {
                    let Ok(incoming) = incoming else { break };
                    let incoming = incoming.trim();
                    if incoming.is_empty() {
                        continue;
                    }
                    let message: Value = match serde_json::from_str(incoming) {
                        Ok(v) => v,
                        Err(_) => continue,
                    };
                    let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
                    let response = match kind {
                        "ping" => json!({ "type": "pong" }),
                        "command" => {
                            let request_id = message.get("requestId").and_then(Value::as_str).unwrap_or("");
                            let envelope = message.get("envelope").cloned().unwrap_or(Value::Null);
                            handle_command(&mut state, request_id, &envelope)
                        }
                        "registered" => continue,
                        _ => continue,
                    };
                    let mut out = response.to_string();
                    out.push('\n');
                    if stream_write_line(&stream, &out).is_err() {
                        break;
                    }
                }
                eprintln!("ons-connector: relay connection closed, reconnecting outward");
            }
            Err(error) => {
                eprintln!("ons-connector: connect {relay}: {error}; retrying");
            }
        }
        thread::sleep(Duration::from_secs(1));
    }
}

fn stream_write_line(stream: &TcpStream, line: &str) -> std::io::Result<()> {
    let mut writer = stream.try_clone()?;
    writer.write_all(line.as_bytes())?;
    writer.flush()
}
