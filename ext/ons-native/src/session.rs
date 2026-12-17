//! Reads coding agents' own local session files (Claude Code, Codex, and a
//! generic JSONL fallback) into a rich chat shape: text/thinking/tool blocks,
//! plain-language tool cards, file diffs, session metadata and controls.
//! Also lists slash commands and project files for the Chat composer.

use std::{
    collections::HashMap,
    env, fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::Command,
    time::SystemTime,
};

use serde_json::{Map, Value, json};

use crate::herdr::home_dir;

const CUT: usize = 4000;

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
    if let Some(found) = files.iter().find(|f| {
        f.path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.to_ascii_lowercase().contains(&needle))
            .unwrap_or(false)
    }) {
        return Some(found.path.clone());
    }
    let cwd_hint = cwd.rsplit('/').next().unwrap_or("");
    let mut fallback = None;
    for found in &files {
        let Ok(file) = fs::File::open(&found.path) else { continue };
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

// ---- small text helpers -------------------------------------------------------

fn cut_chars(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_owned();
    }
    let mut out: String = s.chars().take(n).collect();
    out.push_str(&format!("\n… ({} more characters)", s.chars().count() - n));
    out
}

fn cut(s: &str) -> String {
    cut_chars(s, CUT)
}

fn cut_json(value: &Value, n: usize) -> String {
    let text = match value {
        Value::String(s) => s.clone(),
        _ => serde_json::to_string_pretty(value).unwrap_or_default(),
    };
    cut_chars(&text, n)
}

fn base_name(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    trimmed
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or(trimmed)
        .to_owned()
}

fn lang_for(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "py" => "python",
        "js" | "mjs" | "cjs" => "javascript",
        "ts" => "typescript",
        "tsx" => "tsx",
        "jsx" => "jsx",
        "rs" => "rust",
        "go" => "go",
        "sh" | "zsh" => "bash",
        "json" => "json",
        "css" => "css",
        "html" | "htm" => "html",
        "yml" | "yaml" => "yaml",
        "toml" => "toml",
        "swift" => "swift",
        "kt" => "kotlin",
        "java" => "java",
        "rb" => "ruby",
        "c" | "h" => "c",
        "cpp" | "cc" | "hpp" => "cpp",
        "sql" => "sql",
        "xml" | "svg" => "xml",
        "md" | "markdown" | "mdx" => "markdown",
        _ => "",
    }
}

fn is_image(path: &str) -> bool {
    matches!(
        path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp"
    )
}

fn kind_for(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if ext == "md" || ext == "markdown" || ext == "mdx" {
        "markdown"
    } else if ext == "html" || ext == "htm" {
        "html"
    } else if is_image(path) {
        "image"
    } else if !lang_for(path).is_empty() {
        "code"
    } else {
        "text"
    }
}

fn file_card(path: &str, text: Option<&str>, diff: Option<&str>) -> Value {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let kind = kind_for(path);
    let lines = text.map(|t| {
        let count = t.matches('\n').count();
        if t.is_empty() || t.ends_with('\n') { count } else { count + 1 }
    });
    json!({
        "path": path,
        "name": base_name(path),
        "kind": kind,
        "lang": lang_for(path),
        "ext": ext,
        "lines": lines,
        "text": text.map(|t| cut_chars(t, 20000)),
        "diff": diff.map(|d| cut_chars(d, 12000)),
    })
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
                } else if part.get("type").and_then(Value::as_str) == Some("image") {
                    chunks.push("[image]".to_owned());
                }
            }
            chunks.join("\n")
        }
        _ => String::new(),
    }
}

fn has_block_type(content: &Value, kind: &str) -> bool {
    content
        .as_array()
        .map(|arr| arr.iter().any(|b| b.get("type").and_then(Value::as_str) == Some(kind)))
        .unwrap_or(false)
}

fn tool_result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => {
            let mut out = Vec::new();
            for b in parts {
                match b.get("type").and_then(Value::as_str) {
                    Some("text") => out.push(b.get("text").and_then(Value::as_str).unwrap_or("").to_owned()),
                    Some("image") => out.push("[image]".to_owned()),
                    _ => {
                        if let Some(t) = b.get("text").and_then(Value::as_str) {
                            out.push(t.to_owned());
                        }
                    }
                }
            }
            out.join("\n")
        }
        _ => String::new(),
    }
}

fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for n in chars.by_ref() {
                    if ('@'..='~').contains(&n) {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

// ---- Claude model catalog / controls -----------------------------------------

fn claude_catalog() -> Value {
    let root = home_dir().join(".claude").join("cache").join("model-catalog");
    let mut best: Option<(f64, Value)> = None;
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let path = entry.path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.ends_with("-cc.json") {
                continue;
            }
            let Ok(text) = fs::read_to_string(&path) else { continue };
            let Ok(data) = serde_json::from_str::<Value>(&text) else { continue };
            let fetched = data.get("fetchedAt").and_then(Value::as_f64).unwrap_or(0.0);
            if best.as_ref().map(|(f, _)| fetched > *f).unwrap_or(true) {
                best = Some((fetched, data));
            }
        }
    }
    let mut model_map = Map::new();
    let mut order: Vec<String> = Vec::new();
    let mut aliases = Map::new();
    if let Some((_, data)) = best {
        let cfg = data
            .pointer("/catalog/config")
            .cloned()
            .unwrap_or(Value::Null);
        if let Some(models) = cfg.get("models").and_then(Value::as_array) {
            let mut main = Vec::new();
            let mut other = Vec::new();
            for m in models {
                let Some(id) = m.get("id").and_then(Value::as_str) else { continue };
                let section = m.get("section").and_then(Value::as_str).unwrap_or("");
                let entry = json!({
                    "id": id,
                    "name": m.get("name").and_then(Value::as_str).unwrap_or(id),
                    "description": m.get("description").and_then(Value::as_str).unwrap_or(""),
                    "section": section,
                    "effort_levels": m.pointer("/runtime/effort_levels").cloned().unwrap_or(Value::Null),
                });
                model_map.insert(id.to_owned(), entry);
                if section == "main" { main.push(id.to_owned()); } else { other.push(id.to_owned()); }
            }
            order.extend(main);
            order.extend(other);
        }
        if let Some(map) = cfg.get("provider_alias_targets").and_then(Value::as_object) {
            for (k, v) in map {
                if let Some(target) = v.get("default").and_then(Value::as_str) {
                    aliases.insert(k.clone(), Value::String(target.to_owned()));
                }
            }
        }
    }
    json!({
        "models": Value::Object(model_map),
        "order": order,
        "aliases": Value::Object(aliases),
    })
}

fn model_id(m: &str, catalog: &Value) -> Option<String> {
    let trimmed = m.trim();
    if trimmed.is_empty() || trimmed.starts_with('<') {
        return None;
    }
    let mut id = trimmed.to_owned();
    if id.to_ascii_lowercase().ends_with("[1m]") {
        id.truncate(id.len() - 4);
    }
    let lower = id.to_ascii_lowercase();
    if let Some(alias) = catalog.pointer("/aliases").and_then(|v| v.get(&lower)).and_then(Value::as_str) {
        return Some(alias.to_owned());
    }
    Some(id)
}

