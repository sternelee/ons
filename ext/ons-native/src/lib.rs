//! One's native side: a Rust control plane over herdr's Unix socket, local
//! agent session files, redacted Recaps and durable state.

pub mod herdr;
pub mod llm;
mod platform;
mod recap;
mod redact;
pub mod remote;
pub mod session;
mod store;
pub mod ws;
pub mod security;

use nsh_core::prelude::*;
use serde_json::{Value, json};

/// What the nshm exports to TSX, imported from `ons-native`.
#[native_module("ons-native")]
fn native(registry: &mut Registry) {
    registry.module::<One>();
}

fn error_json(message: impl Into<String>) -> String {
    json!({ "ok": false, "error": message.into() }).to_string()
}

/// The native control plane: herdr, local sessions, Recaps and state.
#[module]
pub struct One;

#[module]
impl One {
    /// Cached herdr snapshot kept fresh by the background `events.subscribe`
    /// watcher. Returns `{ ok, connected, version, protocol, events, snapshot? }`.
    pub fn snapshot() -> String {
        herdr::cached_snapshot_json()
    }

    /// Pulls a fresh `session.snapshot` right now (after sending a reply).
    pub fn refresh() -> String {
        herdr::force_refresh();
        herdr::cached_snapshot_json()
    }

    /// Reads an agent's terminal tail (`agent.read`, `recent_unwrapped`).
    pub fn read_agent(target: String, lines: u32) -> String {
        if let Some(addr) = herdr::hc_address_for_target(&target) {
            return match herdr::hc_read(&addr, lines) {
                Ok(text) => json!({ "ok": true, "text": text }).to_string(),
                Err(error) => error_json(error),
            };
        }
        let params = json!({
            "target": target,
            "source": "recent_unwrapped",
            "lines": lines.max(1),
        });
        match herdr::rpc("agent.read", params) {
            Ok(value) => {
                let text = value
                    .pointer("/read/text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                json!({ "ok": true, "text": text, "revision": value.pointer("/read/revision") }).to_string()
            }
            Err(error) => error_json(error),
        }
    }

    /// Reads a raw pane screen (`pane.read`, `recent_unwrapped`).
    pub fn read_pane(pane_id: String, lines: u32) -> String {
        if let Some(addr) = pane_id.strip_prefix("hc:") {
            return match herdr::hc_read(addr, lines) {
                Ok(text) => json!({ "ok": true, "text": text, "ansi": text, "revision": 0, "truncated": false }).to_string(),
                Err(error) => error_json(error),
            };
        }
        let params = json!({
            "pane_id": pane_id,
            "source": "recent_unwrapped",
            "lines": lines.max(1),
            "format": "ansi",
        });
        match herdr::rpc("pane.read", params) {
            Ok(value) => {
                let raw = value
                    .pointer("/read/text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .replace("\r\n", "\n");
                let ansi = raw.replace('\r', "");
                let stripped = session::strip_ansi(&ansi);
                let text = stripped
                    .lines()
                    .map(|line| line.trim_end())
                    .collect::<Vec<_>>()
                    .join("\n");
                json!({
                    "ok": true,
                    "text": text,
                    "ansi": ansi,
                    "revision": value.pointer("/read/revision"),
                    "truncated": value.pointer("/read/truncated"),
                })
                .to_string()
            }
            Err(error) => error_json(error),
        }
    }

    /// Submits a prompt through herdr (`agent.prompt`); a blocked agent is
    /// rejected by herdr with `agent_blocked` before any input is written.
    pub fn send_prompt(target: String, text: String) -> String {
        if let Some(addr) = herdr::hc_address_for_target(&target) {
            return match herdr::hc_send(&addr, &text) {
                Ok(value) => {
                    herdr::force_refresh();
                    json!({ "ok": true, "result": value }).to_string()
                }
                Err(error) => error_json(error),
            };
        }
        let params = json!({ "target": target, "text": text });
        match herdr::rpc("agent.prompt", params) {
            Ok(value) => {
                herdr::force_refresh();
                json!({ "ok": true, "result": value }).to_string()
            }
            Err(error) => error_json(error),
        }
    }

    /// Sends logical keys (`1`, `2`, `3`, `enter`, `esc`, …) to an agent.
    /// `keys_json` is a JSON array of strings.
    pub fn send_keys(target: String, keys_json: String) -> String {
        let keys: Vec<String> = match serde_json::from_str(&keys_json) {
            Ok(keys) => keys,
            Err(error) => return error_json(format!("keys_json must be a JSON array: {error}")),
        };
        if keys.is_empty() {
            return error_json("no keys to send");
        }
        if let Some(addr) = herdr::hc_address_for_target(&target) {
            return match herdr::hc_keys(&addr, &keys) {
                Ok(value) => {
                    herdr::force_refresh();
                    json!({ "ok": true, "result": value }).to_string()
                }
                Err(error) => error_json(error),
            };
        }
        let params = json!({ "target": target, "keys": keys });
        match herdr::rpc("agent.send_keys", params) {
            Ok(value) => {
                herdr::force_refresh();
                json!({ "ok": true, "result": value }).to_string()
            }
            Err(error) => error_json(error),
        }
    }

    /// Explains how herdr classified an agent's state.
    pub fn explain(target: String) -> String {
        if let Some(addr) = herdr::hc_address_for_target(&target) {
            return json!({
                "ok": true,
                "explain": { "agent": "herdr-app", "source": "hc", "terminal": addr, "note": "Herdr app terminal status comes from hc" }
            })
            .to_string();
        }
        match herdr::rpc("agent.explain", json!({ "target": target })) {
            Ok(value) => json!({ "ok": true, "explain": value.get("explain").cloned().unwrap_or(value) }).to_string(),
            Err(error) => error_json(error),
        }
    }

    /// Focuses an agent's pane (`agent.focus`).
    pub fn focus_agent(target: String) -> String {
        if let Some(addr) = herdr::hc_address_for_target(&target) {
            return match herdr::hc_focus(&addr) {
                Ok(value) => json!({ "ok": true, "result": value }).to_string(),
                Err(error) => error_json(error),
            };
        }
        match herdr::rpc("agent.focus", json!({ "target": target })) {
            Ok(value) => json!({ "ok": true, "result": value }).to_string(),
            Err(error) => error_json(error),
        }
    }

    /// Starts a coding agent in an existing available pane (`agent.start`).
    pub fn start_agent(name: String, kind: String, pane_id: String, args_json: String) -> String {
        let args: Vec<String> = if args_json.trim().is_empty() {
            Vec::new()
        } else {
            match serde_json::from_str(&args_json) {
                Ok(args) => args,
                Err(error) => return error_json(format!("args_json must be a JSON array: {error}")),
            }
        };
        let params = json!({ "name": name, "kind": kind, "pane_id": pane_id, "args": args });
        match herdr::rpc("agent.start", params) {
            Ok(value) => {
                herdr::force_refresh();
                json!({ "ok": true, "result": value }).to_string()
            }
            Err(error) => error_json(error),
        }
    }

    /// Reads a coding agent's own local session file (Claude Code, Codex,
    /// or generic JSONL) into rich chat messages: text/thinking/tool blocks,
    /// file cards/diffs, session meta, context tokens and controls.
    pub fn session(kind: String, id: String, cwd: String, limit: u32) -> String {
        session::read_session(&kind, &id, &cwd, limit as usize).to_string()
    }

    /// Reads a local image as a data URI (for remote media cards and connectors).
    pub fn media_url(path: String) -> String {
        session::media_data_url(&path).to_string()
    }

    /// Reads prompt-by-prompt Timeline turns (at/done/text/also/reply/edits/cmds/tools/tokens)
    /// plus context tokens for an agent kind + session id.
    pub fn timeline(kind: String, id: String, cwd: String) -> String {
        session::read_timeline(&kind, &id, &cwd).to_string()
    }

    /// Lists slash commands for an agent kind and working directory.
    pub fn chat_commands(kind: String, cwd: String) -> String {
        session::chat_commands(&kind, &cwd).to_string()
    }

    /// Lists project files for `@` mentions in the Chat composer.
    pub fn project_files(cwd: String) -> String {
        session::project_files(&cwd).to_string()
    }

    /// Builds a redacted Visual Recap + Next Steps from a terminal tail.
    /// Context is capped at 1,500 characters before anything else sees it.
    pub fn recap(agent: String, cwd: String, tail: String) -> String {
        recap::build(&agent, &cwd, &tail).to_string()
    }

    /// Redacts secrets locally.
    pub fn redact(text: String) -> String {
        redact::redact(&text)
    }

    /// Returns the sanitized BYOK LLM configuration (never the API key):
    /// `{ provider, model, baseUrl, hasKey, keySource, configured, path }`.
    pub fn llm_config() -> String {
        llm::config_json()
    }

    /// Saves BYOK settings. `api_key` empty keeps an existing key, `-` clears it.
    pub fn set_llm_config(provider: String, model: String, api_key: String, base_url: String) -> String {
        match llm::set_config(provider, model, api_key, base_url) {
            Ok(config) => json!({ "ok": true, "config": serde_json::from_str::<Value>(&config).unwrap_or(Value::Null) }).to_string(),
            Err(error) => error_json(error),
        }
    }

    /// Runs the configured LLM provider (OpenAI / Anthropic / OpenRouter /
    /// local `claude` CLI) for a structured Visual Recap, falling back to the
    /// local heuristic on failure. Runs off the UI thread.
    pub async fn ai_recap(agent: String, cwd: String, tail: String) -> String {
        match blocking(move || llm::ai_recap_json(&agent, &cwd, &tail)).await {
            Ok(value) => value,
            Err(error) => error_json(format!("recap task failed: {error}")),
        }
    }

    /// Routes one text request to one agent (or suggests a new agent) using
    /// the configured LLM, with deterministic local-rules fallback.
    pub async fn route_intent(intent: String, context_json: String) -> String {
        match blocking(move || llm::route_intent_json(&intent, &context_json)).await {
            Ok(value) => value,
            Err(error) => error_json(format!("router task failed: {error}")),
        }
    }

    /// Returns the first free herdr pane (a pane with no agent attached), used
    /// when dispatching a `new_agent` route decision.
    pub fn free_pane() -> String {
        match herdr::snapshot() {
            Ok(snapshot) => {
                let pane = snapshot
                    .get("panes")
                    .and_then(Value::as_array)
                    .and_then(|panes| {
                        panes.iter().find(|pane| {
                            pane.get("agent")
                                .map(|a| a.is_null())
                                .unwrap_or(true)
                        })
                    });
                match pane {
                    Some(pane) => json!({
                        "ok": true,
                        "paneId": pane.get("pane_id").cloned().unwrap_or(Value::Null),
                        "cwd": pane.get("cwd").cloned().unwrap_or(Value::Null),
                        "workspaceId": pane.get("workspace_id").cloned().unwrap_or(Value::Null),
                    })
                    .to_string(),
                    None => json!({ "ok": false, "error": "no free herdr pane is available" }).to_string(),
                }
            }
            Err(error) => error_json(error),
        }
    }

    /// M3: platform permission + hotkey + STT status (macOS).
    pub fn platform_status() -> String {
        platform::platform_status_json()
    }

    /// M3: starts the global double-Option (⌥⌥) CGEventTap listener and
    /// returns the refreshed platform status.
    pub fn start_hotkey() -> String {
        platform::start_hotkey_json()
    }

    /// M3: drains queued native events (`hotkey_double_option`).
    pub fn poll_platform_events() -> String {
        platform::poll_events_json()
    }

    /// M3: opens the relevant macOS Privacy & Security settings pane.
    pub fn open_permission_settings(kind: String) -> String {
        platform::open_permission_settings_json(&kind)
    }

    /// M3: Point at it — interactive drag-select screen capture. Blocks until
    /// the user selects a region or cancels; runs off the UI thread.
    pub async fn capture_region() -> String {
        match blocking(platform::capture_region_json).await {
            Ok(value) => value,
            Err(error) => error_json(format!("capture task failed: {error}")),
        }
    }

    /// M3: compiles/checks the embedded Swift Speech helper and reports
    /// microphone + speech-recognition permission state.
    pub async fn stt_prepare() -> String {
        match blocking(platform::stt_check_json).await {
            Ok(value) => value,
            Err(error) => error_json(format!("stt check failed: {error}")),
        }
    }

    /// M3: records from the microphone for `seconds` and transcribes locally
    /// through the macOS Speech framework. Runs off the UI thread.
    pub async fn speech_listen(seconds: u32) -> String {
        match blocking(move || platform::speech_listen_json(seconds)).await {
            Ok(value) => value,
            Err(error) => error_json(format!("speech task failed: {error}")),
        }
    }

    /// M4: this device's public identity + E2EE host key state and approved
    /// devices (private keys and the content key are never returned).
    pub fn remote_info() -> String {
        remote::info_json()
    }

    /// M4: computes the 16-digit pairing code from a new device's public
    /// keys and this device's keys.
    pub fn remote_pairing_code(payload_json: String) -> String {
        remote::pairing_code_for_json(&payload_json)
    }

    /// M4: approves a device after the user compared the 16-digit code,
    /// signing a trust certificate and wrapping the content key for it.
    pub fn remote_approve_device(payload_json: String) -> String {
        remote::approve_device_json(&payload_json)
    }

    /// M4: removes an approved device and rotates the content key for all
    /// remaining devices.
    pub fn remote_remove_device(device_id: String) -> String {
        remote::remove_device_json(&device_id)
    }

    /// M4: local demo of the pairing flow (generates a phone/browser identity
    /// and approves it through the same trust chain).
    pub fn remote_pair_demo(name: String) -> String {
        remote::pair_demo_device_json(&name)
    }

    /// M4: verifies the full E2EE round trip for a paired demo device.
    pub fn remote_demo_e2ee(device_id: String, text: String) -> String {
        remote::demo_e2ee_json(&device_id, &text)
    }

    /// M4: signs, verifies and decrypts a demo remote command from a paired
    /// device (signature + timestamp + replay rejection + AES-GCM payload).
    pub fn remote_test_command(device_id: String, action_json: String) -> String {
        remote::test_command_json(&device_id, &action_json)
    }

    /// M4: segmented file transfer. <= 5 MB inline encrypted; larger files use
    /// a one-time key uploaded temporarily for at most 24 hours.
    pub fn file_prepare(path: String) -> String {
        remote::prepare_file_json(&path)
    }

    /// M4: fetches and decrypts a temporary transfer, destroying it at once.
    pub fn file_fetch(transfer_id: String, key_b64: String) -> String {
        remote::fetch_transfer_json(&transfer_id, &key_b64)
    }

    /// Loads One's editable working memory (`~/.config/nsh-one/memory.md`).
    pub fn memory_load() -> String {
        store::memory_load_json()
    }

    /// Saves One's working memory.
    pub fn memory_save(text: String) -> String {
        store::memory_save_json(&text)
    }

    /// Loads persisted Bots, archive, Recaps and history.
    pub fn load_state() -> String {
        store::load().to_string()
    }

    /// Persists app state to `~/.config/nsh-one/state.json`.
    pub fn save_state(json: String) -> String {
        match store::save(&json) {
            Ok(value) => json!({ "ok": true, "state": value }).to_string(),
            Err(error) => error_json(error),
        }
    }

    /// Paths and runtime information shown in the app's status panel.
    pub fn info() -> String {
        let socket = herdr::socket_path();
        json!({
            "socket": socket.display().to_string(),
            "socketExists": socket.exists(),
            "statePath": store::state_path().display().to_string(),
            "configDir": store::config_dir().display().to_string(),
            "home": herdr::home_dir().display().to_string(),
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        })
        .to_string()
    }
}
