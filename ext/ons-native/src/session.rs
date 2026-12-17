//! Reads the coding agents' own local session files (Claude Code, Codex,
//! and a generic JSONL fallback) instead of parsing terminal ANSI streams.

use std::{
    env, fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde_json::{Value, json};

use crate::herdr::home_dir;

struct FoundFile {
    path: PathBuf,
    modified: SystemTime,
}

fn walk_jsonl(dir: &Path, out: &mut Vec<FoundFile>, depth: usize, budget: &mut usize) {
    if depth > 6 || *budget == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if *budget == 0 {
            break;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            walk_jsonl(&path, out, depth + 1, budget);
        } else if meta.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e == "jsonl")
                .unwrap_or(false)
        {
            *budget -= 1;
            out.push(FoundFile {
                path,
                modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH),
            });
        }
    }
}

fn candidates(root: PathBuf) -> Vec<FoundFile> {
    let mut files = Vec::new();
    let mut budget = 4000usize;
    walk_jsonl(&root, &mut files, 0, &mut budget);
    files.sort_by(|a, b| b.modified.cmp(&a.modified));
    files
}

fn pick_latest_for_cwd(root: &Path, cwd: &str) -> Option<PathBuf> {
    if cwd.trim().is_empty() {
        return None;
    }
    let encoded = cwd.trim_end_matches('/').replace('/', "-");
    let direct = root.join(&encoded);
    if direct.is_dir() {
        let files = candidates(direct);
        if let Some(found) = files.into_iter().next() {
            return Some(found.path);
        }
    }
    // Some sessions encode dots/spaces differently; match the longest common prefix.
    let files = candidates(root.to_path_buf());
    files
        .into_iter()
        .find(|f| {
            f.path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .map(|n| n.to_ascii_lowercase().starts_with(&encoded.to_ascii_lowercase()))
                .unwrap_or(false)
        })
        .map(|f| f.path)
}

fn pick_file(root: &Path, id: &str, cwd: &str) -> Option<PathBuf> {
    if id.is_empty() {
        return None;
    }
    let files = candidates(root.to_path_buf());
    let needle = id.to_ascii_lowercase();
    // 1. Filename carries the session id.
    if let Some(found) = files.iter().find(|f| {
        f.path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.to_ascii_lowercase().contains(&needle))
            .unwrap_or(false)
    }) {
        return Some(found.path.clone());
    }
    // 2. First line metadata carries it (Codex rollouts), preferring the cwd.
    let cwd_hint = cwd.rsplit('/').next().unwrap_or("");
    let mut fallback = None;
    for found in &files {
        let Ok(file) = fs::File::open(&found.path) else { continue };
        use std::io::{BufRead, BufReader};
        let mut reader = BufReader::new(file);
        let mut first = String::new();
        let _ = reader.read_line(&mut first);
        let lower = first.to_ascii_lowercase();
        if lower.contains(&needle) {
            if !cwd_hint.is_empty() && lower.contains(&cwd_hint.to_ascii_lowercase()) {
                return Some(found.path.clone());
            }
            if fallback.is_none() {
                fallback = Some(found.path.clone());
            }
        }
        // Some files do not contain the id in line 1: scan a few lines.
        if fallback.is_none() {
            for _ in 0..8 {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                if line.to_ascii_lowercase().contains(&needle) {
                    fallback = Some(found.path.clone());
                    break;
                }
            }
        }
        if fallback.is_some() {
            break;
        }
    }
    fallback
}

fn message(role: &str, text: String, ts: Option<&str>) -> Value {
    json!({ "role": role, "text": text, "ts": ts })
}

fn extract_content(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => {
            let mut chunks = Vec::new();
            for part in parts {
                if let Some(text) = part.get("text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("input_text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("output_text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("content").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                }
            }
            chunks.join("\n")
        }
        _ => String::new(),
    }
}

fn parse_claude_line(value: &Value) -> Option<(String, String, Option<String>)> {
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    if kind != "user" && kind != "assistant" {
        return None;
    }
    if value
        .get("isMeta")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        return None;
    }
    let msg = value.get("message")?;
    let role = msg
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or(if kind == "user" { "user" } else { "assistant" });
    let text = extract_content(msg.get("content")?);
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    // Skip synthetic context wrappers.
    if text.starts_with("<command-name>") || text.starts_with("<local-command-stdout>") {
        return None;
    }
    let ts = value.get("timestamp").and_then(Value::as_str).map(str::to_owned);
    Some((role.to_owned(), text.to_owned(), ts))
}

fn parse_codex_line(value: &Value) -> Option<(String, String, Option<String>)> {
    let ts = value.get("timestamp").and_then(Value::as_str).map(str::to_owned);
    match value.get("type").and_then(Value::as_str).unwrap_or("") {
        "response_item" => {
            let payload = value.get("payload")?;
            if payload.get("type").and_then(Value::as_str) != Some("message") {
                return None;
            }
            let role = payload.get("role").and_then(Value::as_str)?;
            if role != "user" && role != "assistant" {
                return None;
            }
            let text = extract_content(payload.get("content")?);
            let text = text.trim();
            if text.is_empty() {
                return None;
            }
            Some((role.to_owned(), text.to_owned(), ts))
        }
        "event_msg" => {
            let payload = value.get("payload")?;
            let kind = payload.get("type").and_then(Value::as_str).unwrap_or("");
            let (role, field) = match kind {
                "user_message" => ("user", "message"),
                "agent_message" => ("assistant", "message"),
                _ => return None,
            };
            let text = payload.get(field).and_then(Value::as_str)?.trim();
            if text.is_empty() {
                return None;
            }
            Some((role.to_owned(), text.to_owned(), ts))
        }
        _ => None,
    }
}

