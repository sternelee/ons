//! Self-hosted One Relay: routes E2EE command envelopes between controllers
//! (phone/browser) and outbound connectors. Plain TCP newline-delimited JSON;
//! terminate TLS at a reverse proxy (or keep it on localhost / Tailscale).
//!
//! Usage: ons-relay --listen 127.0.0.1:8787 [--token SECRET]

use std::{
    collections::HashMap,
    env,
    io::{BufRead, BufReader, Write},
    net::{TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::Duration,
};

use serde_json::{Value, json};

struct Relay {
    token: Option<String>,
    connectors: Mutex<HashMap<String, Arc<Mutex<TcpStream>>>>,
    pending: Mutex<HashMap<String, Arc<Mutex<TcpStream>>>>,
    next_id: AtomicU64,
}

fn send_line(writer: &Arc<Mutex<TcpStream>>, value: &Value) -> bool {
    let Ok(mut stream) = writer.lock() else { return false };
    let mut text = value.to_string();
    text.push('\n');
    stream.write_all(text.as_bytes()).is_ok() && stream.flush().is_ok()
}

fn arg_value(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let listen = arg_value(&args, "--listen").unwrap_or_else(|| "127.0.0.1:8787".to_owned());
    let token = arg_value(&args, "--token").or_else(|| env::var("ONS_RELAY_TOKEN").ok()).filter(|t| !t.trim().is_empty());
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
    eprintln!("ons-relay: listening on {addr} (outbound connectors only)");

    let relay = Arc::new(Relay {
        token,
        connectors: Mutex::new(HashMap::new()),
        pending: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(1),
    });

    for incoming in listener.incoming() {
        let Ok(stream) = incoming else { continue };
        let _ = stream.set_nodelay(true);
        let relay = relay.clone();
        thread::spawn(move || handle_connection(stream, relay));
    }
}

fn handle_connection(stream: TcpStream, relay: Arc<Relay>) {
    let Ok(read_stream) = stream.try_clone() else { return };
    let writer = Arc::new(Mutex::new(stream));
    let reader = BufReader::new(read_stream);
    let mut host_id: Option<String> = None;

    for line in reader.lines() {
        let Ok(line) = line else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            send_line(&writer, &json!({ "type": "error", "error": "invalid JSON" }));
            continue;
        };
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "register" => {
                let given = message.get("token").and_then(Value::as_str).unwrap_or("");
                if let Some(expected) = relay.token.as_deref() {
                    if given != expected {
                        send_line(&writer, &json!({ "type": "error", "error": "invalid relay token" }));
                        continue;
                    }
                }
                let id = message
                    .get("hostId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("connector")
                    .to_owned();
                host_id = Some(id.clone());
                relay.connectors.lock().unwrap().insert(id.clone(), writer.clone());
                send_line(&writer, &json!({ "type": "registered", "hostId": id }));
                eprintln!("ons-relay: connector registered as {id}");
            }
            "route" => {
                let host = message.get("hostId").and_then(Value::as_str).unwrap_or("");
                let Some(envelope) = message.get("envelope") else {
                    send_line(&writer, &json!({ "type": "response", "ok": false, "error": "route missing envelope" }));
                    continue;
                };
                let request_id = message
                    .get("requestId")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("req-{}", relay.next_id.fetch_add(1, Ordering::Relaxed)));
                let target = relay.connectors.lock().unwrap().get(host).cloned();
                let Some(connector) = target else {
                    send_line(&writer, &json!({
                        "type": "response",
                        "requestId": request_id,
                        "ok": false,
                        "error": "connector_offline",
                    }));
                    continue;
                };
                relay.pending.lock().unwrap().insert(request_id.clone(), writer.clone());
                let forwarded = json!({
                    "type": "command",
                    "requestId": request_id,
                    "envelope": envelope,
                });
                if !send_line(&connector, &forwarded) {
                    relay.pending.lock().unwrap().remove(&request_id);
                    send_line(&writer, &json!({
                        "type": "response",
                        "requestId": request_id,
                        "ok": false,
                        "error": "connector_disconnected",
                    }));
                }
            }
            "response" => {
                let request_id = message.get("requestId").and_then(Value::as_str).unwrap_or("");
                let controller = relay.pending.lock().unwrap().remove(request_id);
                if let Some(controller) = controller {
                    send_line(&controller, &message);
                }
            }
            "ping" => {
                send_line(&writer, &json!({ "type": "pong" }));
            }
            "pong" => {}
            _ => {
                send_line(&writer, &json!({ "type": "error", "error": format!("unknown message type: {kind}") }));
            }
        }
    }

    if let Some(id) = host_id {
        let mut map = relay.connectors.lock().unwrap();
        if let Some(existing) = map.get(&id) {
            if Arc::ptr_eq(existing, &writer) {
                map.remove(&id);
                eprintln!("ons-relay: connector {id} disconnected");
            }
        }
    }
    let _ = Duration::from_millis(0);
}