fn model_name(m: &str, catalog: &Value) -> Option<String> {
    let id = model_id(m, catalog)?;
    if let Some(name) = catalog.pointer("/models").and_then(|v| v.get(&id)).and_then(|v| v.get("name")).and_then(Value::as_str) {
        return Some(name.to_owned());
    }
    let lower = id.to_ascii_lowercase();
    if let Some(pos) = lower.find("claude-") {
        let parts: Vec<&str> = lower[pos + 7..].split('-').collect();
        if parts.len() >= 2 {
            let family = parts[0];
            if let Some(major) = parts[1].parse::<u32>().ok() {
                let minor = parts.get(2).and_then(|s| s.parse::<u32>().ok()).filter(|n| *n < 100);
                let fam = {
                    let mut c = family.chars();
                    match c.next() {
                        Some(f) => f.to_ascii_uppercase().to_string() + c.as_str(),
                        None => family.to_owned(),
                    }
                };
                return Some(match minor {
                    Some(min) => format!("{fam} {major}.{min}"),
                    None => format!("{fam} {major}"),
                });
            }
        }
    }
    Some(id)
}

fn effort_label(v: &str) -> String {
    match v {
        "xhigh" => "Extra high".to_owned(),
        "low" => "Low".to_owned(),
        "medium" => "Medium".to_owned(),
        "high" => "High".to_owned(),
        "max" => "Max".to_owned(),
        "auto" => "Auto".to_owned(),
        _ => {
            let mut c = v.chars();
            match c.next() {
                Some(f) => f.to_ascii_uppercase().to_string() + c.as_str(),
                None => v.to_owned(),
            }
        }
    }
}

fn claude_controls(model_id_hint: Option<&str>) -> Value {
    let cat = claude_catalog();
    let alias_rev: HashMap<String, String> = cat
        .get("aliases")
        .and_then(Value::as_object)
        .map(|m| m.iter().filter_map(|(k, v)| Some((v.as_str()?.to_owned(), k.clone()))).collect())
        .unwrap_or_default();
    let mut models: Vec<Value> = Vec::new();
    models.push(json!({
        "value": "default",
        "label": "Default (recommended)",
        "description": "Best for everyday, complex tasks",
        "more": false,
    }));
    let order = cat.get("order").and_then(Value::as_array).cloned().unwrap_or_default();
    if order.is_empty() {
        models.push(json!({"value":"opus","label":"Opus","description":"Best for everyday, complex tasks","more":false}));
        models.push(json!({"value":"sonnet","label":"Sonnet","description":"Efficient for routine tasks","more":false}));
        models.push(json!({"value":"haiku","label":"Haiku","description":"Fastest for quick answers","more":false}));
    } else {
        for id_value in order {
            let Some(id) = id_value.as_str() else { continue };
            let Some(m) = cat.pointer("/models").and_then(|v| v.get(id)) else { continue };
            let value = alias_rev.get(id).cloned().unwrap_or_else(|| id.to_owned());
            let more = m.get("section").and_then(Value::as_str).unwrap_or("main") != "main";
            models.push(json!({
                "value": value,
                "label": m.get("name").and_then(Value::as_str).unwrap_or(id),
                "description": m.get("description").and_then(Value::as_str).unwrap_or(""),
                "more": more,
            }));
        }
    }
    let mut effort_values: Vec<String> = vec!["low".into(), "medium".into(), "high".into(), "xhigh".into(), "max".into()];
    if let Some(mid) = model_id_hint {
        if let Some(levels) = cat
            .pointer("/models")
            .and_then(|v| v.get(mid))
            .and_then(|v| v.get("effort_levels"))
            .and_then(Value::as_array)
        {
            let parsed: Vec<String> = levels.iter().filter_map(Value::as_str).map(str::to_owned).collect();
            if !parsed.is_empty() {
                effort_values = parsed;
            }
        }
    }
    let efforts: Vec<Value> = effort_values
        .iter()
        .map(|v| json!({"value": v, "label": effort_label(v)}))
        .collect();
    json!({
        "model": {
            "send": "/model {}",
            "options": models,
            "default": true,
        },
        "effort": {
            "send": "/effort {}",
            "options": efforts,
        },
        "mode": {
            "keys": ["shift+tab"],
            "options": [
                {"value":"manual","label":"Manual"},
                {"value":"acceptEdits","label":"Accept edits"},
                {"value":"plan","label":"Plan"},
                {"value":"auto","label":"Auto"},
            ],
            "default": true,
        }
    })
}

fn parse_local_meta(text: &str, meta: &mut Map<String, Value>) {
    let clean = strip_ansi(&strip_tags(text));
    let cat = claude_catalog();
    for marker in ["Set model to", "Kept model as", "Current model:"] {
        if let Some(pos) = clean.find(marker) {
            let mut rest = clean[pos + marker.len()..].trim_start();
            for stop in [" and saved", " for this session", "\n", "("] {
                if let Some(end) = rest.find(stop) {
                    rest = &rest[..end];
                }
            }
            let name = rest.trim().trim_matches(|c| c == '*' || c == '`' || c == ' ').trim();
            if !name.is_empty() {
                let mut found_id: Option<String> = None;
                if let Some(models) = cat.get("models").and_then(Value::as_object) {
                    for (id, m) in models {
                        let model_name_value = m.get("name").and_then(Value::as_str).unwrap_or("");
                        if model_name_value.eq_ignore_ascii_case(name) {
                            found_id = Some(id.clone());
                            break;
                        }
                    }
                }
                let id = found_id.or_else(|| model_id(name, &cat));
                if let Some(id) = id {
                    let display = model_name(&id, &cat).unwrap_or_else(|| name.to_owned());
                    meta.insert("model_id".into(), Value::String(id));
                    meta.insert("model".into(), Value::String(display));
                }
            }
            break;
        }
    }
    for marker in ["Set effort level to", "Current effort level:", "Effort level:"] {
        if let Some(pos) = clean.find(marker) {
            let rest = clean[pos + marker.len()..].trim_start();
            let level: String = rest.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
            if !level.is_empty() {
                meta.insert("effort".into(), Value::String(level));
            }
            break;
        }
    }
    if clean.contains("Effort level set to auto") {
        meta.remove("effort");
    }
    if let Some(pos) = clean.find("set to '") {
        let rest = &clean[pos + 8..];
        let level: String = rest.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
        if !level.is_empty() {
            meta.insert("effort".into(), Value::String(level));
        }
    }
}

fn strip_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_tag = false;
    for c in text.chars() {
        if c == '<' { in_tag = true; continue; }
        if c == '>' { in_tag = false; continue; }
        if !in_tag { out.push(c); }
    }
    out
}

fn normalize_user_text(raw: &str) -> String {
    let mut text = raw.trim().to_owned();
    if text.starts_with("<hc") {
        if let Some(open) = text.find('>') {
            if let Some(close) = text.rfind("</hc>") {
                if close > open {
                    text = text[open + 1..close].trim().to_owned();
                }
            }
        }
    }
    text
}

