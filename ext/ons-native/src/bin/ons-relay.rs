//! ons-relay — single-port HTTP + WebSocket relay inspired by alma-relay.
//!
//!   connector (desktop/Linux) ──outbound WSS──▶ ons-relay ◀── HTTPS/WSS ── web / mobile browser
//!
//! Endpoints:
//!   GET /                responsive web UI (works on desktop + phone browsers)
//!   GET /healthz         health / online host summary
//!   GET /api/hosts       JSON hosts + latest agent snapshots
//!   WS  /agent           outbound connector registration + command/response relay
//!   WS  /ws?token=...    web/mobile client subscription + commands
//!
//! Usage: ons-relay --listen 127.0.0.1:8787 [--token SECRET]

use std::{
    collections::HashMap,
    env,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};

use ons_native::ws::{self, WsReader, WsWriter};

const VERSION: &str = "2.0.0";
const PROTOCOL: u64 = 2;
const WEB_UI: &str = include_str!("../../web/index.html");

struct HostEntry {
    host_id: String,
    name: String,
    conn_id: u64,
    online: bool,
    last_seen: u64,
    snapshot: Option<Value>,
    writer: Option<WsWriter>,
}

struct ClientEntry {
    writer: WsWriter,
    authenticated: bool,
    host_filter: Option<String>,
}

struct PendingReq {
    client_id: u64,
    host_id: String,
}

struct RelayState {
    token: Option<String>,
    hosts: Mutex<HashMap<String, HostEntry>>,
    clients: Mutex<HashMap<u64, ClientEntry>>,
    pending: Mutex<HashMap<String, PendingReq>>,
    next_conn: AtomicU64,
    next_req: AtomicU64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn arg_value(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn query_param(path: &str, name: &str) -> Option<String> {
    let (_, query) = path.split_once('?')?;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == name {
            return Some(v.to_owned());
        }
    }
    None
}

fn sanitize_host_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .take(64)
        .collect();
    if cleaned.is_empty() { "connector".to_owned() } else { cleaned }
}

impl RelayState {
    fn token_ok(&self, given: &str) -> bool {
        match &self.token {
            None => true,
            Some(expected) => expected == given,
        }
    }

    fn host_summaries(&self) -> Vec<Value> {
        let hosts = self.hosts.lock().unwrap();
        let mut list: Vec<Value> = hosts
            .values()
            .map(|h| {
                json!({
                    "hostId": h.host_id,
                    "name": h.name,
                    "online": h.online,
                    "lastSeen": h.last_seen,
                    "snapshot": h.snapshot,
                })
            })
            .collect();
        list.sort_by(|a, b| {
            a.get("name").and_then(Value::as_str).unwrap_or("").cmp(b.get("name").and_then(Value::as_str).unwrap_or(""))
        });
        list
    }

    fn broadcast_hosts(&self) {
        let msg = json!({ "t": "hosts", "hosts": self.host_summaries() }).to_string();
        let clients = self.clients.lock().unwrap();
        for c in clients.values() {
            if c.authenticated {
                let _ = c.writer.send_text(&msg);
            }
        }
    }

    fn broadcast_status(&self, host_id: &str, snapshot: &Value) {
        let msg = json!({
            "t": "status",
            "hostId": host_id,
            "snapshot": snapshot,
            "at": now_ms(),
        })
        .to_string();
        let clients = self.clients.lock().unwrap();
        for c in clients.values() {
            if !c.authenticated {
                continue;
            }
            if let Some(filter) = &c.host_filter {
                if filter != host_id {
                    continue;
                }
            }
            let _ = c.writer.send_text(&msg);
        }
    }
}

