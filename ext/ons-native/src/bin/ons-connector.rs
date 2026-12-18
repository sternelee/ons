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
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use ons_native::{
    herdr,
    security::{decrypt_string, encrypt_string, now_ms, unb64, verify_command},
    attachments, session, ws,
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

fn config_path(dir: &Path) -> PathBuf {
    dir.join("connector.json")
}

fn load_config(dir: &Path) -> Value {
    fs::read_to_string(config_path(dir))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .unwrap_or_else(|| json!({}))
}

fn save_config(dir: &Path, value: &Value) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    let path = config_path(dir);
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("write {}: {e}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn which(bin: &str) -> Option<String> {
    let path = env::var_os("PATH")?;
    for dir in env::split_paths(&path) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate.display().to_string());
        }
    }
    None
}

fn status_json(dir: &Path, args: &[String]) -> Value {
    let cfg = load_config(dir);
    let relay = arg_value(args, "--relay")
        .or_else(|| cfg.get("relay").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_default();
    let host_id = arg_value(args, "--host-id")
        .or_else(|| cfg.get("hostId").and_then(Value::as_str).map(str::to_owned))
        .or_else(|| env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "connector".to_owned());
    let name = arg_value(args, "--name")
        .or_else(|| cfg.get("name").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| host_id.clone());
    let token_present = arg_value(args, "--token")
        .or_else(|| cfg.get("token").and_then(Value::as_str).map(str::to_owned))
        .or_else(|| env::var("ONS_RELAY_TOKEN").ok())
        .map(|t| !t.trim().is_empty())
        .unwrap_or(false);
    let (content_key, key_id, approved) = load_remote(dir);
    let snapshot_ok = herdr::snapshot().is_ok();
    let socket = herdr::socket_path();
    let hc_bin = dir.join("hc");
    let _ = hc_bin;
    let herdr_bin = which("herdr");
    let claude_bin = which("claude");
    let codex_bin = which("codex");
    json!({
        "ok": true,
        "version": env!("CARGO_PKG_VERSION"),
        "configPath": config_path(dir).display().to_string(),
        "configExists": config_path(dir).is_file(),
        "relay": relay,
        "hostId": host_id,
        "name": name,
        "tokenPresent": token_present,
        "herdr": {
            "binary": herdr_bin,
            "socket": socket.display().to_string(),
            "socketExists": socket.exists(),
            "connected": snapshot_ok,
        },
        "agents": snapshot_ok,
        "hc": which("hc"),
        "agentsAuth": {
            "claude": claude_bin.is_some(),
            "codex": codex_bin.is_some(),
        },
        "pairing": {
            "contentKey": content_key.is_some(),
            "keyId": key_id,
            "approvedDevices": approved.len(),
        },
    })
}

fn service_path() -> Option<PathBuf> {
    env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .map(|dir| dir.join("systemd").join("user").join("ons-connector.service"))
}

fn install_service() -> Result<Value, String> {
    if !cfg!(target_os = "linux") {
        return Err("systemd user service install is Linux-only".to_owned());
    }
    let unit = service_path().ok_or("could not resolve ~/.config")?;
    let exe = env::current_exe().map_err(|e| format!("current executable: {e}"))?;
    if let Some(parent) = unit.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
    }
    let text = format!(
        "[Unit]\nDescription=Ons connector for coding agents\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nExecStart={} run\nRestart=always\nRestartSec=3\nMemoryMax=200M\nCPUQuota=25%\nNoNewPrivileges=true\nPrivateTmp=true\n\n[Install]\nWantedBy=default.target\n",
        exe.display()
    );
    fs::write(&unit, text).map_err(|e| format!("write {}: {e}", unit.display()))?;
    let reload = std::process::Command::new("systemctl")
        .args(["user", "daemon-reload"])
        .status();
    let enable = std::process::Command::new("systemctl")
        .args(["user", "enable", "--now", "ons-connector.service"])
        .status();
    let enable_ok = enable.map(|s| s.success()).unwrap_or(false);
    Ok(json!({
        "ok": enable_ok,
        "unit": unit.display().to_string(),
        "command": format!("{} run", exe.display()),
        "reload": reload.map(|s| s.success()).unwrap_or(false),
        "enabled": enable_ok,
        "hint": "If the service stops when you log out, run: sudo loginctl enable-linger $USER",
    }))
}

