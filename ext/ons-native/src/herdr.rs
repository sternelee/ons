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

pub fn snapshot() -> Result<Value, String> {
    let result = rpc("session.snapshot", json!({}))?;
    Ok(result.get("snapshot").cloned().unwrap_or(result))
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
                subs.push(json!({ "type": "pane.agent_status_changed", "pane_id": id }));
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