fn send_http(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn read_http_head(stream: &mut TcpStream) -> Result<(String, String, HashMap<String, String>), String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
    let mut buf = Vec::new();
    let mut byte = [0u8; 1];
    while buf.len() < 64 * 1024 {
        match stream.read(&mut byte) {
            Ok(0) => break,
            Ok(_) => {
                buf.push(byte[0]);
                if buf.ends_with(b"\r\n\r\n") {
                    break;
                }
            }
            Err(error) => return Err(format!("read request: {error}")),
        }
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    let Some(head) = text.split("\r\n\r\n").next() else {
        return Err("empty HTTP request".to_owned());
    };
    let mut lines = head.lines();
    let request_line = lines.next().ok_or("missing request line")?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_owned();
    let path = parts.next().unwrap_or("/").to_owned();
    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
        }
    }
    Ok((method, path, headers))
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let listen = arg_value(&args, "--listen").unwrap_or_else(|| "127.0.0.1:8787".to_owned());
    let token = arg_value(&args, "--token")
        .or_else(|| env::var("ONS_RELAY_TOKEN").ok())
        .filter(|t| !t.trim().is_empty());
    let listener = match TcpListener::bind(&listen) {
        Ok(l) => l,
        Err(error) => {
            eprintln!("ons-relay: bind {listen}: {error}");
            std::process::exit(1);
        }
    };
    let addr = listener.local_addr().map(|a| a.to_string()).unwrap_or(listen.clone());
    println!("ONS_RELAY_LISTENING {addr}");
    let _ = std::io::stdout().flush();
    eprintln!("ons-relay {VERSION}: listening on {addr} (HTTP + WebSocket; web UI at http://{addr}/)");

    let state = Arc::new(RelayState {
        token,
        hosts: Mutex::new(HashMap::new()),
        clients: Mutex::new(HashMap::new()),
        pending: Mutex::new(HashMap::new()),
        next_conn: AtomicU64::new(1),
        next_req: AtomicU64::new(1),
    });

    for incoming in listener.incoming() {
        let Ok(stream) = incoming else { continue };
        let state = state.clone();
        thread::spawn(move || handle_tcp(stream, state));
    }
}

fn handle_tcp(mut stream: TcpStream, state: Arc<RelayState>) {
    let Ok((method, path, headers)) = read_http_head(&mut stream) else { return };
    let is_upgrade = headers
        .get("upgrade")
        .map(|v| v.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);
    if is_upgrade {
        let Some(key) = headers.get("sec-websocket-key").cloned() else { return };
        let route = path.split('?').next().unwrap_or("/");
        match route {
            "/agent" | "/connector" => match ws::accept_upgrade(stream, &key) {
                Ok((reader, writer)) => handle_connector(reader, writer, state),
                Err(error) => eprintln!("ons-relay: accept connector ws: {error}"),
            },
            "/ws" => match ws::accept_upgrade(stream, &key) {
                Ok((reader, writer)) => handle_client(reader, writer, state, &path),
                Err(error) => eprintln!("ons-relay: accept client ws: {error}"),
            },
            _ => {
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            }
        }
        return;
    }
    let route = path.split('?').next().unwrap_or("/");
    match (method.as_str(), route) {
        ("GET", "/") | ("GET", "/index.html") => {
            send_http(&mut stream, "200 OK", "text/html; charset=utf-8", WEB_UI);
        }
        ("GET", "/healthz") => {
            let hosts = state.host_summaries();
            let online = hosts.iter().filter(|h| h.get("online").and_then(Value::as_bool) == Some(true)).count();
            let body = json!({
                "ok": true,
                "edition": "ons-relay",
                "version": VERSION,
                "protocol": PROTOCOL,
                "agents": online,
                "hosts": hosts,
            })
            .to_string();
            send_http(&mut stream, "200 OK", "application/json", &body);
        }
        ("GET", "/api/hosts") => {
            let body = json!({ "ok": true, "hosts": state.host_summaries() }).to_string();
            send_http(&mut stream, "200 OK", "application/json", &body);
        }
        ("OPTIONS", _) => {
            let response = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: content-type\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(response.as_bytes());
        }
        _ => send_http(&mut stream, "404 Not Found", "application/json", "{\"error\":\"Not found\"}"),
    }
}