fn parse_generic_line(value: &Value) -> Option<(String, String, Option<String>)> {
    let role = value.get("role").and_then(Value::as_str).or_else(|| {
        value
            .get("message")
            .and_then(|m| m.get("role"))
            .and_then(Value::as_str)
    })?;
    if role != "user" && role != "assistant" {
        return None;
    }
    let content = value
        .get("content")
        .or_else(|| value.get("message").and_then(|m| m.get("content")))?;
    let text = extract_content(content);
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some((role.to_owned(), text.to_owned(), None))
}

fn parse_file(
    path: &Path,
    parser: fn(&Value) -> Option<(String, String, Option<String>)>,
    allow_generic: bool,
) -> Vec<Value> {
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut messages: Vec<Value> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let parsed = parser(&value).or_else(|| {
            if allow_generic {
                parse_generic_line(&value)
            } else {
                None
            }
        });
        if let Some((role, content, ts)) = parsed {
            // Codex sometimes emits the same message as both event_msg and
            // response_item; collapse adjacent duplicates.
            if let Some(prev) = messages.last() {
                if prev.get("role").and_then(Value::as_str) == Some(role.as_str())
                    && prev.get("text").and_then(Value::as_str) == Some(content.as_str())
                {
                    continue;
                }
            }
            messages.push(message(&role, content, ts.as_deref()));
        }
    }
    messages
}

fn claude_root() -> PathBuf {
    if let Ok(dir) = env::var("CLAUDE_CONFIG_DIR") {
        return PathBuf::from(dir).join("projects");
    }
    home_dir().join(".claude").join("projects")
}

fn codex_root() -> PathBuf {
    if let Ok(dir) = env::var("CODEX_HOME") {
        return PathBuf::from(dir).join("sessions");
    }
    home_dir().join(".codex").join("sessions")
}

/// Returns `{ ok, source, path, messages }` for an agent kind + session id.
pub fn read_session(kind: &str, id: &str, cwd: &str, limit: usize) -> Value {
    let kind = kind.to_ascii_lowercase();
    let path_hint = if kind == "path" || id.starts_with('/') {
        Some(PathBuf::from(id))
    } else {
        None
    };

    let (source, path, parser): (&str, Option<PathBuf>, fn(&Value) -> Option<(String, String, Option<String>)>) =
        if let Some(path) = path_hint {
            let source = if kind.contains("codex") {
                "codex"
            } else if kind.contains("claude") {
                "claude"
            } else {
                "generic"
            };
            let parser = match source {
                "codex" => parse_codex_line,
                "claude" => parse_claude_line,
                _ => parse_generic_line,
            };
            (source, Some(path), parser)
        } else if kind.contains("codex") || kind == "omp" || kind == "omp-agent" {
            ("codex", pick_file(&codex_root(), id, cwd), parse_codex_line)
        } else if kind.contains("claude") {
            let found = if id.trim().is_empty() {
                pick_latest_for_cwd(&claude_root(), cwd)
            } else {
                pick_file(&claude_root(), id, cwd)
            };
            ("claude", found, parse_claude_line)
        } else if kind.is_empty() {
            let claude = pick_file(&claude_root(), id, cwd);
            if claude.is_some() {
                ("claude", claude, parse_claude_line)
            } else {
                ("codex", pick_file(&codex_root(), id, cwd), parse_codex_line)
            }
        } else {
            let claude = pick_file(&claude_root(), id, cwd);
            if claude.is_some() {
                ("claude", claude, parse_claude_line)
            } else {
                let codex = pick_file(&codex_root(), id, cwd);
                if codex.is_some() {
                    ("codex", codex, parse_codex_line)
                } else {
                    ("generic", None, parse_generic_line)
                }
            }
        };

    let Some(path) = path else {
        return json!({
            "ok": false,
            "source": source,
            "error": "No local session file found for this agent yet",
            "messages": [],
        });
    };
    if !path.exists() {
        return json!({
            "ok": false,
            "source": source,
            "path": path.display().to_string(),
            "error": "Session file does not exist",
            "messages": [],
        });
    }
    let allow_generic = !matches!(source, "claude" | "codex");
    let mut messages = parse_file(&path, parser, allow_generic);
    if limit > 0 && messages.len() > limit {
        messages = messages.split_off(messages.len() - limit);
    }
    json!({
        "ok": true,
        "source": source,
        "path": path.display().to_string(),
        "messages": messages,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_lines() {
        let line = json!({
            "type": "assistant",
            "timestamp": "2026-01-01T00:00:00Z",
            "message": { "role": "assistant", "content": [{"type": "text", "text": "Done."}] }
        });
        let (role, text, ts) = parse_claude_line(&line).unwrap();
        assert_eq!(role, "assistant");
        assert_eq!(text, "Done.");
        assert_eq!(ts.as_deref(), Some("2026-01-01T00:00:00Z"));
    }

    #[test]
    fn parses_codex_event_messages() {
        let line = json!({
            "type": "event_msg",
            "payload": { "type": "agent_message", "message": "All tests pass." }
        });
        let (role, text, _) = parse_codex_line(&line).unwrap();
        assert_eq!(role, "assistant");
        assert_eq!(text, "All tests pass.");
    }
}