fn slash_from_wrapper(text: &str) -> Option<String> {
    let start = text.find("<command-name>")?;
    let after_start = start + "<command-name>".len();
    let end = text[after_start..].find("</command-name>")? + after_start;
    let name = text[after_start..end].trim();
    if name.is_empty() {
        return None;
    }
    let mut result = name.to_owned();
    if let Some(a0) = text.find("<command-args>") {
        let after = a0 + "<command-args>".len();
        if let Some(e0) = text[after..].find("</command-args>") {
            let args = text[after..after + e0].trim();
            if !args.is_empty() {
                result.push(' ');
                result.push_str(args);
            }
        }
    }
    Some(result)
}

const CC_SKIP: &[&str] = &[
    "<local-command",
    "<system-reminder",
    "<task-notification",
    "<bash-",
    "Caveat:",
    "<user-prompt-submit-hook",
];

fn s_field<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).and_then(Value::as_str).unwrap_or("")
}

fn diff_edit(input: &Value) -> String {
    let mut out = Vec::new();
    let edits: Vec<&Value> = match input.get("edits").and_then(Value::as_array) {
        Some(list) => list.iter().collect(),
        None => vec![input],
    };
    for e in edits {
        for line in s_field(e, "old_string").split('\n') {
            out.push(format!("- {line}"));
        }
        for line in s_field(e, "new_string").split('\n') {
            out.push(format!("+ {line}"));
        }
    }
    out.join("\n")
}

fn build_tool(name: &str, input: &Value) -> Value {
    let mut title: String;
    let mut detail = String::new();
    let mut body = String::new();
    let mut file: Option<Value> = None;
    let mut link: Option<Value> = None;
    let mut plan: Option<String> = None;
    let path = s_field(input, "file_path");
    match name {
        "Bash" => {
            title = if s_field(input, "description").is_empty() { "Ran a command".into() } else { s_field(input, "description").to_owned() };
            detail = s_field(input, "command").to_owned();
        }
        "Read" => {
            title = format!("Read {}", base_name(path));
            detail = path.to_owned();
            if is_image(path) {
                file = Some(file_card(path, None, None));
            }
        }
        "Edit" | "MultiEdit" => {
            title = format!("Edited {}", base_name(path));
            detail = path.to_owned();
            body = cut(&diff_edit(input));
            file = Some(file_card(path, None, Some(&body)));
        }
        "Write" => {
            title = format!("Wrote {}", base_name(path));
            detail = path.to_owned();
            let content = s_field(input, "content");
            body = cut(content);
            file = Some(file_card(path, Some(content), None));
        }
        "NotebookEdit" => {
            let p = s_field(input, "notebook_path");
            title = format!("Edited {}", base_name(p));
            detail = p.to_owned();
            let content = s_field(input, "new_source");
            body = cut(content);
            file = Some(file_card(p, None, Some(&body)));
        }
        "Grep" => {
            title = format!("Searched for “{}”", s_field(input, "pattern"));
            detail = if !s_field(input, "path").is_empty() { s_field(input, "path").to_owned() } else { s_field(input, "glob").to_owned() };
        }
        "Glob" => {
            title = format!("Listed {}", s_field(input, "pattern"));
            detail = s_field(input, "path").to_owned();
        }
        "WebFetch" => {
            let url = s_field(input, "url");
            let host = url.split('/').nth(2).filter(|h| !h.is_empty()).unwrap_or(url);
            title = format!("Fetched {host}");
            detail = url.to_owned();
            body = s_field(input, "prompt").to_owned();
            if !url.is_empty() {
                link = Some(json!({"url": url, "title": url}));
            }
        }
        "WebSearch" => {
            title = format!("Searched the web for “{}”", s_field(input, "query"));
        }
        "Agent" | "Task" => {
            let desc = if !s_field(input, "description").is_empty() { s_field(input, "description") } else { s_field(input, "subagent_type") };
            title = format!("Agent: {}", if desc.is_empty() { "task" } else { desc });
            detail = s_field(input, "subagent_type").to_owned();
            body = cut(s_field(input, "prompt"));
        }
        "TodoWrite" => {
            title = "Updated the to-dos".into();
            let mut rows = Vec::new();
            if let Some(todos) = input.get("todos").and_then(Value::as_array) {
                for t in todos {
                    let mark = match s_field(t, "status") {
                        "completed" => "☑",
                        "in_progress" => "◐",
                        _ => "☐",
                    };
                    rows.push(format!("{mark} {}", s_field(t, "content")));
                }
            }
            body = rows.join("\n");
        }
        "ExitPlanMode" => {
            title = "Proposed a plan".into();
            if let Some(p) = input.get("plan").and_then(Value::as_str) {
                plan = Some(cut_chars(p, 20000));
                body = cut_chars(p, 20000);
            }
        }
        "AskUserQuestion" => {
            title = "Asked you".into();
            let mut rows = Vec::new();
            if let Some(qs) = input.get("questions").and_then(Value::as_array) {
                if let Some(first) = qs.first() {
                    let header = s_field(first, "header");
                    if !header.is_empty() {
                        title = format!("Asked you: {header}");
                    }
                    detail = cut_chars(s_field(first, "question"), 200);
                }
                for q in qs {
                    rows.push(s_field(q, "question").to_owned());
                    if let Some(opts) = q.get("options").and_then(Value::as_array) {
                        for o in opts {
                            let desc = s_field(o, "description");
                            rows.push(format!(
                                "  • {}{}",
                                s_field(o, "label"),
                                if desc.is_empty() { String::new() } else { format!(" — {desc}") }
                            ));
                        }
                    }
                    rows.push(String::new());
                }
            }
            body = rows.join("\n").trim().to_owned();
        }
        "Skill" => {
            title = format!("Used the {} skill", s_field(input, "skill"));
            detail = s_field(input, "args").to_owned();
        }
        "ToolSearch" => {
            title = "Loaded tools".into();
            detail = s_field(input, "query").to_owned();
        }
        "SendUserFile" => {
            let count = input.get("files").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
            title = format!("Sent you {count} file{}", if count == 1 { "" } else { "s" });
            detail = s_field(input, "caption").to_owned();
        }
        _ if name.starts_with("mcp__") => {
            let parts: Vec<&str> = name.split("__").collect();
            let tool = parts.last().copied().unwrap_or(name).replace('_', " ");
            let server = if parts.len() > 2 { parts[1] } else { "MCP" };
            title = format!("{tool} · {server}");
            body = cut_json(input, CUT);
        }
        _ => {
            title = name.to_owned();
            if let Some(obj) = input.as_object() {
                for v in obj.values() {
                    if let Some(s) = v.as_str() {
                        if !s.trim().is_empty() {
                            detail = s.lines().next().unwrap_or("").chars().take(200).collect();
                            break;
                        }
                    }
                }
            }
            if input.is_object() {
                body = cut_json(input, CUT);
            }
        }
    }
    let mut tool = json!({
        "kind": "tool",
        "name": name,
        "title": title,
        "detail": cut_chars(&detail, 4000),
        "body": body,
        "result": "",
        "error": false,
        "pending": true,
    });
    if let Some(f) = file {
        tool["file"] = f;
    }
    if let Some(l) = link {
        tool["link"] = l;
    }
    if let Some(p) = plan {
        tool["plan"] = Value::String(p);
    }
    tool
}