fn handle_client(mut reader: WsReader, writer: WsWriter, state: Arc<RelayState>, path: &str) {
    let client_id = state.next_conn.fetch_add(1, Ordering::Relaxed);
    let query_token = query_param(path, "token").unwrap_or_default();
    let authenticated = state.token_ok(&query_token);
    {
        let mut clients = state.clients.lock().unwrap();
        clients.insert(
            client_id,
            ClientEntry {
                writer: writer.clone(),
                authenticated,
                host_filter: None,
            },
        );
    }
    if !authenticated {
        let _ = writer.send_text(&json!({ "t": "auth_required", "error": "access key required" }).to_string());
    } else {
        let _ = writer.send_text(&json!({ "t": "hosts", "hosts": state.host_summaries() }).to_string());
    }

    loop {
        let Ok(text) = reader.read_text() else { break };
        let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
        let t = msg.get("t").and_then(Value::as_str).unwrap_or("");
        let is_auth = {
            let clients = state.clients.lock().unwrap();
            clients.get(&client_id).map(|c| c.authenticated).unwrap_or(false)
        };
        match t {
            "auth" => {
                let token = msg.get("token").and_then(Value::as_str).unwrap_or("");
                if state.token_ok(token) {
                    if let Some(c) = state.clients.lock().unwrap().get_mut(&client_id) {
                        c.authenticated = true;
                    }
                    let _ = writer.send_text(&json!({ "t": "hosts", "hosts": state.host_summaries() }).to_string());
                } else {
                    let _ = writer.send_text(&json!({ "t": "error", "error": "invalid_access_key" }).to_string());
                    writer.close(4401, "bad token");
                    break;
                }
            }
            "subscribe" => {
                if !is_auth {
                    continue;
                }
                let host_id = msg.get("hostId").and_then(Value::as_str).unwrap_or("").to_owned();
                if let Some(c) = state.clients.lock().unwrap().get_mut(&client_id) {
                    c.host_filter = if host_id.is_empty() { None } else { Some(host_id.clone()) };
                }
                if !host_id.is_empty() {
                    let snapshot = state.hosts.lock().unwrap().get(&host_id).and_then(|h| h.snapshot.clone());
                    if let Some(snapshot) = snapshot {
                        let _ = writer.send_text(
                            &json!({ "t": "status", "hostId": host_id, "snapshot": snapshot, "at": now_ms() }).to_string(),
                        );
                    }
                }
            }
            "command" => {
                if !is_auth {
                    continue;
                }
                let host_id = msg.get("hostId").and_then(Value::as_str).unwrap_or("").to_owned();
                let request_id = msg
                    .get("requestId")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("req-{}", state.next_req.fetch_add(1, Ordering::Relaxed)));
                let target = state.hosts.lock().unwrap().get(&host_id).and_then(|h| h.writer.clone());
                let Some(connector) = target else {
                    let _ = writer.send_text(
                        &json!({ "t": "response", "requestId": request_id, "hostId": host_id, "ok": false, "error": "host_offline" }).to_string(),
                    );
                    continue;
                };
                state.pending.lock().unwrap().insert(
                    request_id.clone(),
                    PendingReq { client_id, host_id: host_id.clone() },
                );
                let mut forward = msg.clone();
                if let Some(obj) = forward.as_object_mut() {
                    obj.insert("t".to_owned(), json!("command"));
                    obj.insert("requestId".to_owned(), json!(request_id));
                    obj.insert("hostId".to_owned(), json!(host_id));
                }
                if connector.send_text(&forward.to_string()).is_err() {
                    state.pending.lock().unwrap().remove(&request_id);
                    let _ = writer.send_text(
                        &json!({ "t": "response", "requestId": request_id, "hostId": host_id, "ok": false, "error": "connector_disconnected" }).to_string(),
                    );
                }
            }
            "ping" => {
                let _ = writer.send_text(&json!({ "t": "pong", "at": now_ms() }).to_string());
            }
            "pong" => {}
            _ => {}
        }
    }

    state.clients.lock().unwrap().remove(&client_id);
}

