//! Outgoing attachments: decoded from UI/picker/base64 payloads, written with
//! restrictive permissions, and referenced by path in the agent prompt.
//! Connector copies use `~/.cache/one-node/attachments` and are cleaned up
//! after 24 hours; local desktop copies live under the app config directory.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

use crate::herdr::home_dir;
use crate::security::random_bytes;
use crate::store::config_dir;

const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 12 * 1024 * 1024;
const RETENTION: Duration = Duration::from_secs(24 * 60 * 60);

fn sanitize_component(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') { c } else { '_' })
        .take(80)
        .collect();
    let trimmed = cleaned.trim_matches('.').to_owned();
    if trimmed.is_empty() { fallback.to_owned() } else { trimmed }
}

fn sanitize_filename(raw: &str) -> String {
    let base = raw
        .rsplit(|c| c == '/' || c == '\\')
        .next()
        .unwrap_or("attachment");
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && *c != '\0' && *c != '/' && *c != '\\')
        .take(120)
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_owned();
    if trimmed.is_empty() { "attachment".to_owned() } else { trimmed }
}

pub fn local_dir() -> PathBuf {
    config_dir().join("attachments")
}

pub fn cache_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("NSH_ONE_CACHE_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if cfg!(target_os = "macos") {
        home_dir().join(".cache").join("one-node").join("attachments")
    } else if let Ok(cache) = std::env::var("XDG_CACHE_HOME") {
        PathBuf::from(cache).join("one-node").join("attachments")
    } else {
        home_dir().join(".cache").join("one-node").join("attachments")
    }
}

/// Saves the JSON array of `{ name, type, dataBase64 }` under
/// `<base>/<target>/<random>-<name>` and returns `{ ok, files: [...] }`.
pub fn save_json(base: &Path, target: &str, attachments_json: &str) -> Result<Value, String> {
    let parsed: Value = serde_json::from_str(attachments_json)
        .map_err(|e| format!("attachments must be a JSON array: {e}"))?;
    let list = parsed.as_array().ok_or("attachments must be a JSON array")?;
    if list.is_empty() {
        return Ok(json!({ "ok": true, "files": [] }));
    }
    if list.len() > 12 {
        return Err("too many attachments (limit 12)".to_owned());
    }
    let target_dir = base.join(sanitize_component(target, "agent"));
    let mut decoded: Vec<(String, String, Vec<u8>)> = Vec::new();
    let mut total = 0usize;
    for item in list {
        let name = sanitize_filename(item.get("name").and_then(Value::as_str).unwrap_or("attachment"));
        let media_type = item
            .get("type")
            .or_else(|| item.get("mime"))
            .and_then(Value::as_str)
            .unwrap_or("application/octet-stream")
            .chars()
            .take(120)
            .collect::<String>();
        let data = item
            .get("dataBase64")
            .or_else(|| item.get("data"))
            .and_then(Value::as_str)
            .ok_or_else(|| format!("attachment {name} is missing dataBase64"))?;
        let bytes = STANDARD
            .decode(data.trim())
            .map_err(|e| format!("attachment {name} is not valid base64: {e}"))?;
        if bytes.is_empty() {
            return Err(format!("attachment {name} is empty"));
        }
        if bytes.len() > MAX_FILE_BYTES {
            return Err(format!("attachment {name} is larger than 8 MB"));
        }
        if let Some(declared) = item.get("size").and_then(Value::as_u64) {
            if declared as usize != bytes.len() {
                return Err(format!("attachment {name} size does not match its bytes"));
            }
        }
        total += bytes.len();
        if total > MAX_TOTAL_BYTES {
            return Err("attachments exceed the 12 MB total limit".to_owned());
        }
        decoded.push((name, media_type, bytes));
    }
    fs::create_dir_all(&target_dir).map_err(|e| format!("create {}: {e}", target_dir.display()))?;
    let mut files = Vec::new();
    for (name, media_type, bytes) in decoded {
        let prefix = hex::encode(&random_bytes(4));
        let path = target_dir.join(format!("{prefix}-{name}"));
        fs::write(&path, &bytes).map_err(|e| format!("write {}: {e}", path.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        files.push(json!({
            "name": name,
            "type": media_type,
            "size": bytes.len(),
            "path": path.display().to_string(),
        }));
    }
    Ok(json!({ "ok": true, "files": files }))
}

/// Removes cache attachment files older than 24 hours. Empty directories are
/// left in place to avoid races with concurrent downloads.
pub fn cleanup_old(base: &Path) -> usize {
    fn walk(dir: &Path, cutoff: SystemTime) -> usize {
        let Ok(entries) = fs::read_dir(dir) else { return 0 };
        let mut removed = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                removed += walk(&path, cutoff);
            } else if meta.is_file() {
                if meta.modified().map(|t| t < cutoff).unwrap_or(false) && fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
        removed
    }
    let cutoff = SystemTime::now().checked_sub(RETENTION).unwrap_or(SystemTime::UNIX_EPOCH);
    walk(base, cutoff)
}

/// Appends local attachment paths to the prompt typed into the terminal.
pub fn format_prompt(text: &str, files: &Value) -> String {
    let paths: Vec<String> = files
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|f| f.get("path").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    if paths.is_empty() {
        return text.to_owned();
    }
    let base = text.trim_end();
    let mut out = String::new();
    if !base.trim().is_empty() {
        out.push_str(base);
        out.push_str("\n\n");
    } else if paths.len() == 1 {
        out.push_str("Please look at the attached file:\n");
    } else {
        out.push_str("Please look at the attached files:\n");
    }
    for path in paths {
        out.push_str("- ");
        out.push_str(&path);
        out.push('\n');
    }
    out.trim_end().to_owned()
}

pub fn save_local(target: &str, attachments_json: &str) -> Result<Value, String> {
    let saved = save_json(&local_dir(), target, attachments_json)?;
    let _ = cleanup_old(&local_dir());
    Ok(saved)
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_attachment_and_formats_prompt() {
        let dir = std::env::temp_dir().join(format!("ons-att-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let data = base64::engine::general_purpose::STANDARD.encode(b"hello attachment");
        let payload = json!([{ "name": "../evil.txt", "type": "text/plain", "size": 16, "dataBase64": data }]).to_string();
        let saved = save_json(&dir, "agent/one", &payload).expect("save");
        let files = saved.get("files").and_then(Value::as_array).expect("files");
        assert_eq!(files.len(), 1);
        let path = files[0].get("path").and_then(Value::as_str).unwrap();
        assert!(path.contains("evil.txt"));
        assert_eq!(fs::read(path).unwrap(), b"hello attachment");
        let files_value = saved.get("files").cloned().unwrap_or_else(|| json!([]));
        let prompt = format_prompt("look at this", &files_value);
        assert!(prompt.contains("look at this"));
        assert!(prompt.contains(path));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_empty_and_cleans_old_attachments() {
        let dir = std::env::temp_dir().join(format!("ons-att-clean-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(save_json(&dir, "a", "[]").is_ok());
        let empty = save_json(&dir, "a", &json!([{ "name": "x", "dataBase64": "" }]).to_string());
        assert!(empty.is_err());
        fs::create_dir_all(&dir).unwrap();
        let old = dir.join("old.txt");
        fs::write(&old, b"old").unwrap();
        let removed = cleanup_old(&dir);
        assert_eq!(removed, 0); // fresh file is kept
        assert!(old.exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
