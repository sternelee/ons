//! End-to-end M4 test: signed + encrypted remote command travels controller →
//! outbound connector (via self-hosted relay) → mock herdr socket → encrypted
//! response, and a replayed command is rejected.

use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Write},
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

fn send(stream: &mut TcpStream, value: &Value) {
    let mut text = value.to_string();
    text.push('\n');
    stream.write_all(text.as_bytes()).unwrap();
    stream.flush().unwrap();
}

fn read_json(reader: &mut BufReader<TcpStream>) -> Value {
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    serde_json::from_str(line.trim()).unwrap_or(Value::Null)
}

#[test]
fn connector_roundtrip_through_relay_and_rejects_replay() {
    let root: PathBuf = std::env::temp_dir().join(format!("ons-m4-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    let config_dir = root.join("config");
    fs::create_dir_all(&config_dir).unwrap();

    // Controller (phone/browser) identity + host content key.
    let phone = DeviceKeys::generate();
    let host = DeviceKeys::generate();
    let content_key: [u8; 32] = random_bytes(32).try_into().unwrap();
    let key_id = "key-v1-m4test";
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

    // Mock herdr Unix socket.
    let socket_path = root.join("herdr.sock");
    let listener = UnixListener::bind(&socket_path).unwrap();
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let Ok(mut writer) = stream.try_clone() else { continue };
            let reader = BufReader::new(stream);
            let mut line = String::new();
            let mut reader = reader;
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                continue;
            }
            let request: Value = serde_json::from_str(line.trim()).unwrap_or(Value::Null);
            let id = request.get("id").cloned().unwrap_or(json!("x"));
            let method = request.get("method").and_then(Value::as_str).unwrap_or("");
            let response = json!({
                "id": id,
                "result": {
                    "type": "session_snapshot",
                    "snapshot": { "agents": [], "method": method, "mocked": true }
                }
            });
            let mut out = response.to_string();
            out.push('\n');
            let _ = writer.write_all(out.as_bytes());
            let _ = writer.flush();
        }
    });

    // Start relay on an ephemeral port and read the announced address.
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

    // Start outbound connector.
    let mut connector = Command::new(env!("CARGO_BIN_EXE_ons-connector"))
        .args([
            "--relay",
            &relay_addr,
            "--config-dir",
            config_dir.to_str().unwrap(),
            "--host-id",
            "m4-vps",
            "--socket",
            socket_path.to_str().unwrap(),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn ons-connector");

    // Build one signed + encrypted command.
    let action = json!({"action": "snapshot"});
    let encrypted_action = encrypt_string(&content_key, key_id, &action.to_string()).unwrap();
    let payload = encrypted_action.to_string();
    let command_id = "cmd-m4-test-1";
    let envelope = sign_command(&phone, command_id, now_ms(), &payload);

    // Controller connects to relay and retries until the connector registers.
    let mut controller = TcpStream::connect(&relay_addr).expect("connect relay");
    controller.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut controller_reader = BufReader::new(controller.try_clone().unwrap());

    let deadline = Instant::now() + Duration::from_secs(8);
    let response = loop {
        send(
            &mut controller,
            &json!({
                "type": "route",
                "hostId": "m4-vps",
                "requestId": "req-1",
                "envelope": envelope,
            }),
        );
        let candidate = read_json(&mut controller_reader);
        if candidate.get("error").and_then(Value::as_str) != Some("connector_offline") {
            break candidate;
        }
        assert!(Instant::now() < deadline, "connector did not register in time");
        thread::sleep(Duration::from_millis(150));
    };

    assert_eq!(response["ok"], true, "response: {response}");
    let encrypted_response = &response["payload"];
    let plain = decrypt_string(&content_key, encrypted_response).expect("decrypt response");
    let parsed: Value = serde_json::from_str(&plain).unwrap();
    assert_eq!(parsed["ok"], true, "plain response: {parsed}");
    assert_eq!(parsed["snapshot"]["method"], "session.snapshot");
    assert_eq!(parsed["snapshot"]["mocked"], true);

    // Replay the exact same command: connector must reject it.
    send(
        &mut controller,
        &json!({
            "type": "route",
            "hostId": "m4-vps",
            "requestId": "req-2",
            "envelope": envelope,
        }),
    );
    let replay_response = read_json(&mut controller_reader);
    assert_eq!(replay_response["ok"], false);
    assert!(
        replay_response["error"].as_str().unwrap_or("").contains("replayed_command"),
        "replay response: {replay_response}"
    );

    let _ = connector.kill();
    let _ = relay.kill();
    let _ = connector.wait();
    let _ = relay.wait();
    let _ = fs::remove_dir_all(&root);

    let mut seen = HashSet::new();
    seen.insert(command_id.to_owned());
    assert!(seen.contains(command_id));
}