fn push_user_message(messages: &mut Vec<Value>, text: &str, at: Option<&str>) {
    let blocks = vec![json!({"kind": "text", "text": text})];
    messages.push(json!({
        "role": "user",
        "at": at,
        "ts": at,
        "text": text,
        "blocks": blocks,
    }));
}

fn parse_claude_stream<I: Iterator<Item = String>>(lines: I, limit: usize) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    let mut cur_idx: Option<usize> = None;
    let mut tools: HashMap<String, (usize, usize)> = HashMap::new();
    let mut meta = Map::new();
    let mut context: u64 = 0;
    let cat = claude_catalog();

    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(e) = serde_json::from_str::<Value>(trimmed) else { continue };
        if e.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        let kind = e.get("type").and_then(Value::as_str).unwrap_or("");
        let at = e.get("timestamp").and_then(Value::as_str).map(str::to_owned);
        if kind == "system" && e.get("subtype").and_then(Value::as_str) == Some("compact_boundary") {
            messages.push(json!({
                "role": "assistant",
                "at": at,
                "ts": at,
                "done": at,
                "text": "",
                "blocks": [{"kind": "note", "text": "Conversation compacted"}],
            }));
            cur_idx = None;
        }
        if kind == "permission-mode" {
            if let Some(mode) = e.get("permissionMode").and_then(Value::as_str) {
                let label = match mode {
                    "auto" => "Auto",
                    "plan" => "Plan",
                    "acceptEdits" => "Accept edits",
                    "default" | "manual" => "Manual",
                    "bypassPermissions" => "Bypass permissions",
                    "dontAsk" => "Don't ask",
                    other => other,
                };
                meta.insert("mode".into(), Value::String(label.to_owned()));
            }
        }
        if kind == "ai-title" {
            if let Some(title) = e.get("aiTitle").and_then(Value::as_str) {
                meta.insert("title".into(), Value::String(title.to_owned()));
            }
        }
        if let Some(cwd) = e.get("cwd").and_then(Value::as_str) {
            meta.insert("cwd".into(), Value::String(cwd.to_owned()));
        }
        if let Some(branch) = e.get("gitBranch").and_then(Value::as_str) {
            meta.insert("branch".into(), Value::String(branch.to_owned()));
        }
        if let Some(version) = e.get("version").and_then(Value::as_str) {
            meta.insert("version".into(), Value::String(version.to_owned()));
        }
        if kind == "attachment" {
            let attachment = e.get("attachment").cloned().unwrap_or(Value::Null);
            let origin_kind = attachment
                .pointer("/origin/kind")
                .and_then(Value::as_str)
                .unwrap_or("human");
            if attachment.get("type").and_then(Value::as_str) == Some("queued_command")
                && origin_kind == "human"
            {
                if let Some(prompt) = attachment.get("prompt").and_then(Value::as_str) {
                    let text = normalize_user_text(prompt);
                    if !text.is_empty() {
                        push_user_message(&mut messages, &text, at.as_deref());
                        cur_idx = None;
                    }
                }
            }
            continue;
        }
        if kind == "system" && e.get("subtype").and_then(Value::as_str) == Some("local_command") {
            if let Some(out) = e.get("content").and_then(Value::as_str) {
                parse_local_meta(out, &mut meta);
            }
            continue;
        }
        if kind == "user" {
            let msg = e.get("message").cloned().unwrap_or(Value::Null);
            let content = msg.get("content").cloned().unwrap_or(Value::Null);
            if content.is_string() && content.as_str().unwrap_or("").contains("local-command-stdout") {
                parse_local_meta(content.as_str().unwrap_or(""), &mut meta);
            }
            if e.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
                continue;
            }
            if has_block_type(&content, "tool_result") {
                if let Some(arr) = content.as_array() {
                    for b in arr {
                        if b.get("type").and_then(Value::as_str) != Some("tool_result") {
                            continue;
                        }
                        let Some(id) = b.get("tool_use_id").and_then(Value::as_str) else { continue };
                        if let Some((mi, bi)) = tools.get(id).copied() {
                            let result = cut(tool_result_text(b.get("content").unwrap_or(&Value::Null)).trim());
                            if let Some(block) = messages.get_mut(mi).and_then(|m| m.get_mut("blocks")).and_then(Value::as_array_mut).and_then(|a| a.get_mut(bi)) {
                                block["result"] = Value::String(result);
                                block["error"] = Value::Bool(b.get("is_error").and_then(Value::as_bool).unwrap_or(false));
                                block["pending"] = Value::Bool(false);
                            }
                        }
                    }
                }
                if let Some(idx) = cur_idx {
                    if let Some(at) = at {
                        messages[idx]["done"] = Value::String(at.clone());
                    }
                }
                continue;
            }
            if content.is_string() && content.as_str().unwrap_or("").contains("local-command-stdout") {
                continue;
            }
            let raw_text = extract_content(&content);
            if raw_text.trim().is_empty() {
                continue;
            }
            let mut text = normalize_user_text(&raw_text);
            if text.starts_with("[Request interrupted") {
                if let Some(idx) = cur_idx {
                    if let Some(blocks) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        blocks.push(json!({"kind": "note", "text": "Interrupted"}));
                    }
                }
                continue;
            }
            if text.starts_with("<command-") {
                if let Some(slash) = slash_from_wrapper(&text) {
                    text = slash;
                } else {
                    continue;
                }
            } else if CC_SKIP.iter().any(|p| text.starts_with(p)) {
                continue;
            }
            push_user_message(&mut messages, &text, at.as_deref());
            cur_idx = None;
            continue;
        }
        if kind != "assistant" {
            continue;
        }
        let msg = e.get("message").cloned().unwrap_or(Value::Null);
        let model = msg.get("model").and_then(Value::as_str).unwrap_or("");
        if model.starts_with('<') || e.get("isApiErrorMessage").and_then(Value::as_bool).unwrap_or(false) {
            continue;
        }
        if !model.is_empty() {
            if let Some(id) = model_id(model, &cat) {
                let name = model_name(&id, &cat).unwrap_or_else(|| id.clone());
                meta.insert("model_id".into(), Value::String(id));
                meta.insert("model".into(), Value::String(name));
            }
            if let Some(effort) = e.get("effort").and_then(Value::as_str) {
                meta.insert("effort".into(), Value::String(effort.to_owned()));
            }
        }
        if let Some(at) = &at {
            meta.insert("cache_at".into(), Value::String(at.clone()));
            let ttl = if e.get("promptCacheRequested").and_then(Value::as_str) == Some("1h") { 3600 } else { 300 };
            meta.insert("cache_ttl_secs".into(), json!(ttl));
        }
        if let Some(usage) = msg.get("usage") {
            let sum = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
            if sum > 0 {
                context = sum;
            }
        }
        if cur_idx.is_none() {
            messages.push(json!({
                "role": "assistant",
                "at": at,
                "ts": at,
                "done": at,
                "text": "",
                "blocks": [],
            }));
            cur_idx = Some(messages.len() - 1);
        }
        let idx = cur_idx.unwrap();
        if let Some(at) = &at {
            messages[idx]["done"] = Value::String(at.clone());
        }
        let content = msg.get("content").cloned().unwrap_or(Value::Null);
        let blocks: Vec<Value> = match &content {
            Value::Array(arr) => arr.clone(),
            Value::String(s) => vec![json!({"type": "text", "text": s})],
            _ => Vec::new(),
        };
        for b in blocks {
            let bkind = b.get("type").and_then(Value::as_str).unwrap_or("");
            match bkind {
                "text" => {
                    let text = b.get("text").and_then(Value::as_str).unwrap_or("").trim();
                    if !text.is_empty() {
                        if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                            arr.push(json!({"kind": "text", "text": text}));
                        }
                    }
                }
                "thinking" => {
                    let text = b.get("thinking").and_then(Value::as_str).unwrap_or("").trim();
                    if !text.is_empty() {
                        if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                            arr.push(json!({"kind": "thinking", "text": cut(text)}));
                        }
                    }
                }
                "tool_use" => {
                    let name = b.get("name").and_then(Value::as_str).unwrap_or("tool");
                    let input = b.get("input").cloned().unwrap_or_else(|| json!({}));
                    let mut tool = build_tool(name, &input);
                    let id = b.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
                    tool["id"] = Value::String(id.clone());
                    let block_index = messages[idx]
                        .get("blocks")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(0);
                    if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        arr.push(tool);
                    }
                    if !id.is_empty() {
                        tools.insert(id, (idx, block_index));
                    }
                }
                _ => {}
            }
        }
    }

    // Finalize assistant text and drop empty assistant placeholders.
    let mut final_messages: Vec<Value> = Vec::new();
    for mut m in messages {
        if m.get("role").and_then(Value::as_str) == Some("assistant") {
            let blocks = m.get("blocks").cloned().unwrap_or_else(|| json!([]));
            let mut said = Vec::new();
            if let Some(arr) = blocks.as_array() {
                for b in arr {
                    if b.get("kind").and_then(Value::as_str) == Some("text") {
                        if let Some(t) = b.get("text").and_then(Value::as_str) {
                            said.push(t.to_owned());
                        }
                    }
                }
            }
            if blocks.as_array().map(|a| a.is_empty()).unwrap_or(true) && said.is_empty() {
                continue;
            }
            m["text"] = Value::String(said.join("\n\n"));
        }
        final_messages.push(m);
    }
    let earlier = if limit > 0 && final_messages.len() > limit {
        final_messages.len() - limit
    } else {
        0
    };
    let shown = if earlier > 0 { final_messages.split_off(earlier) } else { final_messages };
    let model_id_hint = meta.get("model_id").and_then(Value::as_str).map(str::to_owned);
    meta.insert("context".into(), json!(context));
    json!({
        "messages": shown,
        "earlier": earlier,
        "context": context,
        "meta": Value::Object(meta),
        "controls": claude_controls(model_id_hint.as_deref()),
    })
}

