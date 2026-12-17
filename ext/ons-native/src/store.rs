//! Durable app state at `~/.config/nsh-one/state.json`: Bots, archived
//! inbox items, Recaps, history and settings.

use std::{env, fs, path::PathBuf};

use serde_json::{Value, json};

use crate::herdr::home_dir;

pub fn config_dir() -> PathBuf {
    if let Ok(dir) = env::var("NSH_ONE_CONFIG_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if cfg!(target_os = "macos") {
        home_dir().join(".config").join("nsh-one")
    } else if cfg!(windows) {
        env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home_dir().join("AppData").join("Roaming"))
            .join("nsh-one")
    } else {
        env::var("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| home_dir().join(".config"))
            .join("nsh-one")
    }
}

pub fn state_path() -> PathBuf {
    config_dir().join("state.json")
}

fn default_state() -> Value {
    json!({
        "version": 1,
        "bots": [],
        "archived": [],
        "recaps": {},
        "history": [],
        "settings": {
            "routerModel": "",
            "recapModel": "",
            "soundEnabled": true
        }
    })
}

pub fn load() -> Value {
    let path = state_path();
    match fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<Value>(&text) {
            Ok(mut value) => {
                if value.get("bots").is_none() {
                    value["bots"] = json!([]);
                }
                if value.get("archived").is_none() {
                    value["archived"] = json!([]);
                }
                if value.get("recaps").is_none() {
                    value["recaps"] = json!({});
                }
                if value.get("history").is_none() {
                    value["history"] = json!([]);
                }
                value
            }
            Err(_) => default_state(),
        },
        Err(_) => default_state(),
    }
}

/// Saves state atomically (write a sibling temp file, then rename).
pub fn save(raw: &str) -> Result<Value, String> {
    let mut value: Value = serde_json::from_str(raw).map_err(|e| format!("invalid state JSON: {e}"))?;
    if !value.is_object() {
        return Err("state must be a JSON object".to_owned());
    }
    // Keep the persisted history bounded.
    if let Some(history) = value.get_mut("history").and_then(Value::as_array_mut) {
        if history.len() > 500 {
            let start = history.len() - 500;
            *history = history.split_off(start);
        }
    }
    let dir = config_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    let path = state_path();
    let tmp = dir.join(format!("state.json.tmp.{}", std::process::id()));
    let pretty = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    fs::write(&tmp, &pretty).map_err(|e| format!("write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, &path).map_err(|e| format!("replace {}: {e}", path.display()))?;
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_state_has_sections() {
        let state = default_state();
        assert!(state["bots"].is_array());
        assert!(state["archived"].is_array());
        assert!(state["recaps"].is_object());
    }

    #[test]
    fn rejects_non_object_state() {
        assert!(save("[]").is_err());
        assert!(save("not json").is_err());
    }
}