fn uninstall_service() -> Result<Value, String> {
    if !cfg!(target_os = "linux") {
        return Err("systemd user service uninstall is Linux-only".to_owned());
    }
    let unit = service_path().ok_or("could not resolve ~/.config")?;
    let _ = std::process::Command::new("systemctl")
        .args(["user", "disable", "--now", "ons-connector.service"])
        .status();
    let removed = if unit.exists() {
        fs::remove_file(&unit).is_ok()
    } else {
        false
    };
    let _ = std::process::Command::new("systemctl")
        .args(["user", "daemon-reload"])
        .status();
    Ok(json!({ "ok": true, "unit": unit.display().to_string(), "removed": removed }))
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

fn save_remote_attachments(target: &str, value: Option<&Value>) -> Result<Value, String> {
    let Some(value) = value else {
        return Ok(json!({ "ok": true, "files": [] }));
    };
    if !value.as_array().map(|a| !a.is_empty()).unwrap_or(false) {
        return Ok(json!({ "ok": true, "files": [] }));
    }
    let base = attachments::cache_dir();
    let _ = attachments::cleanup_old(&base);
    attachments::save_json(&base, target, &value.to_string())
}

fn kill_agent_value(snapshot: &Value, agent_name: &str) -> Result<Value, String> {
    let agent = find_agent(snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
    let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
    if let Some(addr) = pane_id.strip_prefix("hc:") {
        return herdr::hc_kill(addr);
    }
    if pane_id.is_empty() {
        return Err("agent has no pane_id".to_owned());
    }
    herdr::rpc("pane.close", json!({ "pane_id": pane_id }))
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
            let text = action.get("text").and_then(Value::as_str).unwrap_or("");
            let saved = save_remote_attachments(agent_name, action.get("attachments"))?;
            let files = saved.get("files").cloned().unwrap_or_else(|| json!([]));
            let prompt_text = attachments::format_prompt(text, &files);
            if prompt_text.trim().is_empty() {
                return Err("prompt missing text".to_owned());
            }
            let snapshot = herdr::snapshot()?;
            let agent = find_agent(&snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
            let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            if let Some(addr) = pane_id.strip_prefix("hc:") {
                let result = herdr::hc_send(addr, &prompt_text)?;
                Ok(json!({ "ok": true, "result": result, "files": files }))
            } else {
                let result = herdr::rpc("agent.prompt", json!({ "target": agent_name, "text": prompt_text }))?;
                Ok(json!({ "ok": true, "result": result, "files": files }))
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
        "stop_agent" => {
            let agent_name = action
                .get("agent")
                .and_then(Value::as_str)
                .or_else(|| action.get("target").and_then(Value::as_str))
                .ok_or("stop_agent missing agent")?;
            let snapshot = herdr::snapshot()?;
            let agent = find_agent(&snapshot, agent_name).ok_or_else(|| format!("agent_not_found: {agent_name}"))?;
            let pane_id = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            if let Some(addr) = pane_id.strip_prefix("hc:") {
                let result = herdr::hc_keys(addr, &["esc".to_owned()])?;
                Ok(json!({ "ok": true, "result": result }))
            } else {
                let result = herdr::rpc("agent.send_keys", json!({ "target": agent_name, "keys": ["esc"] }))?;
                Ok(json!({ "ok": true, "result": result }))
            }
        }
        "kill_agent" => {
            let agent_name = action
                .get("agent")
                .and_then(Value::as_str)
                .or_else(|| action.get("target").and_then(Value::as_str))
                .ok_or("kill_agent missing agent")?;
            let snapshot = herdr::snapshot()?;
            let result = kill_agent_value(&snapshot, agent_name)?;
            Ok(json!({ "ok": true, "result": result }))
        }
        "folders" => {
            let path = action.get("path").and_then(Value::as_str).unwrap_or("");
            let base = if path.trim().is_empty() {
                home_dir()
            } else {
                std::path::PathBuf::from(path)
            };
            let entries = std::fs::read_dir(&base).map_err(|e| format!("read {}: {e}", base.display()))?;
            let mut dirs: Vec<Value> = entries
                .flatten()
                .filter_map(|entry| {
                    let meta = entry.metadata().ok()?;
                    if !meta.is_dir() { return None; }
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with('.') || name == "node_modules" || name == "target" { return None; }
                    Some(json!({ "name": name, "path": entry.path().display().to_string() }))
                })
                .collect();
            dirs.sort_by(|a, b| a.get("name").and_then(Value::as_str).unwrap_or("").cmp(b.get("name").and_then(Value::as_str).unwrap_or("")));
            dirs.truncate(200);
            Ok(json!({ "ok": true, "path": base.display().to_string(), "parent": base.parent().map(|p| p.display().to_string()), "folders": dirs }))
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
            let cwd = action.get("cwd").and_then(Value::as_str).unwrap_or("");
            let mut pane_id = action
                .get("paneId")
                .and_then(Value::as_str)
                .or_else(|| action.get("pane_id").and_then(Value::as_str))
                .unwrap_or("")
                .to_owned();
            if pane_id.is_empty() {
                let snapshot = herdr::snapshot()?;
                if let Some(free) = snapshot
                    .get("panes")
                    .and_then(Value::as_array)
                    .and_then(|panes| {
                        panes.iter().find(|p| p.get("agent").map(Value::is_null).unwrap_or(true))
                            .and_then(|p| p.get("pane_id").and_then(Value::as_str))
                            .map(str::to_owned)
                    })
                {
                    pane_id = free;
                } else {
                    let target = snapshot
                        .get("panes")
                        .and_then(Value::as_array)
                        .and_then(|panes| {
                            panes.iter().find(|p| p.get("focused").and_then(Value::as_bool) == Some(true))
                                .or_else(|| panes.first())
                                .and_then(|p| p.get("pane_id").and_then(Value::as_str))
                                .map(str::to_owned)
                        });
                    let Some(target) = target else { return Err("no herdr pane available to split".to_owned()); };
                    let split = herdr::rpc("pane.split", json!({
                        "target_pane_id": target,
                        "direction": "right",
                        "cwd": if cwd.trim().is_empty() { Value::Null } else { json!(cwd.trim()) },
                        "focus": false,
                    }))?;
                    pane_id = split.get("pane").and_then(|p| p.get("pane_id")).and_then(Value::as_str)
                        .or_else(|| split.get("pane_id").and_then(Value::as_str))
                        .unwrap_or("").to_owned();
                    if pane_id.is_empty() { return Err("pane.split returned no pane id".to_owned()); }
                }
            }
            let args = action.get("args").cloned().unwrap_or_else(|| json!([]));
            let result = herdr::rpc(
                "agent.start",
                json!({ "name": name, "kind": agent_kind, "pane_id": pane_id, "args": args }),
            )?;
            Ok(json!({ "ok": true, "result": result, "paneId": pane_id }))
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

fn relay_http_base(relay: &str) -> String {
    let base = relay
        .trim()
        .trim_end_matches('/')
        .strip_suffix("/agent")
        .unwrap_or_else(|| relay.trim().trim_end_matches('/'));
    if let Some(rest) = base.strip_prefix("wss://") {
        format!("https://{rest}")
    } else if let Some(rest) = base.strip_prefix("ws://") {
        format!("http://{rest}")
    } else {
        base.to_owned()
    }
}

fn update_connector(dir: &Path, args: &[String]) -> Result<Value, String> {
    let cfg = load_config(dir);
    let relay = arg_value(args, "--relay")
        .or_else(|| cfg.get("relay").and_then(Value::as_str).map(str::to_owned))
        .ok_or("no paired relay; pass --relay or run `ons-connector pair` first")?;
    let base = relay_http_base(&normalize_relay_url(&relay));
    let sha_out = std::process::Command::new("curl")
        .args(["-fsSL", &format!("{base}/v1/connector.sha256")])
        .output()
        .map_err(|e| format!("curl: {e}"))?;
    if !sha_out.status.success() {
        return Err(format!("could not read checksum from {base}/v1/connector.sha256"));
    }
    let expected = String::from_utf8_lossy(&sha_out.stdout).trim().to_owned();
    let current = env::current_exe().map_err(|e| format!("current exe: {e}"))?;
    let tmp = current.with_extension("update.tmp");
    let status = std::process::Command::new("curl")
        .args(["-fsSL", &format!("{base}/v1/connector"), "-o"])
        .arg(&tmp)
        .status()
        .map_err(|e| format!("curl: {e}"))?;
    if !status.success() {
        let _ = fs::remove_file(&tmp);
        return Err("could not download connector from relay".to_owned());
    }
    let bytes = fs::read(&tmp).map_err(|e| format!("read update: {e}"))?;
    let actual = hex::encode(Sha256::digest(&bytes));
    if actual != expected {
        let _ = fs::remove_file(&tmp);
        return Err("downloaded connector checksum does not match relay".to_owned());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o755));
    }
    fs::rename(&tmp, &current).map_err(|e| format!("replace {}: {e}", current.display()))?;
    let restarted = std::process::Command::new("systemctl")
        .args(["user", "restart", "ons-connector.service"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    Ok(json!({
        "ok": true,
        "replaced": current.display().to_string(),
        "sha256": actual,
        "restarted": restarted,
        "note": "If not running as a service, restart the connector manually.",
    }))
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let command = args
        .first()
        .filter(|a| !a.starts_with('-'))
        .cloned()
        .unwrap_or_else(|| "run".to_owned());
    let dir = config_dir(&args);

    match command.as_str() {
        "status" | "doctor" => {
            let mut value = status_json(&dir, &args);
            if command == "doctor" {
                if let Some(obj) = value.as_object_mut() {
                    obj.insert("ok".to_owned(), json!(true));
                    obj.insert("doctor".to_owned(), json!(true));
                    obj.insert(
                        "notes".to_owned(),
                        json!([
                            "herdr server is started automatically when its socket is missing",
                            "attachments live in ~/.cache/one-node/attachments and are deleted after 24h",
                            "the service runs as a systemd user unit with MemoryMax=200M and CPUQuota=25%",
                        ]),
                    );
                }
            }
            println!("{}", serde_json::to_string_pretty(&value).unwrap_or_else(|_| value.to_string()));
            return;
        }
        "pair" => {
            let cfg = load_config(&dir);
            let relay = arg_value(&args, "--relay")
                .or_else(|| cfg.get("relay").and_then(Value::as_str).map(str::to_owned));
            let Some(relay) = relay else {
                eprintln!("ons-connector pair: --relay is required");
                std::process::exit(2);
            };
            let token = arg_value(&args, "--token")
                .or_else(|| env::var("ONS_RELAY_TOKEN").ok())
                .or_else(|| cfg.get("token").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_default();
            let host_id = arg_value(&args, "--host-id")
                .or_else(|| cfg.get("hostId").and_then(Value::as_str).map(str::to_owned))
                .or_else(|| env::var("HOSTNAME").ok())
                .unwrap_or_else(|| "connector".to_owned());
            let name = arg_value(&args, "--name")
                .or_else(|| cfg.get("name").and_then(Value::as_str).map(str::to_owned))
                .unwrap_or_else(|| host_id.clone());
            let next = json!({
                "relay": normalize_relay_url(&relay),
                "token": token,
                "hostId": host_id,
                "name": name,
                "pairedAt": now_ms(),
            });
            match save_config(&dir, &next) {
                Ok(()) => {
                    println!("{}", serde_json::to_string_pretty(&json!({
                        "ok": true,
                        "configPath": config_path(&dir).display().to_string(),
                        "hostId": host_id,
                        "name": name,
                        "relay": normalize_relay_url(&relay),
                    })).unwrap_or_default());
                    return;
                }
                Err(error) => {
                    eprintln!("ons-connector pair: {error}");
                    std::process::exit(1);
                }
            }
        }
        "unpair" => {
            let mut removed = Vec::new();
            for name in ["connector.json", "remote.json", "remote-device.json", "demo-devices.json"] {
                let path = dir.join(name);
                if fs::remove_file(&path).is_ok() {
                    removed.push(path.display().to_string());
                }
            }
            println!("{}", serde_json::to_string_pretty(&json!({ "ok": true, "removed": removed })).unwrap_or_default());
            return;
        }
        "update" => match update_connector(&dir, &args) {
            Ok(value) => {
                println!("{}", serde_json::to_string_pretty(&value).unwrap_or_default());
                return;
            }
            Err(error) => {
                eprintln!("ons-connector update: {error}");
                std::process::exit(1);
            }
        },
        "install-service" => match install_service() {
            Ok(value) => {
                println!("{}", serde_json::to_string_pretty(&value).unwrap_or_default());
                if value.get("ok").and_then(Value::as_bool) != Some(true) {
                    std::process::exit(1);
                }
                return;
            }
            Err(error) => {
                eprintln!("ons-connector install-service: {error}");
                std::process::exit(1);
            }
        },
        "uninstall-service" => match uninstall_service() {
            Ok(value) => {
                println!("{}", serde_json::to_string_pretty(&value).unwrap_or_default());
                return;
            }
            Err(error) => {
                eprintln!("ons-connector uninstall-service: {error}");
                std::process::exit(1);
            }
        },
        "run" | "start" => {}
        other => {
            eprintln!("ons-connector: unknown command {other}\nusage: ons-connector [run|pair|status|doctor|update|install-service|uninstall-service|unpair] [--relay URL] [--token SECRET] [--name NAME] [--host-id ID] [--config-dir DIR]");
            std::process::exit(2);
        }
    }

    let cfg = load_config(&dir);
    let relay = match arg_value(&args, "--relay")
        .or_else(|| env::var("ONS_RELAY_URL").ok())
        .or_else(|| cfg.get("relay").and_then(Value::as_str).map(str::to_owned))
    {
        Some(v) => normalize_relay_url(&v),
        None => {
            eprintln!("ons-connector: --relay host:port or ws://host:port/agent is required (or run `ons-connector pair` first)");
            std::process::exit(2);
        }
    };
    if let Some(socket) = arg_value(&args, "--socket") {
        // SAFETY: set once before spawning any threads that read the env.
        unsafe { env::set_var("HERDR_SOCKET", socket) };
    }
    let token = arg_value(&args, "--token")
        .or_else(|| env::var("ONS_RELAY_TOKEN").ok())
        .or_else(|| cfg.get("token").and_then(Value::as_str).map(str::to_owned));
    let dir = config_dir(&args);
    let (content_key, key_id, approved) = load_remote(&dir);
    let host_id = arg_value(&args, "--host-id")
        .or_else(|| env::var("HOSTNAME").ok())
        .or_else(|| cfg.get("hostId").and_then(Value::as_str).map(str::to_owned))
        .map(|h| h.trim().to_owned())
        .filter(|h| !h.is_empty())
        .unwrap_or_else(|| "connector".to_owned());
    let name = arg_value(&args, "--name")
        .or_else(|| env::var("ONS_RELAY_NAME").ok())
        .or_else(|| cfg.get("name").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| host_id.clone());
    let mut state = ConnectorState {
        host_id,
        name,
        content_key,
        key_id,
        approved,
        seen: HashSet::new(),
    };
    let _ = ons_native::One::ensure_herdr();
    let _ = attachments::cleanup_old(&attachments::cache_dir());
    eprintln!(
        "ons-connector: outbound relay {relay}, host {} ({}, {} approved devices)",
        state.host_id,
        state.name,
        state.approved.len()
    );

    loop {
        let _ = ons_native::One::ensure_herdr();
        match ws::connect(&relay) {
            Ok((mut reader, writer)) => {
                let register = json!({
                    "t": "register",
                    "hostId": state.host_id,
                    "name": state.name,
                    "token": token,
                    "proto": 2,
                    "version": env!("CARGO_PKG_VERSION"),
                    "capabilities": ["herdr", "hc", "messages", "web", "attachments", "stop", "kill", "folders"],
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