#[allow(dead_code)]
fn parse_claude_line(value: &Value) -> Option<(String, String, Option<String>)> {
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    if kind != "user" && kind != "assistant" {
        return None;
    }
    if value.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
        return None;
    }
    let msg = value.get("message")?;
    let role = msg.get("role").and_then(Value::as_str).unwrap_or(if kind == "user" { "user" } else { "assistant" });
    let text = extract_content(msg.get("content")?);
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    if text.starts_with("<command-name>") || text.starts_with("<local-command-stdout>") {
        return None;
    }
    let ts = value.get("timestamp").and_then(Value::as_str).map(str::to_owned);
    Some((role.to_owned(), text.to_owned(), ts))
}

#[allow(dead_code)]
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

fn parse_codex_stream<I: Iterator<Item = String>>(lines: I, limit: usize) -> Value {
    let mut messages: Vec<Value> = Vec::new();
    let mut cur_idx: Option<usize> = None;
    let mut tools: HashMap<String, (usize, usize)> = HashMap::new();
    let mut meta = Map::new();
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(e) = serde_json::from_str::<Value>(trimmed) else { continue };
        let at = e.get("timestamp").and_then(Value::as_str).map(str::to_owned);
        let kind = e.get("type").and_then(Value::as_str).unwrap_or("");
        if let Some(cwd) = e.pointer("/payload/cwd").and_then(Value::as_str) {
            meta.insert("cwd".into(), Value::String(cwd.to_owned()));
        }
        if let Some(model) = e.pointer("/payload/model").and_then(Value::as_str) {
            meta.insert("model".into(), Value::String(model.to_owned()));
        }
        if let Some(version) = e.pointer("/payload/cli_version").and_then(Value::as_str) {
            meta.insert("version".into(), Value::String(version.to_owned()));
        }
        if kind == "response_item" {
            let payload = e.get("payload").cloned().unwrap_or(Value::Null);
            let ptype = payload.get("type").and_then(Value::as_str).unwrap_or("");
            if ptype == "function_call" {
                let name = payload.get("name").and_then(Value::as_str).unwrap_or("tool");
                let args_raw = payload.get("arguments").and_then(Value::as_str).unwrap_or("");
                let input = serde_json::from_str::<Value>(args_raw).unwrap_or_else(|_| json!({"input": args_raw}));
                let mut tool = build_tool(name, &input);
                let id = payload.get("call_id").and_then(Value::as_str).unwrap_or("").to_owned();
                tool["id"] = Value::String(id.clone());
                if cur_idx.is_none() {
                    messages.push(json!({"role":"assistant","at":at,"ts":at,"done":at,"text":"","blocks":[]}));
                    cur_idx = Some(messages.len() - 1);
                }
                let idx = cur_idx.unwrap();
                let block_index = messages[idx].get("blocks").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
                if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                    arr.push(tool);
                }
                if !id.is_empty() {
                    tools.insert(id, (idx, block_index));
                }
                continue;
            }
            if ptype == "function_call_output" {
                let id = payload.get("call_id").and_then(Value::as_str).unwrap_or("");
                let output = match payload.get("output") {
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => v.to_string(),
                    None => String::new(),
                };
                if let Some((mi, bi)) = tools.get(id).copied() {
                    if let Some(block) = messages.get_mut(mi).and_then(|m| m.get_mut("blocks")).and_then(Value::as_array_mut).and_then(|a| a.get_mut(bi)) {
                        block["result"] = Value::String(cut(&output));
                        block["pending"] = Value::Bool(false);
                    }
                }
                continue;
            }
            if ptype == "reasoning" {
                let mut chunks = Vec::new();
                if let Some(summary) = payload.get("summary").and_then(Value::as_array) {
                    for s in summary {
                        if let Some(t) = s.get("text").and_then(Value::as_str) {
                            chunks.push(t.to_owned());
                        }
                    }
                }
                let text = chunks.join("\n");
                if !text.trim().is_empty() {
                    if cur_idx.is_none() {
                        messages.push(json!({"role":"assistant","at":at,"ts":at,"done":at,"text":"","blocks":[]}));
                        cur_idx = Some(messages.len() - 1);
                    }
                    let idx = cur_idx.unwrap();
                    if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        arr.push(json!({"kind":"thinking","text":cut(text.trim())}));
                    }
                }
                continue;
            }
            if ptype == "message" {
                let role = payload.get("role").and_then(Value::as_str).unwrap_or("");
                if role != "user" && role != "assistant" {
                    continue;
                }
                let text = extract_content(payload.get("content").unwrap_or(&Value::Null));
                let text = text.trim();
                if text.is_empty() {
                    continue;
                }
                if role == "user" {
                    push_user_message(&mut messages, text, at.as_deref());
                    cur_idx = None;
                } else {
                    if cur_idx.is_none() {
                        messages.push(json!({"role":"assistant","at":at,"ts":at,"done":at,"text":"","blocks":[]}));
                        cur_idx = Some(messages.len() - 1);
                    }
                    let idx = cur_idx.unwrap();
                    if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        arr.push(json!({"kind":"text","text":text}));
                    }
                    if let Some(at) = at {
                        messages[idx]["done"] = Value::String(at);
                    }
                }
                continue;
            }
        }
        if kind == "event_msg" {
            let payload = e.get("payload").cloned().unwrap_or(Value::Null);
            let ptype = payload.get("type").and_then(Value::as_str).unwrap_or("");
            let (role, field) = match ptype {
                "user_message" => ("user", "message"),
                "agent_message" => ("assistant", "message"),
                _ => continue,
            };
            let text = payload.get(field).and_then(Value::as_str).unwrap_or("").trim();
            if text.is_empty() {
                continue;
            }
            if role == "user" {
                // Avoid duplicating the same prompt already read from response_item.
                let dup = messages.last().map(|m| {
                    m.get("role").and_then(Value::as_str) == Some("user")
                        && m.get("text").and_then(Value::as_str) == Some(text)
                }).unwrap_or(false);
                if !dup {
                    push_user_message(&mut messages, text, at.as_deref());
                    cur_idx = None;
                }
            } else {
                let dup = messages.last().and_then(|m| m.get("blocks")).and_then(Value::as_array).and_then(|a| a.last()).map(|b| {
                    b.get("kind").and_then(Value::as_str) == Some("text")
                        && b.get("text").and_then(Value::as_str) == Some(text)
                }).unwrap_or(false);
                if dup {
                    continue;
                }
                if cur_idx.is_none() {
                    messages.push(json!({"role":"assistant","at":at,"ts":at,"done":at,"text":"","blocks":[]}));
                    cur_idx = Some(messages.len() - 1);
                }
                let idx = cur_idx.unwrap();
                if let Some(arr) = messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                    arr.push(json!({"kind":"text","text":text}));
                }
                if let Some(at) = at {
                    messages[idx]["done"] = Value::String(at);
                }
            }
        }
    }
    let mut final_messages = Vec::new();
    for mut m in messages {
        if m.get("role").and_then(Value::as_str) == Some("assistant") {
            let blocks = m.get("blocks").cloned().unwrap_or_else(|| json!([]));
            let mut said = Vec::new();
            if let Some(arr) = blocks.as_array() {
                for b in arr {
                    if b.get("kind").and_then(Value::as_str) == Some("text") {
                        if let Some(t) = b.get("text").and_then(Value::as_str) {
                            said.push(t.to_owned());
                        }
                    }
                }
            }
            if blocks.as_array().map(|a| a.is_empty()).unwrap_or(true) && said.is_empty() {
                continue;
            }
            m["text"] = Value::String(said.join("\n\n"));
        }
        final_messages.push(m);
    }
    let earlier = if limit > 0 && final_messages.len() > limit { final_messages.len() - limit } else { 0 };
    let shown = if earlier > 0 { final_messages.split_off(earlier) } else { final_messages };
    meta.insert("context".into(), json!(0));
    json!({
        "messages": shown,
        "earlier": earlier,
        "context": 0,
        "meta": Value::Object(meta),
        "controls": Value::Null,
    })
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

