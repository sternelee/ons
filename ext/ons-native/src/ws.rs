//! Minimal blocking WebSocket client/server used by ons-relay and the
//! outbound connector. Text frames carry JSON; ping/pong/close handled.
//! Supports `ws://` directly and `wss://` through the system `openssl s_client`.

use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use sha1::{Digest, Sha1};

use crate::security::random_bytes;

const MAX_FRAME: usize = 32 * 1024 * 1024;

struct ChildGuard(Child);
impl Drop for ChildGuard {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[derive(Clone)]
pub struct WsWriter {
    inner: Arc<Mutex<Box<dyn Write + Send>>>,
    client: bool,
    closed: Arc<AtomicBool>,
    _child: Option<Arc<ChildGuard>>,
}

impl WsWriter {
    pub fn send_text(&self, text: &str) -> Result<(), String> {
        self.send_frame(0x1, text.as_bytes())
    }

    pub fn send_pong(&self, payload: &[u8]) -> Result<(), String> {
        self.send_frame(0xA, payload)
    }

    pub fn send_ping(&self, payload: &[u8]) -> Result<(), String> {
        self.send_frame(0x9, payload)
    }

    pub fn close(&self, code: u16, reason: &str) {
        let _ = self.send_frame(0x8, &make_close_payload(code, reason));
        self.closed.store(true, Ordering::SeqCst);
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    fn send_frame(&self, opcode: u8, payload: &[u8]) -> Result<(), String> {
        if self.closed.load(Ordering::SeqCst) {
            return Err("websocket closed".to_owned());
        }
        let mut frame = Vec::with_capacity(14 + payload.len());
        frame.push(0x80 | opcode);
        let len = payload.len();
        let mask_bit = if self.client { 0x80u8 } else { 0u8 };
        if len < 126 {
            frame.push(mask_bit | len as u8);
        } else if len <= 0xFFFF {
            frame.push(mask_bit | 126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(mask_bit | 127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        if self.client {
            let mask = random_bytes(4);
            let m = [mask[0], mask[1], mask[2], mask[3]];
            frame.extend_from_slice(&m);
            for (i, b) in payload.iter().enumerate() {
                frame.push(b ^ m[i % 4]);
            }
        } else {
            frame.extend_from_slice(payload);
        }
        let mut guard = self.inner.lock().map_err(|_| "writer lock poisoned".to_owned())?;
        guard.write_all(&frame).map_err(|e| format!("websocket write: {e}"))?;
        guard.flush().map_err(|e| format!("websocket flush: {e}"))?;
        Ok(())
    }
}

fn make_close_payload(code: u16, reason: &str) -> Vec<u8> {
    let mut payload = Vec::with_capacity(2 + reason.len());
    payload.extend_from_slice(&code.to_be_bytes());
    payload.extend_from_slice(reason.as_bytes());
    payload
}

pub struct WsReader {
    reader: BufReader<Box<dyn Read + Send>>,
    writer: WsWriter,
}

impl WsReader {
    pub fn writer(&self) -> WsWriter {
        self.writer.clone()
    }

    /// Blocks for the next text message; answers pings automatically.
    pub fn read_text(&mut self) -> Result<String, String> {
        let mut assembled = Vec::new();
        let mut in_text = false;
        loop {
            let mut head = [0u8; 2];
            self.reader.read_exact(&mut head).map_err(|e| format!("websocket closed: {e}"))?;
            let fin = head[0] & 0x80 != 0;
            let opcode = head[0] & 0x0F;
            let masked = head[1] & 0x80 != 0;
            let mut len = (head[1] & 0x7F) as usize;
            if len == 126 {
                let mut b = [0u8; 2];
                self.reader.read_exact(&mut b).map_err(|e| e.to_string())?;
                len = u16::from_be_bytes(b) as usize;
            } else if len == 127 {
                let mut b = [0u8; 8];
                self.reader.read_exact(&mut b).map_err(|e| e.to_string())?;
                let v = u64::from_be_bytes(b);
                if v > MAX_FRAME as u64 {
                    return Err("websocket frame too large".to_owned());
                }
                len = v as usize;
            }
            if len > MAX_FRAME {
                return Err("websocket frame too large".to_owned());
            }
            let mask = if masked {
                let mut m = [0u8; 4];
                self.reader.read_exact(&mut m).map_err(|e| e.to_string())?;
                Some(m)
            } else {
                None
            };
            let mut payload = vec![0u8; len];
            if len > 0 {
                self.reader.read_exact(&mut payload).map_err(|e| e.to_string())?;
            }
            if let Some(m) = mask {
                for (i, byte) in payload.iter_mut().enumerate() {
                    *byte ^= m[i % 4];
                }
            }
            match opcode {
                0x9 => {
                    let _ = self.writer.send_pong(&payload);
                }
                0xA => {}
                0x8 => {
                    self.writer.closed.store(true, Ordering::SeqCst);
                    return Err("websocket closed by peer".to_owned());
                }
                0x1 => {
                    assembled = payload;
                    in_text = true;
                    if fin {
                        return String::from_utf8(assembled).map_err(|e| format!("invalid UTF-8 frame: {e}"));
                    }
                }
                0x0 => {
                    if !in_text {
                        continue;
                    }
                    assembled.extend_from_slice(&payload);
                    if fin {
                        return String::from_utf8(assembled).map_err(|e| format!("invalid UTF-8 frame: {e}"));
                    }
                }
                0x2 => {
                    in_text = false;
                }
                _ => {}
            }
        }
    }
}

fn header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

fn parse_header_value(head: &str, name: &str) -> Option<String> {
    for line in head.lines().skip(1) {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case(name) {
                return Some(v.trim().to_owned());
            }
        }
    }
    None
}

pub fn accept_key(key: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(key.as_bytes());
    hasher.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    STANDARD.encode(hasher.finalize())
}

/// Completes the server handshake for an already-parsed HTTP upgrade request.
/// Returns a reader/writer pair split over the same TCP socket.
pub fn accept_upgrade(stream: std::net::TcpStream, key: &str) -> Result<(WsReader, WsWriter), String> {
    let accept = accept_key(key);
    let response = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    );
    let mut write_stream = stream.try_clone().map_err(|e| e.to_string())?;
    write_stream.write_all(response.as_bytes()).map_err(|e| e.to_string())?;
    write_stream.flush().ok();
    let _ = stream.set_read_timeout(None);
    let _ = stream.set_write_timeout(None);
    let _ = stream.set_nodelay(true);
    let reader_stream: Box<dyn Read + Send> = Box::new(stream);
    let writer_stream: Box<dyn Write + Send> = Box::new(write_stream);
    let closed = Arc::new(AtomicBool::new(false));
    let writer = WsWriter {
        inner: Arc::new(Mutex::new(writer_stream)),
        client: false,
        closed: closed.clone(),
        _child: None,
    };
    let reader = WsReader {
        reader: BufReader::new(reader_stream),
        writer: writer.clone(),
    };
    Ok((reader, writer))
}

struct ParsedUrl {
    tls: bool,
    host: String,
    port: u16,
    path: String,
}

fn parse_ws_url(raw: &str) -> Result<ParsedUrl, String> {
    let raw = raw.trim();
    let (scheme, rest) = raw
        .split_once("://")
        .ok_or_else(|| format!("relay URL must include a scheme (ws:// or wss://): {raw}"))?;
    let tls = match scheme.to_ascii_lowercase().as_str() {
        "ws" | "http" => false,
        "wss" | "https" => true,
        _ => return Err(format!("unsupported relay scheme: {scheme}")),
    };
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], rest[i..].to_owned()),
        None => (rest, "/".to_owned()),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) => {
            (h.to_owned(), p.parse::<u16>().map_err(|e| e.to_string())?)
        }
        _ => (authority.to_owned(), if tls { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err("relay URL has no host".to_owned());
    }
    Ok(ParsedUrl { tls, host, port, path })
}

/// Connects to `ws://` or `wss://host[:port]/path`. For `wss://` it uses the
/// system `openssl s_client` as a TLS tunnel so no TLS stack is bundled.
pub fn connect(raw_url: &str) -> Result<(WsReader, WsWriter), String> {
    let parsed = parse_ws_url(raw_url)?;
    let (reader_stream, writer_stream, child_guard): (
        Box<dyn Read + Send>,
        Box<dyn Write + Send>,
        Option<Arc<ChildGuard>>,
    ) = if parsed.tls {
        let mut child = Command::new("openssl")
            .args([
                "s_client",
                "-quiet",
                "-connect",
                &format!("{}:{}", parsed.host, parsed.port),
                "-servername",
                &parsed.host,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("start openssl s_client: {e}"))?;
        let stdin = child.stdin.take().ok_or("openssl stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("openssl stdout unavailable")?;
        (
            Box::new(stdout),
            Box::new(stdin),
            Some(Arc::new(ChildGuard(child))),
        )
    } else {
        let stream = std::net::TcpStream::connect((parsed.host.as_str(), parsed.port))
            .map_err(|e| format!("connect {}:{}: {e}", parsed.host, parsed.port))?;
        let _ = stream.set_nodelay(true);
        let read_stream = stream.try_clone().map_err(|e| e.to_string())?;
        (Box::new(read_stream), Box::new(stream), None)
    };

    let key = STANDARD.encode(&random_bytes(16));
    let host_header = if (parsed.tls && parsed.port == 443) || (!parsed.tls && parsed.port == 80) {
        parsed.host.clone()
    } else {
        format!("{}:{}", parsed.host, parsed.port)
    };
    let request = format!(
        "GET {} HTTP/1.1\r\nHost: {}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {}\r\nSec-WebSocket-Version: 13\r\n\r\n",
        parsed.path, host_header, key
    );
    let closed = Arc::new(AtomicBool::new(false));
    let writer = WsWriter {
        inner: Arc::new(Mutex::new(writer_stream)),
        client: true,
        closed: closed.clone(),
        _child: child_guard,
    };
    {
        let mut guard = writer.inner.lock().map_err(|_| "writer lock poisoned".to_owned())?;
        guard.write_all(request.as_bytes()).map_err(|e| format!("websocket handshake write: {e}"))?;
        guard.flush().ok();
    }
    let mut reader = BufReader::new(reader_stream);
    let mut response = Vec::new();
    loop {
        let mut line = Vec::new();
        let n = reader.read_until(b'\n', &mut line).map_err(|e| format!("websocket handshake read: {e}"))?;
        if n == 0 {
            return Err("relay closed during websocket handshake".to_owned());
        }
        response.extend_from_slice(&line);
        if response.len() > 64 * 1024 {
            return Err("websocket handshake response too large".to_owned());
        }
        if header_end(&response).is_some() {
            break;
        }
    }
    let head = String::from_utf8_lossy(&response).to_string();
    let status_line = head.lines().next().unwrap_or("");
    if !status_line.contains(" 101 ") {
        return Err(format!("websocket upgrade rejected: {}", status_line.trim()));
    }
    if let Some(accept) = parse_header_value(&head, "sec-websocket-accept") {
        if accept != accept_key(&key) {
            return Err("websocket accept key mismatch".to_owned());
        }
    }
    let writer_out = writer.clone();
    let ws_reader = WsReader { reader, writer };
    Ok((ws_reader, writer_out))
}
