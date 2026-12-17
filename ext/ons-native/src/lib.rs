//! One's native side: a Rust control plane over herdr's Unix socket, local
//! agent session files, redacted Recaps and durable state.

mod herdr;
mod recap;
mod redact;
mod session;
mod store;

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
        let params = json!({
            "pane_id": pane_id,
            "source": "recent_unwrapped",
            "lines": lines.max(1),
        });
        match herdr::rpc("pane.read", params) {
            Ok(value) => {
                let text = value
                    .pointer("/read/text")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned();
                json!({
                    "ok": true,
                    "text": text,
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
        match herdr::rpc("agent.explain", json!({ "target": target })) {
            Ok(value) => json!({ "ok": true, "explain": value.get("explain").cloned().unwrap_or(value) }).to_string(),
            Err(error) => error_json(error),
        }
    }

    /// Focuses an agent's pane (`agent.focus`).
    pub fn focus_agent(target: String) -> String {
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
    /// or generic JSONL) into `{ ok, source, path, messages }`.
    pub fn session(kind: String, id: String, cwd: String, limit: u32) -> String {
        session::read_session(&kind, &id, &cwd, limit as usize).to_string()
    }

    /// Builds a redacted Visual Recap + Next Steps from a terminal tail.
    /// Context is capped at 1,500 characters before anything else sees it.
    pub fn recap(agent: String, cwd: String, tail: String) -> String {
        recap::build(&agent, &cwd, &tail).to_string()
    }

    /// Redacts secrets locally (`••••••••`).
    pub fn redact(text: String) -> String {
        redact::redact(&text)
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