fn parse_generic_text(text: &str) -> Vec<Value> {
    let mut messages: Vec<Value> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else { continue };
        if let Some((role, content, ts)) = parse_generic_line(&value) {
            if let Some(prev) = messages.last() {
                if prev.get("role").and_then(Value::as_str) == Some(role.as_str())
                    && prev.get("text").and_then(Value::as_str) == Some(content.as_str())
                {
                    continue;
                }
            }
            let blocks = vec![json!({"kind":"text","text":content})];
            messages.push(json!({"role":role, "text":content, "ts":ts, "at":ts, "blocks":blocks}));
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

fn read_rich_file(path: &Path, source: &str, limit: usize) -> Value {
    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let Ok(file) = fs::File::open(path) else {
        return json!(EMPTY_RESPONSE);
    };
    let lines = BufReader::new(file).lines().map_while(Result::ok);
    let mut parsed = match source {
        "claude" => parse_claude_stream(lines, limit),
        "codex" => parse_codex_stream(lines, limit),
        _ => {
            let text: String = lines.collect::<Vec<_>>().join("\n");
            let mut msgs = parse_generic_text(&text);
            let earlier = if limit > 0 && msgs.len() > limit { msgs.len() - limit } else { 0 };
            let shown = if earlier > 0 { msgs.split_off(earlier) } else { msgs };
            json!({"messages": shown, "earlier": earlier, "context": 0, "meta": {}, "controls": null})
        }
    };
    parsed["ok"] = Value::Bool(true);
    parsed["source"] = Value::String(source.to_owned());
    parsed["harness"] = Value::String(if source == "claude" { "claude-code".into() } else if source == "codex" { "codex".into() } else { "generic".into() });
    parsed["path"] = Value::String(path.display().to_string());
    parsed["size"] = json!(size);
    parsed
}

const EMPTY_RESPONSE: &str = r#"{"ok":false,"messages":[],"earlier":0,"context":0,"meta":{},"controls":null}"#;

/// Returns `{ ok, source, path, messages, meta, controls, context, earlier }`
/// for an agent kind + session id.
pub fn read_session(kind: &str, id: &str, cwd: &str, limit: usize) -> Value {
    let kind = kind.to_ascii_lowercase();
    let path_hint = if kind == "path" || id.starts_with('/') {
        Some(PathBuf::from(id))
    } else {
        None
    };

    let (source, path): (&str, Option<PathBuf>) = if let Some(path) = path_hint {
        let source = if kind.contains("codex") {
            "codex"
        } else if kind.contains("claude") {
            "claude"
        } else {
            "generic"
        };
        (source, Some(path))
    } else if kind.contains("codex") || kind == "omp" || kind == "omp-agent" {
        ("codex", pick_file(&codex_root(), id, cwd))
    } else if kind.contains("claude") {
        let found = if id.trim().is_empty() {
            pick_latest_for_cwd(&claude_root(), cwd)
        } else {
            pick_file(&claude_root(), id, cwd)
        };
        ("claude", found)
    } else if kind.is_empty() {
        let claude = pick_file(&claude_root(), id, cwd);
        if claude.is_some() {
            ("claude", claude)
        } else {
            ("codex", pick_file(&codex_root(), id, cwd))
        }
    } else {
        let claude = pick_file(&claude_root(), id, cwd);
        if claude.is_some() {
            ("claude", claude)
        } else {
            let codex = pick_file(&codex_root(), id, cwd);
            if codex.is_some() {
                ("codex", codex)
            } else {
                ("generic", None)
            }
        }
    };

    let Some(path) = path else {
        return json!({
            "ok": false,
            "source": source,
            "harness": source,
            "error": "No local session file found for this agent yet",
            "messages": [],
            "earlier": 0,
            "context": 0,
            "meta": {},
            "controls": null,
        });
    };
    if !path.exists() {
        return json!({
            "ok": false,
            "source": source,
            "harness": source,
            "path": path.display().to_string(),
            "error": "Session file does not exist",
            "messages": [],
            "earlier": 0,
            "context": 0,
            "meta": {},
            "controls": null,
        });
    }
    read_rich_file(&path, source, limit)
}

// ---- slash commands / @ project files ----------------------------------------

const CLAUDE_BUILTINS: &[(&str, &str, &str)] = &[
    ("add-dir", "Add a working directory", "<path>"),
    ("agents", "Manage agent configurations", ""),
    ("btw", "Ask a side question without interrupting", "<question>"),
    ("clear", "Start a new conversation", ""),
    ("compact", "Summarise the conversation to free context", "[instructions]"),
    ("config", "Open settings", ""),
    ("context", "Show what fills the context", ""),
    ("cost", "Show this session's cost", ""),
    ("doctor", "Check the installation", ""),
    ("effort", "Set the reasoning effort", "[low|medium|high|xhigh|max|auto]"),
    ("export", "Export the conversation", "[file]"),
    ("help", "Show help", ""),
    ("hooks", "Manage hooks", ""),
    ("init", "Write a CLAUDE.md for this project", ""),
    ("login", "Sign in", ""),
    ("logout", "Sign out", ""),
    ("mcp", "Manage MCP servers", "[list|add|remove]"),
    ("memory", "Edit memory files", ""),
    ("model", "Choose the model", "[model]"),
    ("permissions", "Manage tool permissions", ""),
    ("plugin", "Manage plugins", ""),
    ("release-notes", "What's new", ""),
    ("resume", "Resume an earlier conversation", "[session]"),
    ("review", "Review a pull request", "[PR]"),
    ("rewind", "Go back to an earlier point", ""),
    ("security-review", "Review the pending changes for security", ""),
    ("status", "Show version, model and account", ""),
    ("statusline", "Set up the status line", ""),
    ("todos", "Show the to-do list", ""),
    ("usage", "Show plan usage limits", ""),
    ("vim", "Toggle vim editing", ""),
];

fn front_matter(path: &Path) -> (String, String, String) {
    let text = fs::read_to_string(path).unwrap_or_default();
    let head: String = text.chars().take(6000).collect();
    let mut name = String::new();
    let mut description = String::new();
    let mut args = String::new();
    let mut lines = head.lines();
    if lines.next().map(|l| l.trim() == "---").unwrap_or(false) {
        for line in lines.by_ref() {
            if line.trim() == "---" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                let key = k.trim();
                let val = v.trim().trim_matches(|c| c == '"' || c == '\'');
                if key == "name" && !val.is_empty() {
                    name = val.to_owned();
                } else if key == "description" && !val.is_empty() {
                    description = val.to_owned();
                } else if (key == "argument-hint" || key == "args") && !val.is_empty() {
                    args = val.to_owned();
                }
            }
        }
        let body: String = lines.collect::<Vec<_>>().join("\n");
        if description.is_empty() {
            if let Some(line) = body.lines().find(|l| !l.trim().is_empty()) {
                description = line.trim_start_matches('#').trim().chars().take(140).collect();
            }
        }
    } else {
        if let Some(line) = head.lines().find(|l| !l.trim().is_empty()) {
            description = line.trim_start_matches('#').trim().chars().take(140).collect();
        }
    }
    (name, description, args)
}

fn walk_markdown(dir: &Path, out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 5 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for path in paths {
        if path.is_dir() {
            walk_markdown(&path, out, depth + 1);
        } else if path.extension().and_then(|e| e.to_str()).map(|e| e == "md").unwrap_or(false) {
            out.push(path);
        }
    }
}

fn scan_claude_commands(root: &Path, source: &str, prefix: &str, out: &mut Vec<Value>, seen: &mut std::collections::HashSet<String>) {
    let cmds = root.join("commands");
    if cmds.is_dir() {
        let mut files = Vec::new();
        walk_markdown(&cmds, &mut files, 0);
        for path in files {
            let rel = path.strip_prefix(&cmds).unwrap_or(&path);
            let name = rel.with_extension("").to_string_lossy().replace(['/', '\\'], ":");
            let full = format!("{prefix}{name}");
            if seen.contains(&full) {
                continue;
            }
            let (_, desc, args) = front_matter(&path);
            seen.insert(full.clone());
            out.push(json!({
                "name": full,
                "description": desc.chars().take(160).collect::<String>(),
                "args": args.chars().take(120).collect::<String>(),
                "source": source,
                "kind": "command",
            }));
        }
    }
    let skills = root.join("skills");
    if skills.is_dir() {
        if let Ok(entries) = fs::read_dir(&skills) {
            let mut dirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
            dirs.sort();
            for dir in dirs {
                let md = dir.join("SKILL.md");
                if md.is_file() {
                    let (fm_name, desc, args) = front_matter(&md);
                    let base = fm_name;
                    let name = if base.is_empty() {
                        dir.file_name().and_then(|n| n.to_str()).unwrap_or("skill").to_owned()
                    } else {
                        base
                    };
                    let full = format!("{prefix}{name}");
                    if seen.contains(&full) {
                        continue;
                    }
                    seen.insert(full.clone());
                    out.push(json!({
                        "name": full,
                        "description": desc.chars().take(160).collect::<String>(),
                        "args": args.chars().take(120).collect::<String>(),
                        "source": source,
                        "kind": "skill",
                    }));
                }
            }
        }
    }
}

/// Lists slash commands for an agent kind + working directory.
pub fn chat_commands(kind: &str, cwd: &str) -> Value {
    let kind = kind.to_ascii_lowercase();
    let mut out: Vec<Value> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    if kind.is_empty() || kind.contains("claude") {
        if !cwd.trim().is_empty() {
            scan_claude_commands(&Path::new(cwd).join(".claude"), "project", "", &mut out, &mut seen);
        }
        scan_claude_commands(&home_dir().join(".claude"), "personal", "", &mut out, &mut seen);
        let home = home_dir().join(".claude");
        if let Ok(settings_text) = fs::read_to_string(home.join("settings.json")) {
            if let Ok(settings) = serde_json::from_str::<Value>(&settings_text) {
                let enabled: Vec<String> = settings
                    .get("enabledPlugins")
                    .and_then(Value::as_object)
                    .map(|m| m.iter().filter(|(_, v)| v.as_bool().unwrap_or(false)).map(|(k, _)| k.clone()).collect())
                    .unwrap_or_default();
                if let Ok(installed_text) = fs::read_to_string(home.join("plugins").join("installed_plugins.json")) {
                    if let Ok(installed) = serde_json::from_str::<Value>(&installed_text) {
                        if let Some(plugins) = installed.get("plugins").and_then(Value::as_object) {
                            for pid in enabled {
                                let short = pid.split('@').next().unwrap_or(&pid).to_owned();
                                if let Some(installs) = plugins.get(&pid).and_then(Value::as_array) {
                                    if let Some(path) = installs.last().and_then(|v| v.get("installPath")).and_then(Value::as_str) {
                                        scan_claude_commands(Path::new(path), "plugin", &format!("{short}:"), &mut out, &mut seen);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        for (name, desc, args) in CLAUDE_BUILTINS {
            if seen.contains(*name) {
                continue;
            }
            seen.insert((*name).to_owned());
            out.push(json!({
                "name": name,
                "description": desc,
                "args": args,
                "source": "built-in",
                "kind": "builtin",
            }));
        }
    } else if kind.contains("codex") {
        for (name, desc, args) in [
            ("model", "Choose the model and effort", "[model]"),
            ("approvals", "Choose what needs approval", "[suggest|auto-edit|full-auto]"),
            ("new", "Start a new conversation", ""),
            ("compact", "Summarise the conversation", ""),
            ("diff", "Show the current diff", ""),
            ("status", "Show session status", ""),
            ("review", "Review the current changes", ""),
            ("init", "Create an AGENTS.md", ""),
        ] {
            out.push(json!({
                "name": name,
                "description": desc,
                "args": args,
                "source": "built-in",
                "kind": "builtin",
            }));
        }
    }
    json!({"ok": true, "commands": out})
}

fn walk_project_files(dir: &Path, cwd: &Path, out: &mut Vec<String>, cap: usize, depth: usize) {
    if depth > 8 || out.len() >= cap {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for path in paths {
        if out.len() >= cap {
            break;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if path.is_dir() {
            if matches!(name, ".git" | "node_modules" | ".venv" | "venv" | "__pycache__" | "dist" | "build" | ".next" | "target" | "Library") || name.starts_with('.') {
                continue;
            }
            walk_project_files(&path, cwd, out, cap, depth + 1);
        } else if let Ok(rel) = path.strip_prefix(cwd) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Lists files in a project folder for `@` mentions (git ls-files, else walk).
pub fn project_files(cwd: &str) -> Value {
    if cwd.trim().is_empty() || !Path::new(cwd).is_dir() {
        return json!({"ok": true, "files": []});
    }
    let cap = 5000usize;
    let output = Command::new("git")
        .args(["-C", cwd, "ls-files", "--cached", "--others", "--exclude-standard"])
        .output();
    if let Ok(out) = output {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            let files: Vec<String> = text.lines().filter(|l| !l.trim().is_empty()).take(cap).map(str::to_owned).collect();
            if !files.is_empty() {
                return json!({"ok": true, "files": files});
            }
        }
    }
    let mut files = Vec::new();
    walk_project_files(Path::new(cwd), Path::new(cwd), &mut files, cap, 0);
    json!({"ok": true, "files": files})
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

    #[test]
    fn rich_claude_parses_tools_thinking_and_result() {
        let lines = vec![
            json!({"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"Fix the failing test"}}).to_string(),
            json!({"type":"assistant","timestamp":"2026-01-01T00:00:01Z","message":{"role":"assistant","model":"claude-sonnet-4-5-20250929","usage":{"input_tokens":100,"cache_read_input_tokens":900},"content":[{"type":"thinking","thinking":"Let me check the file."},{"type":"text","text":"I'll read the test first."},{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"/tmp/a.rs"}}]}}).to_string(),
            json!({"type":"user","timestamp":"2026-01-01T00:00:02Z","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"t1","content":"fn main() {}"}]}}).to_string(),
            json!({"type":"assistant","timestamp":"2026-01-01T00:00:03Z","message":{"role":"assistant","model":"claude-sonnet-4-5-20250929","content":[{"type":"text","text":"The test looks fine now."}]}}).to_string(),
        ];
        let parsed = parse_claude_stream(lines.into_iter(), 50);
        assert_eq!(parsed["context"], 1000);
        assert_eq!(parsed["meta"]["model"], "Sonnet 4.5");
        let msgs = parsed["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 2);
        let blocks = msgs[1]["blocks"].as_array().unwrap();
        assert_eq!(blocks[0]["kind"], "thinking");
        assert_eq!(blocks[1]["kind"], "text");
        assert_eq!(blocks[2]["kind"], "tool");
        assert_eq!(blocks[2]["title"], "Read a.rs");
        assert_eq!(blocks[2]["result"], "fn main() {}");
        assert_eq!(blocks[2]["pending"], false);
        assert_eq!(blocks[3]["kind"], "text");
        assert_eq!(msgs[1]["text"], "I'll read the test first.\n\nThe test looks fine now.");
    }

    #[test]
    fn lists_claude_commands_and_project_files() {
        let cmds = chat_commands("claude", "/tmp/ons-no-such-project");
        let names: Vec<&str> = cmds["commands"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|c| c.get("name").and_then(Value::as_str))
            .collect();
        assert!(names.contains(&"model"));
        assert!(names.contains(&"compact"));
        let model_cmd = cmds["commands"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c.get("name").and_then(Value::as_str) == Some("model"))
            .unwrap();
        assert_eq!(model_cmd["args"], "[model]");
        assert_eq!(model_cmd["kind"], "builtin");
        let files = project_files(".");
        assert_eq!(files["ok"], true);
        let list: Vec<&str> = files["files"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(list.iter().any(|f| f.ends_with("Cargo.toml") || f.ends_with("src/session.rs")));
    }

    #[test]
    fn rich_claude_maps_edit_to_diff_file_card() {
        let lines = vec![
            json!({"type":"assistant","timestamp":"2026-01-01T00:00:01Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"e1","name":"Edit","input":{"file_path":"/tmp/app.ts","old_string":"let a = 1;","new_string":"let a = 2;"}}]}}).to_string(),
        ];
        let parsed = parse_claude_stream(lines.into_iter(), 50);
        let block = &parsed["messages"][0]["blocks"][0];
        assert_eq!(block["title"], "Edited app.ts");
        assert_eq!(block["file"]["kind"], "code");
        assert_eq!(block["file"]["lang"], "typescript");
        assert!(block["file"]["diff"].as_str().unwrap().contains("- let a = 1;"));
        assert!(block["file"]["diff"].as_str().unwrap().contains("+ let a = 2;"));
    }
}
