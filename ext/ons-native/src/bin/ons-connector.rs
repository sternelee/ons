//! ons-connector — outbound WebSocket connector for ons-relay.
//!
//! Connects outward to `ons-relay`'s `/agent` endpoint (no inbound port),
//! pushes live herdr / Herdr.app agent snapshots, and executes web/mobile
//! commands (snapshot, messages, read, prompt, send_keys, focus, …) as well as
//! signed + E2EE device command envelopes.
//!
//! Usage:
//!   ons-connector --relay ws://127.0.0.1:8787 [--token SECRET]
//!                 [--config-dir ~/.config/nsh-one] [--host-id linux-vps] [--name "Linux VPS"]

use std::{
    collections::HashSet,
    env,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde_json::{Value, json};

use ons_native::{
    herdr,
    security::{decrypt_string, encrypt_string, now_ms, unb64, verify_command},
    session, ws,
};

struct ConnectorState {
    host_id: String,
    name: String,
    content_key: Option<[u8; 32]>,
    key_id: String,
    approved: Vec<(String, String)>,
    seen: HashSet<String>,
}

fn arg_value(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn home_dir() -> std::path::PathBuf {
    env::var("HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| std::path::PathBuf::from("."))
}

fn config_dir(args: &[String]) -> std::path::PathBuf {
    if let Some(dir) = arg_value(args, "--config-dir") {
        return std::path::PathBuf::from(dir);
    }
    if let Ok(dir) = env::var("NSH_ONE_CONFIG_DIR") {
        if !dir.trim().is_empty() {
            return std::path::PathBuf::from(dir);
        }
    }
    home_dir().join(".config").join("nsh-one")
}

fn load_remote(dir: &std::path::Path) -> (Option<[u8; 32]>, String, Vec<(String, String)>) {
    let path = dir.join("remote.json");
    let Ok(text) = std::fs::read_to_string(&path) else {
        return (None, "key-v1".to_owned(), Vec::new());
    };
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return (None, "key-v1".to_owned(), Vec::new());
    };
    let key = value
        .get("contentKey")
        .and_then(Value::as_str)
        .and_then(|s| unb64(s).ok())
        .and_then(|b| b.as_slice().try_into().ok());
    let key_id = value
        .get("keyId")
        .and_then(Value::as_str)
        .unwrap_or("key-v1")
        .to_owned();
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
    (key, key_id, approved)
}

fn normalize_relay_url(raw: &str) -> String {
    let trimmed = raw.trim();
    let with_scheme = if !trimmed.contains("://") {
        format!("ws://{trimmed}")
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        format!("ws://{rest}")
    } else if let Some(rest) = trimmed.strip_prefix("https://") {
        format!("wss://{rest}")
    } else {
        trimmed.to_owned()
    };
    if let Some((scheme, rest)) = with_scheme.split_once("://") {
        let has_path = rest.contains('/');
        if !has_path {
            return format!("{scheme}://{rest}/agent");
        }
        if rest.ends_with('/') {
            return format!("{with_scheme}agent");
        }
    }
    with_scheme
}

fn find_agent(snapshot: &Value, name: &str) -> Option<Value> {
    snapshot
        .get("agents")
        .and_then(Value::as_array)
        .and_then(|list| {
            list.iter()
                .find(|a| a.get("name").and_then(Value::as_str) == Some(name))
                .cloned()
        })
}

fn agent_cwd(agent: &Value) -> String {
    agent
        .get("foreground_cwd")
        .and_then(Value::as_str)
        .or_else(|| agent.get("cwd").and_then(Value::as_str))
        .unwrap_or("")
        .trim_end_matches('/')
        .to_owned()
}

fn agent_kind(agent: &Value) -> String {
    agent
        .get("agent")
        .and_then(Value::as_str)
        .or_else(|| agent.get("agent_session").and_then(|s| s.get("agent")).and_then(Value::as_str))
        .unwrap_or("")
        .to_owned()
}

fn agent_session_id(agent: &Value) -> String {
    agent
        .get("agent_session")
        .and_then(|s| s.get("value"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned()
}

fn read_pane_text(pane_id: &str, lines: u32) -> Result<String, String> {
    if let Some(addr) = pane_id.strip_prefix("hc:") {
        return herdr::hc_read(addr, lines);
    }
    let result = herdr::rpc(
        "pane.read",
        json!({ "pane_id": pane_id, "source": "recent_unwrapped", "lines": lines.max(1) }),
    )?;
    Ok(result
        .pointer("/read/text")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned())
}

fn execute_action(action: &Value) -> Result<Value, String> {
    let kind = action.get("action").and_then(Value::as_str).unwrap_or("");
    match kind {
        "snapshot" => herdr::snapshot(),
        "list" => {
            let snapshot = herdr::snapshot()?;
            Ok(json!({ "agents": snapshot.get("agents").cloned().unwrap_or_else(|| json!([])) }))
        }
        "messages" => {
            let agent_name = action.get("agent").and_then(Value::as_str).unwrap_or("");
            let limit = action.get("limit").and_then(Value::as_u64).unwrap_or(120) as usize;
            let snapshot = herdr::snapshot()?;
            let Some(agent) = find_agent(&snapshot, agent_name) else {
                return Err(format!("agent_not_found: {agent_name}"));
            };
            let kind = agent_kind(&agent);
            let id = agent_session_id(&agent);
            let cwd = agent_cwd(&agent);
            Ok(session::read_session(&kind, &id, &cwd, limit))
        }
        "timeline" => {
            let agent_name = action.get("agent").and_then(Value::as_str).unwrap_or("");
            let mut kind = action.get("kind").and_then(Value::as_str).unwrap_or("").to_owned();
            let mut cwd = action.get("cwd").and_then(Value::as_str).unwrap_or("").to_owned();
            let mut id = action.get("sessionId").and_then(Value::as_str).unwrap_or("").to_owned();
            if !agent_name.is_empty() {
                if let Ok(snapshot) = herdr::snapshot() {
                    if let Some(agent) = find_agent(&snapshot, agent_name) {
                        if kind.is_empty() { kind = agent_kind(&agent); }
                        if cwd.is_empty() { cwd = agent_cwd(&agent); }
                        if id.is_empty() { id = agent_session_id(&agent); }
                    }
                }
            }
            Ok(session::read_timeline(&kind, &id, &cwd))
        }
        "media" => {
            let path = action.get("path").and_then(Value::as_str).unwrap_or("");
            if path.is_empty() {
                Err("media missing path".to_owned())
            } else {
                let value = session::media_data_url(path);
                if value.get("ok").and_then(Value::as_bool) == Some(true) {
                    Ok(value)
                } else {
                    Err(value.get("error").and_then(Value::as_str).unwrap_or("could not read image").to_owned())
                }
            }
        }
        "commands" => {
            let agent_name = action.get("agent").and_then(Value::as_str).unwrap_or("");
            let mut kind = action.get("kind").and_then(Value::as_str).unwrap_or("").to_owned();
            let mut cwd = action.get("cwd").and_then(Value::as_str).unwrap_or("").to_owned();
            if !agent_name.is_empty() {
                if let Ok(snapshot) = herdr::snapshot() {
                    if let Some(agent) = find_agent(&snapshot, agent_name) {
                        if kind.is_empty() { kind = agent_kind(&agent); }
                        if cwd.is_empty() { cwd = agent_cwd(&agent); }
                    }
                }
            }
            Ok(session::chat_commands(&kind, &cwd))
        }
        "files" => {
            let agent_name = action.get("agent").and_then(Value::as_str).unwrap_or("");
            let mut cwd = action.get("cwd").and_then(Value::as_str).unwrap_or("").to_owned();
            if cwd.is_empty() && !agent_name.is_empty() {
                if let Ok(snapshot) = herdr::snapshot() {
                    if let Some(agent) = find_agent(&snapshot, agent_name) {
                        cwd = agent_cwd(&agent);
                    }
                }
            }
            Ok(session::project_files(&cwd))
        }
        "read" => {
            let lines = action.get("lines").and_then(Value::as_u64).unwrap_or(140) as u32;
            let pane_id = if let Some(id) = action.get("paneId").and_then(Value::as_str) {
                id.to_owned()
            } else {
                let agent_name = action
                    .get("agent")
                    .and_then(Value::as_str)
                    .or_else(|| action.get("target").and_then(Value::as_str))
                    .unwrap_or("");
                let snapshot = herdr::snapshot()?;
                find_agent(&snapshot, agent_name)
                    .and_then(|a| a.get("pane_id").and_then(Value::as_str).map(str::to_owned))
                    .ok_or_else(|| format!("agent_not_found: {agent_name}"))?
            };
            let text = read_pane_text(&pane_id, lines)?;
            Ok(json!({ "ok": true, "text": text, "paneId": pane_id }))
        }
        "pane_read" => {
            let pane_id = action
                .get("paneId")
                .and_then(Value::as_str)
                .or_else(|| action.get("pane_id").and_then(Value::as_str))
                .ok_or("pane_read missing paneId")?;
            let lines = action.get("lines").and_then(Value::as_u64).unwrap_or(120) as u32;
            let text = read_pane_text(pane_id, lines)?;
            Ok(json!({ "ok": true, "text": text, "paneId": pane_id }))
        }
        "prompt" => {
            let agent_name = action
                .get("agent")
                .and_then(Value::as_str)
                .or_else(|| action.get("target").and_then(Value::as_str))
                .ok_or("prompt missing agent")?;
            let text = action.get("text").and_then(Value::as_str).ok_or("prompt missing text")?;
            let snapshot = herdr::snapshot()?;
            let agent = find_agent(&snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
            let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            if let Some(addr) = pane_id.strip_prefix("hc:") {
                let result = herdr::hc_send(addr, text)?;
                Ok(json!({ "ok": true, "result": result }))
            } else {
                let result = herdr::rpc("agent.prompt", json!({ "target": agent_name, "text": text }))?;
                Ok(json!({ "ok": true, "result": result }))
            }
        }
        "send_keys" => {
            let agent_name = action
                .get("agent")
                .and_then(Value::as_str)
                .or_else(|| action.get("target").and_then(Value::as_str))
                .ok_or("send_keys missing agent")?;
            let keys: Vec<String> = action
                .get("keys")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default();
            if keys.is_empty() {
                return Err("send_keys missing keys".to_owned());
            }
            let snapshot = herdr::snapshot()?;
            let agent = find_agent(&snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
            let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            if let Some(addr) = pane_id.strip_prefix("hc:") {
                let result = herdr::hc_keys(addr, &keys)?;
                Ok(json!({ "ok": true, "result": result }))
            } else {
                let result = herdr::rpc("agent.send_keys", json!({ "target": agent_name, "keys": keys }))?;
                Ok(json!({ "ok": true, "result": result }))
            }
        }
        "focus" => {
            let agent_name = action
                .get("agent")
                .and_then(Value::as_str)
                .or_else(|| action.get("target").and_then(Value::as_str))
                .ok_or("focus missing agent")?;
            let snapshot = herdr::snapshot()?;
            let agent = find_agent(&snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
            let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            if let Some(addr) = pane_id.strip_prefix("hc:") {
                let result = herdr::hc_focus(addr)?;
                Ok(json!({ "ok": true, "result": result }))
            } else {
                let result = herdr::rpc("agent.focus", json!({ "target": agent_name }))?;
                Ok(json!({ "ok": true, "result": result }))
            }
        }
        "start_agent" => {
            let name = action.get("name").and_then(Value::as_str).ok_or("start_agent missing name")?;
            let agent_kind = action.get("kind").and_then(Value::as_str).ok_or("start_agent missing kind")?;
            let pane_id = action
                .get("paneId")
                .and_then(Value::as_str)
                .or_else(|| action.get("pane_id").and_then(Value::as_str))
                .ok_or("start_agent missing paneId")?;
            let args = action.get("args").cloned().unwrap_or_else(|| json!([]));
            let result = herdr::rpc(
                "agent.start",
                json!({ "name": name, "kind": agent_kind, "pane_id": pane_id, "args": args }),
            )?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "echo" => Ok(json!({ "ok": true, "echo": action.get("payload").cloned().unwrap_or(Value::Null) })),
        other => Err(format!("unsupported remote action: {other}")),
    }
}

fn handle_command(state: &mut ConnectorState, request_id: &str, msg: &Value) -> Value {
    // Signed + E2EE device envelope path (native One clients).
    if let Some(envelope) = msg.get("envelope") {
        let now = now_ms();
        let verified = match verify_command(envelope, &state.approved, now, 300_000, &mut state.seen) {
            Ok(v) => v,
            Err(error) => {
                return json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": error });
            }
        };
        let Some(content_key) = state.content_key else {
            return json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": "no_content_key_configured" });
        };
        let payload_text = verified.get("payload").and_then(Value::as_str).unwrap_or("");
        let encrypted: Value = match serde_json::from_str(payload_text) {
            Ok(v) => v,
            Err(error) => {
                return json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": format!("payload is not an encrypted envelope: {error}") });
            }
        };
        let plaintext = match decrypt_string(&content_key, &encrypted) {
            Ok(v) => v,
            Err(error) => {
                return json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": error });
            }
        };
        let action: Value = match serde_json::from_str(&plaintext) {
            Ok(v) => v,
            Err(error) => {
                return json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": format!("decrypted payload is not JSON: {error}") });
            }
        };
        let response = match execute_action(&action) {
            Ok(v) => json!({ "ok": true, "result": v }),
            Err(error) => json!({ "ok": false, "error": error }),
        };
        return match encrypt_string(&content_key, &state.key_id, &response.to_string()) {
            Ok(encrypted_response) => json!({
                "t": "response",
                "requestId": request_id,
                "hostId": state.host_id,
                "ok": true,
                "payload": encrypted_response,
            }),
            Err(error) => json!({ "t": "response", "requestId": request_id, "hostId": state.host_id, "ok": false, "error": error }),
        };
    }

    // Plain relay-authenticated web/mobile command path.
    let result = execute_action(msg);
    match result {
        Ok(value) => {
            // `snapshot` returns the snapshot itself; wrap it so the relay/UI
            // can consistently read `result`.
            let result_value = if value.get("agents").is_some() && value.get("panes").is_some() {
                value
            } else {
                value
            };
            json!({
                "t": "response",
                "requestId": request_id,
                "hostId": state.host_id,
                "ok": true,
                "result": result_value,
            })
        }
        Err(error) => json!({
            "t": "response",
            "requestId": request_id,
            "hostId": state.host_id,
            "ok": false,
            "error": error,
        }),
    }
}

fn spawn_status_thread(writer: ws::WsWriter, host_id: String, alive: Arc<AtomicBool>) {
    let _ = thread::Builder::new()
        .name("ons-connector-status".to_owned())
        .spawn(move || {
            let mut first = true;
            while alive.load(Ordering::SeqCst) {
                if !first {
                    thread::sleep(Duration::from_secs(2));
                }
                first = false;
                if !alive.load(Ordering::SeqCst) {
                    break;
                }
                if let Ok(snapshot) = herdr::snapshot() {
                    let msg = json!({
                        "t": "status",
                        "hostId": host_id,
                        "snapshot": snapshot,
                        "at": now_ms(),
                    });
                    if writer.send_text(&msg.to_string()).is_err() {
                        break;
                    }
                }
            }
        });
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let relay = match arg_value(&args, "--relay") {
        Some(v) => normalize_relay_url(&v),
        None => {
            eprintln!("ons-connector: --relay host:port or ws://host:port/agent is required");
            std::process::exit(2);
        }
    };
    if let Some(socket) = arg_value(&args, "--socket") {
        // SAFETY: set once before spawning any threads that read the env.
        unsafe { env::set_var("HERDR_SOCKET", socket) };
    }
    let token = arg_value(&args, "--token").or_else(|| env::var("ONS_RELAY_TOKEN").ok());
    let dir = config_dir(&args);
    let (content_key, key_id, approved) = load_remote(&dir);
    let host_id = arg_value(&args, "--host-id")
        .or_else(|| env::var("HOSTNAME").ok())
        .map(|h| h.trim().to_owned())
        .filter(|h| !h.is_empty())
        .unwrap_or_else(|| "connector".to_owned());
    let name = arg_value(&args, "--name")
        .or_else(|| env::var("ONS_RELAY_NAME").ok())
        .unwrap_or_else(|| host_id.clone());
    let mut state = ConnectorState {
        host_id,
        name,
        content_key,
        key_id,
        approved,
        seen: HashSet::new(),
    };
    eprintln!(
        "ons-connector: outbound relay {relay}, host {} ({}, {} approved devices)",
        state.host_id,
        state.name,
        state.approved.len()
    );

    loop {
        match ws::connect(&relay) {
            Ok((mut reader, writer)) => {
                let register = json!({
                    "t": "register",
                    "hostId": state.host_id,
                    "name": state.name,
                    "token": token,
                    "proto": 2,
                    "version": env!("CARGO_PKG_VERSION"),
                    "capabilities": ["herdr", "hc", "messages", "web"],
                });
                if writer.send_text(&register.to_string()).is_err() {
                    thread::sleep(Duration::from_secs(1));
                    continue;
                }
                let alive = Arc::new(AtomicBool::new(true));
                let mut status_started = false;
                loop {
                    let Ok(text) = reader.read_text() else { break };
                    let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
                    let t = msg.get("t").and_then(Value::as_str).unwrap_or("");
                    match t {
                        "registered" => {
                            if !status_started {
                                status_started = true;
                                spawn_status_thread(writer.clone(), state.host_id.clone(), alive.clone());
                            }
                        }
                        "error" => {
                            eprintln!("ons-connector: relay error: {}", msg.get("error").and_then(Value::as_str).unwrap_or("unknown"));
                        }
                        "ping" => {
                            let _ = writer.send_text(&json!({ "t": "pong", "at": now_ms() }).to_string());
                        }
                        "pong" => {}
                        "command" => {
                            let request_id = msg.get("requestId").and_then(Value::as_str).unwrap_or("").to_owned();
                            let response = handle_command(&mut state, &request_id, &msg);
                            if writer.send_text(&response.to_string()).is_err() {
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                alive.store(false, Ordering::SeqCst);
                eprintln!("ons-connector: relay connection closed, reconnecting outward");
            }
            Err(error) => {
                eprintln!("ons-connector: connect {relay}: {error}; retrying");
            }
        }
        thread::sleep(Duration::from_secs(1));
    }
}