fn handle_connector(mut reader: WsReader, writer: WsWriter, state: Arc<RelayState>) {
    let conn_id = state.next_conn.fetch_add(1, Ordering::Relaxed);
    let Ok(first) = reader.read_text() else { return };
    let Ok(register) = serde_json::from_str::<Value>(&first) else { return };
    if register.get("t").and_then(Value::as_str) != Some("register") {
        let _ = writer.send_text(&json!({ "t": "error", "error": "first frame must be register" }).to_string());
        writer.close(4001, "register required");
        return;
    }
    let token = register.get("token").and_then(Value::as_str).unwrap_or("");
    if !state.token_ok(token) {
        let _ = writer.send_text(&json!({ "t": "error", "error": "invalid_relay_token" }).to_string());
        writer.close(4401, "bad relay token");
        return;
    }
    let host_id = sanitize_host_id(register.get("hostId").and_then(Value::as_str).unwrap_or("connector"));
    let name = register
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&host_id)
        .chars()
        .take(64)
        .collect::<String>();

    let old = {
        let mut hosts = state.hosts.lock().unwrap();
        let entry = hosts.entry(host_id.clone()).or_insert_with(|| HostEntry {
            host_id: host_id.clone(),
            name: name.clone(),
            conn_id,
            online: true,
            last_seen: now_ms(),
            snapshot: None,
            writer: None,
        });
        let old = entry.writer.clone();
        entry.name = name.clone();
        entry.conn_id = conn_id;
        entry.online = true;
        entry.last_seen = now_ms();
        entry.writer = Some(writer.clone());
        old
    };
    if let Some(old_writer) = old {
        old_writer.close(4000, "replaced by new connector");
    }
    let _ = writer.send_text(
        &json!({ "t": "registered", "hostId": host_id, "proto": PROTOCOL, "version": VERSION }).to_string(),
    );
    state.broadcast_hosts();
    // Ask for an immediate snapshot so new web clients see agents right away.
    let _ = writer.send_text(
        &json!({ "t": "command", "requestId": "__snapshot__", "action": "snapshot" }).to_string(),
    );
    eprintln!("ons-relay: connector registered host={host_id} name={name}");

    loop {
        let Ok(text) = reader.read_text() else { break };
        let Ok(msg) = serde_json::from_str::<Value>(&text) else { continue };
        let t = msg.get("t").and_then(Value::as_str).unwrap_or("");
        match t {
            "status" => {
                let snapshot = msg.get("snapshot").cloned().unwrap_or(Value::Null);
                {
                    let mut hosts = state.hosts.lock().unwrap();
                    if let Some(host) = hosts.get_mut(&host_id) {
                        host.snapshot = Some(snapshot.clone());
                        host.last_seen = now_ms();
                        host.online = true;
                    }
                }
                state.broadcast_status(&host_id, &snapshot);
            }
            "response" => {
                let request_id = msg.get("requestId").and_then(Value::as_str).unwrap_or("").to_owned();
                if request_id == "__snapshot__" {
                    if let Some(snapshot) = msg.get("result").cloned() {
                        let snapshot = if snapshot.get("snapshot").is_some() {
                            snapshot.get("snapshot").cloned().unwrap_or(snapshot)
                        } else {
                            snapshot
                        };
                        {
                            let mut hosts = state.hosts.lock().unwrap();
                            if let Some(host) = hosts.get_mut(&host_id) {
                                host.snapshot = Some(snapshot.clone());
                                host.last_seen = now_ms();
                            }
                        }
                        state.broadcast_status(&host_id, &snapshot);
                    }
                    continue;
                }
                let pending = state.pending.lock().unwrap().remove(&request_id);
                let Some(req) = pending else {
                    // Unsolicited response; ignore.
                    continue;
                };
                if msg.get("ok").and_then(Value::as_bool) == Some(true) {
                    if let Some(result) = msg.get("result") {
                        let snapshot_candidate = if result.get("snapshot").is_some() {
                            result.get("snapshot")
                        } else if result.get("agents").is_some() && result.get("panes").is_some() {
                            Some(result)
                        } else {
                            None
                        };
                        if let Some(snapshot) = snapshot_candidate {
                            {
                                let mut hosts = state.hosts.lock().unwrap();
                                if let Some(host) = hosts.get_mut(&host_id) {
                                    host.snapshot = Some(snapshot.clone());
                                    host.last_seen = now_ms();
                                }
                            }
                            state.broadcast_status(&host_id, snapshot);
                        }
                    }
                }
                let client_writer = state.clients.lock().unwrap().get(&req.client_id).map(|c| c.writer.clone());
                if let Some(client_writer) = client_writer {
                    let mut out = msg.clone();
                    if let Some(obj) = out.as_object_mut() {
                        obj.insert("t".to_owned(), json!("response"));
                        obj.insert("hostId".to_owned(), json!(req.host_id));
                    }
                    let _ = client_writer.send_text(&out.to_string());
                }
            }
            "ping" => {
                let _ = writer.send_text(&json!({ "t": "pong", "at": now_ms() }).to_string());
            }
            "pong" => {}
            _ => {}
        }
    }

    let removed = {
        let mut hosts = state.hosts.lock().unwrap();
        if let Some(host) = hosts.get_mut(&host_id) {
            if host.conn_id == conn_id {
                host.online = false;
                host.writer = None;
                host.last_seen = now_ms();
                true
            } else {
                false
            }
        } else {
            false
        }
    };
    if removed {
        eprintln!("ons-relay: connector disconnected host={host_id}");
        let pending: Vec<String> = state
            .pending
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, req)| req.host_id == host_id)
            .map(|(id, _)| id.clone())
            .collect();
        for req_id in pending {
            if let Some(req) = state.pending.lock().unwrap().remove(&req_id) {
                let client_writer = state.clients.lock().unwrap().get(&req.client_id).map(|c| c.writer.clone());
                if let Some(cw) = client_writer {
                    let _ = cw.send_text(
                        &json!({ "t": "response", "requestId": req_id, "hostId": host_id, "ok": false, "error": "host_offline" }).to_string(),
                    );
                }
            }
        }
        state.broadcast_hosts();
    }
}
