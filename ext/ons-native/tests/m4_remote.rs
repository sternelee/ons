//! End-to-end relay/connector test over HTTP + WebSocket:
//! - serves the responsive web UI and /healthz
//! - outbound connector registers, pushes snapshots and executes plain web
//!   commands (snapshot / read / prompt) for browsers and phones
//! - signed + AES-256-GCM device envelopes still work and reject replay

use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    os::unix::net::UnixListener,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use ons_native::security::{
    DeviceKeys, b64, decrypt_string, encrypt_string, now_ms, random_bytes, sign_command,
    wrap_content_key,
};
use ons_native::ws;

fn send(ws_writer: &ws::WsWriter, value: &Value) {
    ws_writer.send_text(&value.to_string()).unwrap();
}

fn read_until<F>(reader: &mut ws::WsReader, mut pred: F) -> Value
where
    F: FnMut(&Value) -> bool,
{
    loop {
        let text = reader.read_text().expect("relay ws closed");
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if pred(&v) {
                return v;
            }
        }
    }
}

fn http_get(addr: &str, path: &str) -> String {
    let mut stream = TcpStream::connect(addr).unwrap();
    stream
        .write_all(format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n").as_bytes())
        .unwrap();
    let mut out = String::new();
    stream.read_to_string(&mut out).unwrap();
    out
}

#[test]
fn relay_web_ui_and_connector_roundtrip() {
    let root: PathBuf = std::env::temp_dir().join(format!("ons-relay-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let config_dir = root.join("config");
    fs::create_dir_all(&config_dir).unwrap();
    let media_path = root.join("pixel.png");
    fs::write(
        &media_path,
        [
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R',
            0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0,
        ],
    )
    .unwrap();

    // Device identity for the signed E2EE command path.
    let phone = DeviceKeys::generate();
    let host = DeviceKeys::generate();
    let content_key: [u8; 32] = random_bytes(32).try_into().unwrap();
    let key_id = "key-v1-relaytest";
    let wrapped = wrap_content_key(&phone.device_id, &phone.wrap_public_b64(), key_id, &content_key).unwrap();
    let remote = json!({
        "version": 1,
        "createdAt": now_ms(),
        "keyId": key_id,
        "keyVersion": 1,
        "contentKey": b64(&content_key),
        "approvedDevices": [{
            "deviceId": phone.device_id,
            "name": "Test Phone",
            "signPublicKey": phone.sign_public_b64(),
            "wrapPublicKey": phone.wrap_public_b64(),
            "approvedAt": now_ms(),
            "code": "0000-0000-0000-0000",
            "wrappedKey": wrapped,
            "keyId": key_id,
            "keyVersion": 1,
        }],
    });
    fs::write(config_dir.join("remote.json"), serde_json::to_string_pretty(&remote).unwrap()).unwrap();
    fs::write(config_dir.join("device.json"), serde_json::to_string_pretty(&host.secret_json()).unwrap()).unwrap();

    // Mock herdr socket with one agent and pane output.
    let socket_path = root.join("herdr.sock");
    let listener = UnixListener::bind(&socket_path).unwrap();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let Ok(mut writer) = stream.try_clone() else { continue };
            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                continue;
            }
            let request: Value = serde_json::from_str(line.trim()).unwrap_or(Value::Null);
            let id = request.get("id").cloned().unwrap_or(json!("x"));
            let method = request.get("method").and_then(Value::as_str).unwrap_or("");
            let response = if method == "session.snapshot" {
                json!({
                    "id": id,
                    "result": {
                        "type": "session_snapshot",
                        "snapshot": {
                            "version": "mock",
                            "agents": [{
                                "name": "mock-claude",
                                "agent": "claude",
                                "agent_status": "blocked",
                                "pane_id": "w1:p1",
                                "cwd": "/tmp/mock",
                                "foreground_cwd": "/tmp/mock",
                                "agent_session": { "agent": "claude", "kind": "id", "source": "herdr:claude", "value": "" }
                            }],
                            "panes": [{ "pane_id": "w1:p1", "agent": "claude", "agent_status": "blocked" }],
                            "mocked": true
                        }
                    }
                })
            } else if method == "pane.read" {
                json!({
                    "id": id,
                    "result": { "type": "pane_read", "read": { "text": "Allow npm install stripe?\\n1. Yes\\n2. Always\\n3. No", "revision": 1 } }
                })
            } else {
                json!({ "id": id, "result": { "ok": true, "method": method, "mocked": true } })
            };
            let mut out = response.to_string();
            out.push('\n');
            let _ = writer.write_all(out.as_bytes());
            let _ = writer.flush();
        }
    });

    let mut relay = Command::new(env!("CARGO_BIN_EXE_ons-relay"))
        .args(["--listen", "127.0.0.1:0"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn ons-relay");
    let relay_stdout = relay.stdout.take().unwrap();
    let mut relay_reader = BufReader::new(relay_stdout);
    let mut announce = String::new();
    relay_reader.read_line(&mut announce).unwrap();
    let relay_addr = announce
        .trim()
        .strip_prefix("ONS_RELAY_LISTENING ")
        .expect("relay should announce its address")
        .to_owned();

    // HTTP surface: web UI + healthz.
    let index = http_get(&relay_addr, "/");
    assert!(index.contains("One Relay"), "web UI should be served: {index}");
    assert!(index.contains("Composer") || index.contains("Message the agent"));
    let health = http_get(&relay_addr, "/healthz");
    assert!(health.contains("\"edition\":\"ons-relay\""), "health: {health}");

    // Outbound connector.
    let mut connector = Command::new(env!("CARGO_BIN_EXE_ons-connector"))
        .args([
            "--relay",
            &format!("ws://{relay_addr}"),
            "--config-dir",
            config_dir.to_str().unwrap(),
            "--host-id",
            "m4-vps",
            "--name",
            "Test VPS",
            "--socket",
            socket_path.to_str().unwrap(),
        ])
        .env("NSH_ONE_DISABLE_HC", "1")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn ons-connector");

    // Browser / phone WebSocket client.
    let (mut client_reader, client_writer) = ws::connect(&format!("ws://{relay_addr}/ws")).expect("ws connect");
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let msg = read_until(&mut client_reader, |v| v.get("t").and_then(Value::as_str) == Some("hosts"));
        let online = msg
            .get("hosts")
            .and_then(Value::as_array)
            .map(|hosts| {
                hosts
                    .iter()
                    .any(|h| h.get("hostId").and_then(Value::as_str) == Some("m4-vps") && h.get("online") == Some(&json!(true)))
            })
            .unwrap_or(false);
        if online {
            break;
        }
        assert!(Instant::now() < deadline, "connector did not register in time");
        thread::sleep(Duration::from_millis(150));
    }

    // Plain web command: echo.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-echo", "action": "echo", "payload": "hello-web" }),
    );
    let echo = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-echo")
    });
    assert_eq!(echo["ok"], true, "echo: {echo}");
    assert_eq!(echo["result"]["echo"], "hello-web");

    // Plain web command: snapshot.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-snap", "action": "snapshot" }),
    );
    let snap = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-snap")
    });
    assert_eq!(snap["ok"], true, "snap: {snap}");
    assert_eq!(snap["result"]["mocked"], true);
    assert_eq!(snap["result"]["agents"][0]["name"], "mock-claude");

    // Plain web command: read terminal text.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-read", "action": "read", "agent": "mock-claude", "lines": 20 }),
    );
    let read = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-read")
    });
    assert_eq!(read["ok"], true, "read: {read}");
    assert!(read["result"]["text"].as_str().unwrap_or("").contains("Allow npm install stripe?"));

    // Plain web command: reply through herdr agent.prompt.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-prompt", "action": "prompt", "agent": "mock-claude", "text": "go ahead" }),
    );
    let prompt = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-prompt")
    });
    assert_eq!(prompt["ok"], true, "prompt: {prompt}");
    assert_eq!(prompt["result"]["result"]["method"], "agent.prompt");

    // Plain web command: slash command catalog for the remote agent.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-commands", "action": "commands", "agent": "mock-claude" }),
    );
    let commands = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-commands")
    });
    assert_eq!(commands["ok"], true, "commands: {commands}");
    let cmd_list = commands["result"]["commands"].as_array().expect("command list");
    let model_cmd = cmd_list.iter().find(|c| c.get("name").and_then(Value::as_str) == Some("model")).expect("model command");
    assert_eq!(model_cmd["args"], "[model]");

    // Plain web command: remote image as a data URI (for media cards).
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "web-media", "action": "media", "path": media_path.display().to_string() }),
    );
    let media = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("web-media")
    });
    assert_eq!(media["ok"], true, "media: {media}");
    assert!(media["result"]["dataUri"].as_str().unwrap_or("").starts_with("data:image/png;base64,"));
    assert_eq!(media["result"]["w"], 1);
    assert_eq!(media["result"]["h"], 1);

    // Signed + encrypted device command via the relay.
    let action = json!({"action": "snapshot"});
    let encrypted_action = encrypt_string(&content_key, key_id, &action.to_string()).unwrap();
    let payload = encrypted_action.to_string();
    let command_id = "cmd-m4-test-1";
    let envelope = sign_command(&phone, command_id, now_ms(), &payload);
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "req-1", "envelope": envelope }),
    );
    let response = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("req-1")
    });
    assert_eq!(response["ok"], true, "response: {response}");
    let plain = decrypt_string(&content_key, &response["payload"]).expect("decrypt response");
    let parsed: Value = serde_json::from_str(&plain).unwrap();
    assert_eq!(parsed["ok"], true);
    assert_eq!(parsed["result"]["mocked"], true);

    // Replay the exact signed command: rejected.
    send(
        &client_writer,
        &json!({ "t": "command", "hostId": "m4-vps", "requestId": "req-2", "envelope": envelope }),
    );
    let replay = read_until(&mut client_reader, |v| {
        v.get("t").and_then(Value::as_str) == Some("response")
            && v.get("requestId").and_then(Value::as_str) == Some("req-2")
    });
    assert_eq!(replay["ok"], false);
    assert!(replay["error"].as_str().unwrap_or("").contains("replayed_command"), "replay: {replay}");

    let _ = client_writer;
    let _ = connector.kill();
    let _ = relay.kill();
    let _ = connector.wait();
    let _ = relay.wait();
    let _ = fs::remove_dir_all(&root);

    let mut seen = HashSet::new();
    seen.insert(command_id.to_owned());
    assert!(seen.contains(command_id));
}
