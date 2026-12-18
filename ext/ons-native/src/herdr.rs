//! Herdr Unix socket client (newline-delimited JSON, protocol 22).
//!
//! One connection carries one request (the server closes it after the
//! response). The watcher keeps a second connection open for
//! `events.subscribe` and refreshes the cached `session.snapshot` whenever an
//! event arrives or `events_lost` is reported.

use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};

use crate::llm::run_cli;

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

pub fn socket_path() -> PathBuf {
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

pub fn home_dir() -> PathBuf {
    env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

#[cfg(unix)]
fn connect(timeout: Duration) -> Result<std::os::unix::net::UnixStream, String> {
    use std::os::unix::net::UnixStream;
    let path = socket_path();
    let stream = UnixStream::connect(&path)
        .map_err(|e| format!("herdr socket {}: {e}", path.display()))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    Ok(stream)
}

#[cfg(not(unix))]
fn connect(_timeout: Duration) -> Result<(), String> {
    Err("herdr socket requires a Unix platform".to_owned())
}

/// One request/response round trip over a fresh connection.
#[cfg(unix)]
pub fn rpc(method: &str, params: Value) -> Result<Value, String> {
    let id = format!("ons-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed));
    let mut stream = connect(Duration::from_secs(8))?;
    let request = json!({ "id": id, "method": method, "params": params });
    let mut line = serde_json::to_string(&request).map_err(|e| e.to_string())?;
    line.push('\n');
    stream
        .write_all(line.as_bytes())
        .map_err(|e| format!("write {method}: {e}"))?;
    stream.flush().ok();

    let reader = BufReader::new(stream);
    for incoming in reader.lines() {
        let incoming = incoming.map_err(|e| format!("read {method}: {e}"))?;
        if incoming.trim().is_empty() {
            continue;
        }
        let value: Value = match serde_json::from_str(&incoming) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if value.get("id").and_then(Value::as_str) != Some(id.as_str()) {
            // A subscription event that slipped in; keep reading.
            continue;
        }
        if let Some(error) = value.get("error") {
            let code = error.get("code").and_then(Value::as_str).unwrap_or("error");
            let message = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("request failed");
            return Err(format!("{code}: {message}"));
        }
        return Ok(value.get("result").cloned().unwrap_or(Value::Null));
    }
    Err(format!("herdr closed the connection before answering {method}"))
}

#[cfg(not(unix))]
pub fn rpc(_method: &str, _params: Value) -> Result<Value, String> {
    Err("herdr socket requires a Unix platform".to_owned())
}

/// Herdr.app (spaces/tabs/panes GUI) keeps its terminals in herdr-core and
/// exposes them through `hc`, separate from the `herdr` CLI socket. Merge both
/// populations so sessions started in Herdr.app appear in One alongside herdr
/// CLI agents.
fn hc_bin() -> String {
    if let Ok(path) = env::var("HC_BIN") {
        if !path.trim().is_empty() {
            return path;
        }
    }
    let bundled = home_dir().join(".local").join("bin").join("hc");
    if bundled.exists() {
        bundled.display().to_string()
    } else {
        "hc".to_owned()
    }
}

fn hc_disabled() -> bool {
    matches!(env::var("NSH_ONE_DISABLE_HC").as_deref(), Ok("1") | Ok("true"))
}

fn herdr_app_socket_path() -> PathBuf {
    env::var("HERDR_APP_SOCKET")
        .map(PathBuf::from)
        .unwrap_or_else(|_| home_dir().join(".config").join("herdr-app").join("herdr-app.sock"))
}

#[cfg(unix)]
fn unix_socket_live(path: &PathBuf) -> bool {
    use std::os::unix::net::UnixStream;
    UnixStream::connect(path).is_ok()
}

#[cfg(not(unix))]
fn unix_socket_live(_path: &PathBuf) -> bool {
    false
}

/// Herdr.app's hc terminals live in herdr-core independently of the GUI, so
/// they can outlive the app being closed. Only merge them while Herdr.app's
/// IPC socket is actually accepting connections.
fn herdr_app_running() -> bool {
    unix_socket_live(&herdr_app_socket_path())
}

fn hc_kind(raw: &str) -> String {
    match raw.to_ascii_lowercase().as_str() {
        "claude-code" | "claude" => "claude".to_owned(),
        "codex" | "codex-cli" => "codex".to_owned(),
        "opencode" => "opencode".to_owned(),
        "pi" => "pi".to_owned(),
        "omp" => "omp".to_owned(),
        "amp" => "amp".to_owned(),
        "grok" => "grok".to_owned(),
        "antigravity" | "agy" => "antigravity".to_owned(),
        "hermes" => "hermes".to_owned(),
        other => other.to_owned(),
    }
}

fn hc_status(raw: &str) -> &'static str {
    match raw.to_ascii_lowercase().as_str() {
        "blocked" | "waiting" | "needs_you" => "blocked",
        "done" => "done",
        "working" | "busy" => "working",
        "idle" => "idle",
        _ => "unknown",
    }
}

fn is_shell_agent(raw: &str) -> bool {
    matches!(
        raw.to_ascii_lowercase().as_str(),
        "" | "zsh" | "bash" | "sh" | "fish" | "tcsh" | "nu" | "pwsh" | "powershell" | "shell"
    )
}

fn sanitize_name(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() || ch == '.' || ch == '/' {
            out.push('-');
        }
    }
    out.trim_matches('-').chars().take(32).collect()
}

fn hc_get(address: &str) -> Option<Value> {
    let out = run_cli(
        &hc_bin(),
        &["get".to_owned(), address.to_owned()],
        Duration::from_secs(3),
    )
    .ok()?;
    serde_json::from_str::<Value>(out.trim()).ok()
}

/// Reads live agent terminals from `hc ls --json` (+ `hc get` for foreground
/// cwd) and maps them into herdr snapshot agents.
fn hc_snapshot() -> Result<(Vec<Value>, Vec<Value>), String> {
    if hc_disabled() {
        return Err("hc disabled".to_owned());
    }
    if !herdr_app_running() {
        return Err("herdr app is not running".to_owned());
    }
    let out = run_cli(
        &hc_bin(),
        &["ls".to_owned(), "--json".to_owned()],
        Duration::from_secs(4),
    )?;
    let value: Value = serde_json::from_str(out.trim())
        .map_err(|e| format!("hc ls returned non-JSON: {e}"))?;
    let mut agents = Vec::new();
    let mut panes = Vec::new();
    let Some(list) = value.get("terminals").and_then(Value::as_array) else {
        return Ok((agents, panes));
    };
    for term in list.iter().take(24) {
        let state = term.get("state").and_then(Value::as_str).unwrap_or("live");
        if state != "live" {
            continue;
        }
        let raw_agent = term.get("agent").and_then(Value::as_str).unwrap_or("");
        if is_shell_agent(raw_agent) {
            continue;
        }
        let Some(address) = term.get("address").and_then(Value::as_str) else {
            continue;
        };
        let detail = hc_get(address);
        let cwd = detail
            .as_ref()
            .and_then(|d| d.pointer("/foreground/cwd"))
            .and_then(Value::as_str)
            .or_else(|| term.get("cwd").and_then(Value::as_str))
            .unwrap_or("")
            .trim_end_matches('/')
            .to_owned();
        let project = cwd
            .rsplit('/')
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("herdr-app");
        let label = term.get("name").and_then(Value::as_str).filter(|s| !s.trim().is_empty());
        let base = sanitize_name(label.unwrap_or(project));
        let name = format!("{}-{}", if base.is_empty() { "agent".to_owned() } else { base }, sanitize_name(address));
        let kind = hc_kind(raw_agent);
        let status_raw = term
            .get("status")
            .and_then(Value::as_str)
            .or_else(|| detail.as_ref().and_then(|d| d.pointer("/status/state")).and_then(Value::as_str))
            .unwrap_or("unknown");
        let status = hc_status(status_raw);
        let title = detail
            .as_ref()
            .and_then(|d| d.get("title"))
            .and_then(Value::as_str)
            .or_else(|| term.get("name").and_then(Value::as_str))
            .unwrap_or(raw_agent);
        let turn = term
            .get("turn")
            .and_then(Value::as_u64)
            .or_else(|| detail.as_ref().and_then(|d| d.get("turn")).and_then(Value::as_u64))
            .unwrap_or(0);
        let tab_id = detail
            .as_ref()
            .and_then(|d| d.pointer("/labels/herdr.tab"))
            .and_then(Value::as_str)
            .unwrap_or("herdr-app");
        let where_label = detail
            .as_ref()
            .and_then(|d| d.pointer("/labels/where"))
            .and_then(Value::as_str)
            .or_else(|| term.get("where").and_then(Value::as_str))
            .unwrap_or("Herdr app");
        let pane_id = format!("hc:{address}");
        let agent_json = json!({
            "agent": kind,
            "agent_session": {
                "agent": kind,
                "kind": "id",
                "source": "herdr-app",
                "value": "",
            },
            "agent_status": status,
            "cwd": cwd,
            "foreground_cwd": cwd,
            "focused": false,
            "interactive_ready": true,
            "name": name,
            "pane_id": pane_id,
            "revision": turn,
            "state_change_seq": turn,
            "completion_seq": turn,
            "tab_id": tab_id,
            "terminal_id": address,
            "terminal_title": title,
            "terminal_title_stripped": title,
            "workspace_id": "herdr-app",
            "source": "herdr-app",
            "where": where_label,
        });
        agents.push(agent_json);
        panes.push(json!({
            "agent": kind,
            "agent_status": status,
            "cwd": cwd,
            "foreground_cwd": cwd,
            "focused": false,
            "pane_id": pane_id,
            "revision": turn,
            "tab_id": tab_id,
            "terminal_id": address,
            "terminal_title": title,
            "terminal_title_stripped": title,
            "workspace_id": "herdr-app",
            "source": "herdr-app",
        }));
    }
    Ok((agents, panes))
}

fn merge_hc(snapshot: &mut Value) -> bool {
    let Ok((mut agents, panes)) = hc_snapshot() else {
        return false;
    };
    if agents.is_empty() && panes.is_empty() {
        return false;
    }
    let existing_names: Vec<String> = snapshot
        .get("agents")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|a| a.get("name").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    for agent in &mut agents {
        if let Some(name) = agent.get("name").and_then(Value::as_str).map(str::to_owned) {
            if existing_names.iter().any(|n| n == &name) {
                if let Some(obj) = agent.as_object_mut() {
                    obj.insert("name".to_owned(), json!(format!("{name}-app")));
                }
            }
        }
    }
    if !snapshot.get("agents").map(Value::is_array).unwrap_or(false) {
        snapshot["agents"] = json!([]);
    }
    if !snapshot.get("panes").map(Value::is_array).unwrap_or(false) {
        snapshot["panes"] = json!([]);
    }
    if let Some(arr) = snapshot.get_mut("agents").and_then(Value::as_array_mut) {
        arr.extend(agents);
    }
    if let Some(arr) = snapshot.get_mut("panes").and_then(Value::as_array_mut) {
        arr.extend(panes);
    }
    if !snapshot
        .get("workspaces")
        .map(Value::is_array)
        .unwrap_or(false)
    {
        snapshot["workspaces"] = json!([]);
    }
    if let Some(arr) = snapshot.get_mut("workspaces").and_then(Value::as_array_mut) {
        if !arr
            .iter()
            .any(|w| w.get("workspace_id").and_then(Value::as_str) == Some("herdr-app"))
        {
            arr.push(json!({
                "workspace_id": "herdr-app",
                "label": "Herdr app",
                "number": 99,
                "focused": false,
                "pane_count": 0,
                "tab_count": 0,
                "agent_status": "unknown",
            }));
        }
    }
    if snapshot.get("version").and_then(Value::as_str).unwrap_or("").is_empty() {
        snapshot["version"] = json!("herdr-app");
    }
    true
}

/// Resolves an hc terminal address from a UI target name (e.g. `rpi-extension-t104`).
pub fn hc_address_for_target(target: &str) -> Option<String> {
    if let Some(addr) = target.strip_prefix("hc:") {
        return Some(addr.to_owned());
    }
    let cached = cache().lock().ok().and_then(|c| c.snapshot.clone());
    let snapshot = cached.or_else(|| snapshot().ok())?;
    let agents = snapshot.get("agents").and_then(Value::as_array)?;
    for agent in agents {
        if agent.get("name").and_then(Value::as_str) == Some(target) {
            if let Some(pane) = agent.get("pane_id").and_then(Value::as_str) {
                if let Some(addr) = pane.strip_prefix("hc:") {
                    return Some(addr.to_owned());
                }
            }
        }
    }
    None
}

fn take_last_lines(text: &str, lines: usize) -> String {
    let all: Vec<&str> = text.lines().collect();
    let start = all.len().saturating_sub(lines);
    all[start..].join("\n")
}

pub fn hc_read(address: &str, lines: u32) -> Result<String, String> {
    let out = run_cli(
        &hc_bin(),
        &["read".to_owned(), address.to_owned()],
        Duration::from_secs(5),
    )?;
    Ok(take_last_lines(&out, lines.max(1) as usize))
}

pub fn hc_send(address: &str, text: &str) -> Result<Value, String> {
    let out = run_cli(
        &hc_bin(),
        &["send".to_owned(), address.to_owned(), text.to_owned()],
        Duration::from_secs(8),
    )?;
    Ok(json!({ "ok": true, "text": out.trim() }))
}

pub fn hc_keys(address: &str, keys: &[String]) -> Result<Value, String> {
    let mut args = vec!["keys".to_owned(), address.to_owned()];
    args.extend(keys.iter().cloned());
    let out = run_cli(&hc_bin(), &args, Duration::from_secs(8))?;
    Ok(json!({ "ok": true, "text": out.trim() }))
}

pub fn hc_kill(address: &str) -> Result<Value, String> {
    let out = run_cli(
        &hc_bin(),
        &["kill".to_owned(), address.to_owned()],
        Duration::from_secs(8),
    )?;
    Ok(json!({ "ok": true, "text": out.trim() }))
}

pub fn hc_focus(address: &str) -> Result<Value, String> {
    let socket = herdr_app_socket_path();
    #[cfg(unix)]
    {
        use std::os::unix::net::UnixStream;
        let mut stream = UnixStream::connect(&socket)
            .map_err(|e| format!("herdr-app socket {}: {e}", socket.display()))?;
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let line = json!({ "do": "agent.focus", "terminal": address }).to_string() + "\n";
        stream.write_all(line.as_bytes()).map_err(|e| e.to_string())?;
        let mut reader = BufReader::new(stream);
        let mut response = String::new();
        let _ = reader.read_line(&mut response);
        Ok(json!({ "ok": true, "response": response.trim() }))
    }
    #[cfg(not(unix))]
    {
        Err("herdr-app socket requires a Unix platform".to_owned())
    }
}

fn agent_kind_slug(kind: &str) -> String {
    let lower = kind.to_ascii_lowercase();
    if lower.contains("claude") {
        "claude".to_owned()
    } else if lower.contains("codex") {
        "codex".to_owned()
    } else if lower == "pi" || lower.starts_with("pi-") {
        "pi".to_owned()
    } else if lower.is_empty() {
        "agent".to_owned()
    } else {
        let slug = sanitize_name(kind);
        if slug.is_empty() { "agent".to_owned() } else { slug }
    }
}

/// herdr CLI agent records do not carry a `name`; derive a stable, readable
/// one from the project folder + agent kind and disambiguate collisions with
/// the pane id. Existing names (including hc terminals) are preserved.
fn ensure_agent_names(snapshot: &mut Value) {
    let Some(agents) = snapshot.get_mut("agents").and_then(Value::as_array_mut) else {
        return;
    };
    let mut used: Vec<String> = agents
        .iter()
        .filter_map(|a| a.get("name").and_then(Value::as_str))
        .filter(|n| !n.trim().is_empty())
        .map(str::to_owned)
        .collect();
    for agent in agents.iter_mut() {
        let has_name = agent
            .get("name")
            .and_then(Value::as_str)
            .map(|n| !n.trim().is_empty())
            .unwrap_or(false);
        if has_name {
            continue;
        }
        let kind = agent.get("agent").and_then(Value::as_str).unwrap_or("");
        let kind_slug = agent_kind_slug(kind);
        let cwd = agent
            .get("foreground_cwd")
            .and_then(Value::as_str)
            .or_else(|| agent.get("cwd").and_then(Value::as_str))
            .unwrap_or("");
        let project_raw = cwd.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        let project = sanitize_name(project_raw);
        let mut base = if project.is_empty() {
            kind_slug
        } else {
            format!("{project}-{kind_slug}")
        };
        if base.is_empty() {
            base = "agent".to_owned();
        }
        let mut name = base.clone();
        if used.iter().any(|n| n == &name) {
            let pane = agent.get("pane_id").and_then(Value::as_str).unwrap_or("");
            let suffix = sanitize_name(pane);
            if !suffix.is_empty() {
                name = format!("{base}-{suffix}");
            }
            let mut n = 2;
            while used.iter().any(|u| u == &name) {
                name = format!("{base}-{n}");
                n += 1;
            }
        }
        used.push(name.clone());
        if let Some(obj) = agent.as_object_mut() {
            obj.insert("name".to_owned(), json!(name));
        }
    }
}

pub fn snapshot() -> Result<Value, String> {
    let herdr = rpc("session.snapshot", json!({}));
    match herdr {
        Ok(result) => {
            let mut snapshot = result.get("snapshot").cloned().unwrap_or(result);
            ensure_agent_names(&mut snapshot);
            merge_hc(&mut snapshot);
            Ok(snapshot)
        }
        Err(herdr_error) => {
            let mut snapshot = json!({
                "version": "herdr-app",
                "protocol": 0,
                "agents": [],
                "panes": [],
                "tabs": [],
                "workspaces": [],
                "layouts": [],
                "source": "herdr-app",
                "herdrError": herdr_error,
            });
            ensure_agent_names(&mut snapshot);
            if merge_hc(&mut snapshot) {
                Ok(snapshot)
            } else {
                Err(herdr_error)
            }
        }
    }
}

/* ----------------------------- watcher ----------------------------- */

#[derive(Default)]
struct Cache {
    snapshot: Option<Value>,
    error: Option<String>,
    updated_at: u64,
    version: Option<String>,
    protocol: Option<u64>,
    events: u64,
}

static CACHE: OnceLock<Arc<Mutex<Cache>>> = OnceLock::new();
static STARTED: OnceLock<()> = OnceLock::new();

fn cache() -> &'static Arc<Mutex<Cache>> {
    CACHE.get_or_init(|| Arc::new(Mutex::new(Cache::default())))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn refresh_cache() {
    match snapshot() {
        Ok(value) => {
            let mut cache = cache().lock().unwrap();
            cache.version = value.get("version").and_then(Value::as_str).map(str::to_owned);
            cache.protocol = value.get("protocol").and_then(Value::as_u64);
            cache.snapshot = Some(value);
            cache.error = None;
            cache.updated_at = now_millis();
        }
        Err(err) => {
            let mut cache = cache().lock().unwrap();
            cache.error = Some(err);
            cache.updated_at = now_millis();
        }
    }
}

fn subscriptions_for(snapshot: &Value) -> Value {
    let mut subs = vec![
        json!({ "type": "workspace.created" }),
        json!({ "type": "workspace.updated" }),
        json!({ "type": "workspace.closed" }),
        json!({ "type": "tab.created" }),
        json!({ "type": "tab.closed" }),
        json!({ "type": "tab.focused" }),
        json!({ "type": "pane.created" }),
        json!({ "type": "pane.closed" }),
        json!({ "type": "pane.updated" }),
        json!({ "type": "pane.exited" }),
        json!({ "type": "pane.agent_detected" }),
        json!({ "type": "layout.updated" }),
    ];
    if let Some(panes) = snapshot.get("panes").and_then(Value::as_array) {
        for pane in panes {
            if let Some(id) = pane.get("pane_id").and_then(Value::as_str) {
                if !id.starts_with("hc:") {
                    subs.push(json!({ "type": "pane.agent_status_changed", "pane_id": id }));
                }
            }
        }
    }
    json!({ "subscriptions": subs })
}

#[cfg(unix)]
fn watch_loop() {
    loop {
        let snapshot = {
            let cache = cache().lock().unwrap();
            cache.snapshot.clone()
        }
        .unwrap_or(Value::Null);

        match connect(Duration::from_millis(800)) {
            Ok(mut stream) => {
                let request = json!({
                    "id": "ons-watch",
                    "method": "events.subscribe",
                    "params": subscriptions_for(&snapshot),
                });
                let mut line = serde_json::to_string(&request).unwrap_or_default();
                line.push('\n');
                let subscribed = stream
                    .write_all(line.as_bytes())
                    .and_then(|_| stream.flush())
                    .is_ok();

                if subscribed {
                    let reader = BufReader::new(stream);
                    let mut lines = reader.lines();
                    loop {
                        match lines.next() {
                            Some(Ok(incoming)) => {
                                if incoming.trim().is_empty() {
                                    continue;
                                }
                                let lost = incoming.contains("events_lost");
                                if !incoming.contains("\"id\":\"ons-watch\"") {
                                    {
                                        let mut cache = cache().lock().unwrap();
                                        cache.events = cache.events.saturating_add(1);
                                    }
                                    refresh_cache();
                                }
                                if lost {
                                    break; // reconnect to refresh pane-scoped subscriptions
                                }
                            }
                            Some(Err(_)) => break,
                            None => break,
                        }
                    }
                }
            }
            Err(err) => {
                let mut cache = cache().lock().unwrap();
                cache.error = Some(err);
                cache.updated_at = now_millis();
            }
        }
        refresh_cache();
        thread::sleep(Duration::from_millis(1200));
    }
}

#[cfg(not(unix))]
fn watch_loop() {}

/// Starts the background event watcher (idempotent) and primes the cache.
pub fn ensure_watcher() {
    STARTED.get_or_init(|| {
        refresh_cache();
        thread::Builder::new()
            .name("ons-herdr-watch".to_owned())
            .spawn(watch_loop)
            .ok();
    });
}

/// Cached snapshot as JSON: `{ ok, connected, version, protocol, events,
/// updatedAt, snapshot?, error? }`.
pub fn cached_snapshot_json() -> String {
    ensure_watcher();
    // First call: wait briefly for the priming refresh.
    for _ in 0..20 {
        let cache = cache().lock().unwrap();
        if cache.snapshot.is_some() || cache.error.is_some() {
            break;
        }
        drop(cache);
        thread::sleep(Duration::from_millis(25));
    }
    let cache = cache().lock().unwrap();
    let body = if let Some(snapshot) = &cache.snapshot {
        json!({
            "ok": true,
            "connected": cache.error.is_none(),
            "version": cache.version,
            "protocol": cache.protocol,
            "events": cache.events,
            "updatedAt": cache.updated_at,
            "snapshot": snapshot,
            "error": cache.error,
        })
    } else {
        json!({
            "ok": false,
            "connected": false,
            "events": cache.events,
            "updatedAt": cache.updated_at,
            "error": cache.error.clone().unwrap_or_else(|| "herdr is not running".to_owned()),
        })
    };
    body.to_string()
}

/// Synchronous refresh, used after mutations so the UI sees the result at once.
pub fn force_refresh() {
    refresh_cache();
    let _ = fs::metadata(socket_path());
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hc_kinds_and_statuses_map_to_one_values() {
        assert_eq!(hc_kind("claude-code"), "claude");
        assert_eq!(hc_kind("codex"), "codex");
        assert_eq!(hc_status("done"), "done");
        assert_eq!(hc_status("blocked"), "blocked");
        assert_eq!(hc_status("weird"), "unknown");
        assert!(is_shell_agent("zsh"));
        assert!(!is_shell_agent("claude-code"));
        assert_eq!(sanitize_name("rpi-extension / main"), "rpi-extension---main");
        assert_eq!(take_last_lines("a\nb\nc\nd", 2), "c\nd");
    }

    #[test]
    fn derives_names_for_herdr_cli_agents() {
        let mut snapshot = json!({
            "agents": [
                {"agent": "pi-bolt", "pane_id": "w5:p4", "cwd": "/Users/you/code/pi-bunny", "foreground_cwd": "/Users/you/code/pi-bunny"},
                {"agent": "claude", "pane_id": "w5:p5", "cwd": "/Users/you/code/ons", "foreground_cwd": "/Users/you/code/ons"},
                {"agent": "claude", "pane_id": "w5:p6", "cwd": "/Users/you/code/ons", "foreground_cwd": "/Users/you/code/ons"},
                {"agent": "claude", "name": "custom-name", "cwd": "/tmp/x"}
            ]
        });
        ensure_agent_names(&mut snapshot);
        let names: Vec<&str> = snapshot["agents"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["name"].as_str().unwrap())
            .collect();
        assert_eq!(names[0], "pi-bunny-pi");
        assert_eq!(names[1], "ons-claude");
        assert_eq!(names[2], "ons-claude-w5p6");
        assert_eq!(names[3], "custom-name");
    }

    #[cfg(unix)]
    #[test]
    fn socket_liveness_checks_listener() {
        use std::os::unix::net::UnixListener;
        let path = std::env::temp_dir().join(format!("ons-socket-test-{}-{}.sock", std::process::id(), now_millis()));
        let _ = fs::remove_file(&path);
        let listener = UnixListener::bind(&path).expect("bind test socket");
        assert!(unix_socket_live(&path));
        drop(listener);
        let _ = fs::remove_file(&path);
        assert!(!unix_socket_live(&path));
    }

    #[test]
    #[ignore]
    fn live_snapshot_merges_hc_app_terminals() {
        let snap = snapshot().expect("snapshot");
        let found: Vec<Value> = snap
            .get("agents")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter(|a| {
                        a.get("pane_id")
                            .and_then(Value::as_str)
                            .map(|p| p.starts_with("hc:"))
                            .unwrap_or(false)
                    })
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        println!("HC AGENTS: {}", serde_json::to_string_pretty(&found).unwrap());
        assert!(!found.is_empty(), "expected live Herdr app (hc) terminals");
    }
}
