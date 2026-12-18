//! Reads coding agents' own local session files (Claude Code, Codex, and a
//! generic JSONL fallback) into a rich chat shape: text/thinking/tool blocks,
//! plain-language tool cards, file diffs, session metadata and controls.
//! Also lists slash commands and project files for the Chat composer.

use std::{
    collections::HashMap,
    env, fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock, atomic::{AtomicU64, Ordering}},
    time::{Duration, SystemTime},
};

use base64::Engine as _;
use serde_json::{Map, Value, json};
use sha1::{Digest, Sha1};

use crate::herdr::home_dir;
use crate::store::config_dir;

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


// ---- media (images) -----------------------------------------------------------

fn media_dir() -> PathBuf {
    config_dir().join("media")
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        _ => "application/octet-stream",
    }
}

fn ext_for_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().split(';').next().unwrap_or("").trim() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/bmp" => "bmp",
        _ => "png",
    }
}

fn image_dims(data: &[u8], ext: &str) -> (u32, u32) {
    if data.len() >= 24 && &data[..8] == b"\x89PNG\r\n\x1a\n" {
        let w = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
        let h = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
        return (w, h);
    }
    if data.len() >= 10 && (&data[..6] == b"GIF87a" || &data[..6] == b"GIF89a") {
        let w = u16::from_le_bytes([data[6], data[7]]) as u32;
        let h = u16::from_le_bytes([data[8], data[9]]) as u32;
        return (w, h);
    }
    if data.len() >= 30 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" && &data[12..16] == b"VP8X" {
        let w = 1 + (data[24] as u32 | ((data[25] as u32) << 8) | ((data[26] as u32) << 16));
        let h = 1 + (data[27] as u32 | ((data[28] as u32) << 8) | ((data[29] as u32) << 16));
        return (w, h);
    }
    if data.len() > 4 && data[0] == 0xFF && data[1] == 0xD8 {
        let mut i = 2usize;
        while i + 9 < data.len() {
            if data[i] != 0xFF {
                i += 1;
                continue;
            }
            let mark = data[i + 1];
            if (mark == 0xC0 || mark == 0xC1 || mark == 0xC2) && i + 9 <= data.len() {
                let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                return (w, h);
            }
            if i + 4 > data.len() {
                break;
            }
            let size = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
            if size < 2 {
                break;
            }
            i += 2 + size;
        }
    }
    if ext.eq_ignore_ascii_case("svg") {
        let head = String::from_utf8_lossy(&data[..data.len().min(3000)]).to_string();
        let attr = |name: &str| -> Option<f64> {
            let needle = format!("{name}=\"");
            let start = head.find(&needle)? + needle.len();
            let end = head[start..].find('"')? + start;
            head[start..end].trim().parse::<f64>().ok()
        };
        if let (Some(w), Some(h)) = (attr("width"), attr("height")) {
            return (w.round() as u32, h.round() as u32);
        }
        if let Some(pos) = head.find("viewBox=\"") {
            let start = pos + 9;
            if let Some(end) = head[start..].find('"') {
                let parts: Vec<f64> = head[start..start + end]
                    .split(|c: char| c == ' ' || c == ',')
                    .filter_map(|x| x.trim().parse::<f64>().ok())
                    .collect();
                if parts.len() == 4 {
                    return (parts[2].round() as u32, parts[3].round() as u32);
                }
            }
        }
    }
    (0, 0)
}

fn prune_media(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let cutoff = SystemTime::now() - Duration::from_secs(7 * 86400);
    for entry in entries.flatten() {
        let path = entry.path();
        if !is_image(&path.to_string_lossy()) {
            continue;
        }
        let old = entry.metadata().and_then(|m| m.modified()).map(|m| m < cutoff).unwrap_or(false);
        if old {
            let _ = fs::remove_file(path);
        }
    }
}

fn save_image_bytes(data: &[u8], ext: &str, mime: &str) -> Option<Value> {
    if data.is_empty() || data.len() > 15_000_000 || !is_image(&format!("x.{ext}")) {
        return None;
    }
    let dir = media_dir();
    fs::create_dir_all(&dir).ok()?;
    let hash = hex::encode(Sha1::digest(data));
    let name = format!("{}.{}", &hash[..20], ext);
    let path = dir.join(&name);
    if !path.exists() {
        let tmp = dir.join(format!("{name}.tmp"));
        fs::write(&tmp, data).ok()?;
        fs::rename(&tmp, &path).ok()?;
        prune_media(&dir);
    }
    let (w, h) = image_dims(data, ext);
    Some(json!({
        "src": format!("file://{}", path.display()),
        "path": path.display().to_string(),
        "name": name,
        "mime": mime,
        "bytes": data.len(),
        "w": w,
        "h": h,
    }))
}

fn save_image_base64(data_b64: &str, media_type: &str) -> Option<Value> {
    let ext = ext_for_mime(media_type);
    let mime = mime_for_ext(ext);
    let data = base64::engine::general_purpose::STANDARD.decode(data_b64.as_bytes()).ok()?;
    save_image_bytes(&data, ext, mime)
}

fn block_image(block: &Value) -> Option<Value> {
    if block.get("type").and_then(Value::as_str) != Some("image") {
        return None;
    }
    let source = block.get("source")?;
    match source.get("type").and_then(Value::as_str).unwrap_or("") {
        "base64" => {
            let media = source.get("media_type").and_then(Value::as_str).unwrap_or("image/png");
            let data = source.get("data").and_then(Value::as_str)?;
            save_image_base64(data, media)
        }
        "url" => {
            let url = source.get("url").and_then(Value::as_str)?;
            let mime = if url.starts_with("data:") {
                url.trim_start_matches("data:").split(';').next().unwrap_or("image/png").to_owned()
            } else {
                "image/*".to_owned()
            };
            Some(json!({"src": url, "path": url, "mime": mime, "w": 0, "h": 0}))
        }
        _ => None,
    }
}

fn extract_prompt_content(content: &Value) -> (String, Vec<Value>) {
    match content {
        Value::String(s) => (s.clone(), Vec::new()),
        Value::Array(parts) => {
            let mut chunks = Vec::new();
            let mut images = Vec::new();
            for part in parts {
                if let Some(text) = part.get("text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("input_text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("output_text").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(text) = part.get("content").and_then(Value::as_str) {
                    chunks.push(text.to_owned());
                } else if let Some(img) = block_image(part) {
                    images.push(img);
                }
            }
            (chunks.join("\n"), images)
        }
        _ => (String::new(), Vec::new()),
    }
}

fn result_images(content: &Value) -> Vec<Value> {
    let mut images = Vec::new();
    if let Some(arr) = content.as_array() {
        for b in arr {
            if let Some(img) = block_image(b) {
                images.push(img);
            }
        }
    }
    images
}

/// Reads a local image and returns it as a data URI for remote clients.
pub fn media_data_url(raw_path: &str) -> Value {
    let path = raw_path.strip_prefix("file://").unwrap_or(raw_path);
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp") {
        return json!({"ok": false, "error": "not an image file"});
    }
    let Ok(meta) = fs::metadata(path) else {
        return json!({"ok": false, "error": "image file not found"});
    };
    if meta.len() > 10_000_000 {
        return json!({"ok": false, "error": "image too large"});
    }
    let Ok(data) = fs::read(path) else {
        return json!({"ok": false, "error": "could not read image"});
    };
    let mime = mime_for_ext(&ext);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
    let (w, h) = image_dims(&data, &ext);
    json!({
        "ok": true,
        "dataUri": format!("data:{mime};base64,{b64}"),
        "mime": mime,
        "bytes": data.len(),
        "w": w,
        "h": h,
    })
}

fn file_card(path: &str, text: Option<&str>, diff: Option<&str>) -> Value {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let kind = kind_for(path);
    let lines = text.map(|t| {
        let count = t.matches('\n').count();
        if t.is_empty() || t.ends_with('\n') { count } else { count + 1 }
    });
    let mut card = json!({
        "path": path,
        "name": base_name(path),
        "kind": kind,
        "lang": lang_for(path),
        "ext": ext,
        "lines": lines,
        "text": text.map(|t| cut_chars(t, 20000)),
        "diff": diff.map(|d| cut_chars(d, 12000)),
    });
    if kind == "image" {
        if let Some(text) = text {
            if ext == "svg" {
                if let Some(img) = save_image_bytes(text.as_bytes(), "svg", "image/svg+xml") {
                    card["image"] = img;
                }
            }
        } else if let Ok(meta) = fs::metadata(path) {
            if meta.is_file() && meta.len() <= 15_000_000 {
                if let Ok(data) = fs::read(path) {
                    let normalized_ext = if ext == "jpeg" { "jpg" } else { ext.as_str() };
                    if let Some(img) = save_image_bytes(&data, normalized_ext, mime_for_ext(normalized_ext)) {
                        card["image"] = img;
                    }
                }
            }
        }
    }
    card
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

pub(crate) fn strip_ansi(text: &str) -> String {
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

fn catalog_from_model_picker(settings: &Value) -> Option<Value> {
    let options = settings
        .pointer("/modelPicker/options")
        .and_then(Value::as_array)?;
    let mut models = Map::new();
    let mut order: Vec<String> = Vec::new();
    for opt in options {
        let Some(id) = opt.get("model").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if models.contains_key(id) {
            continue;
        }
        let name = opt
            .get("label")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(id);
        let description = opt.get("description").and_then(Value::as_str).unwrap_or("");
        models.insert(
            id.to_owned(),
            json!({
                "id": id,
                "name": name,
                "description": description,
                "section": "main",
                "effort_levels": Value::Null,
            }),
        );
        order.push(id.to_owned());
    }
    if order.is_empty() {
        return None;
    }
    Some(json!({
        "models": Value::Object(models),
        "order": order,
        "aliases": {},
        "picker": true,
    }))
}

fn claude_catalog() -> Value {
    let home = home_dir().join(".claude");
    let picker = fs::read_to_string(home.join("settings.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|settings| catalog_from_model_picker(&settings));

    let cache_root = home.join("cache").join("model-catalog");
    let mut best: Option<(f64, Value)> = None;
    for dir in [cache_root] {
        if let Ok(entries) = fs::read_dir(&dir) {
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
    let picker_mode = picker.is_some();
    if let Some(picked) = picker {
        if let Some(models) = picked.get("models").and_then(Value::as_object) {
            for (id, entry) in models {
                let mut entry = entry.clone();
                if let Some(old) = model_map.get(id) {
                    if let Some(levels) = old.get("effort_levels").filter(|v| !v.is_null()) {
                        entry["effort_levels"] = levels.clone();
                    }
                }
                model_map.insert(id.clone(), entry);
            }
        }
        order = picked
            .get("order")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(Value::as_str).map(str::to_owned).collect())
            .unwrap_or_default();
    }
    json!({
        "models": Value::Object(model_map),
        "order": order,
        "aliases": Value::Object(aliases),
        "picker": picker_mode,
    })
}

fn model_id(m: &str, catalog: &Value) -> Option<String> {
    let trimmed = m.trim();
    if trimmed.is_empty() || trimmed.starts_with('<') {
        return None;
    }
    if catalog.pointer("/models").and_then(|v| v.get(trimmed)).is_some() {
        return Some(trimmed.to_owned());
    }
    let mut id = trimmed.to_owned();
    if id.to_ascii_lowercase().ends_with("[1m]") {
        id.truncate(id.len() - 4);
    }
    if catalog.pointer("/models").and_then(|v| v.get(&id)).is_some() {
        return Some(id);
    }
    let lower = id.to_ascii_lowercase();
    if let Some(alias) = catalog.pointer("/aliases").and_then(|v| v.get(&lower)).and_then(Value::as_str) {
        return Some(alias.to_owned());
    }
    Some(id)
}

fn model_name(m: &str, catalog: &Value) -> Option<String> {
    let trimmed = m.trim();
    if let Some(name) = catalog.pointer("/models").and_then(|v| v.get(trimmed)).and_then(|v| v.get("name")).and_then(Value::as_str) {
        return Some(name.to_owned());
    }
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
    claude_controls_from(&cat, model_id_hint)
}

fn claude_controls_from(cat: &Value, model_id_hint: Option<&str>) -> Value {
    let cat = cat;
    let alias_rev: HashMap<String, String> = cat
        .get("aliases")
        .and_then(Value::as_object)
        .map(|m| m.iter().filter_map(|(k, v)| Some((v.as_str()?.to_owned(), k.clone()))).collect())
        .unwrap_or_default();
    let mut models: Vec<Value> = Vec::new();
    if cat.get("picker").and_then(Value::as_bool) != Some(true) {
        models.push(json!({
            "value": "default",
            "label": "Default (recommended)",
            "description": "Best for everyday, complex tasks",
            "more": false,
        }));
    }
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
        let old = if !s_field(e, "old_string").is_empty() { s_field(e, "old_string") } else { s_field(e, "oldText") };
        let new = if !s_field(e, "new_string").is_empty() { s_field(e, "new_string") } else { s_field(e, "newText") };
        for line in old.split('\n') {
            out.push(format!("- {line}"));
        }
        for line in new.split('\n') {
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
    let path = if !s_field(input, "file_path").is_empty() { s_field(input, "file_path") } else { s_field(input, "path") };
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
    push_user_message_with_images(messages, text, at, Vec::new());
}

fn push_user_message_with_images(messages: &mut Vec<Value>, text: &str, at: Option<&str>, images: Vec<Value>) {
    let blocks = vec![json!({"kind": "text", "text": text})];
    let mut message = json!({
        "role": "user",
        "at": at,
        "ts": at,
        "text": text,
        "blocks": blocks,
    });
    if !images.is_empty() {
        message["images"] = Value::Array(images);
    }
    messages.push(message);
}

#[derive(Default)]
struct ClaudeState {
    messages: Vec<Value>,
    cur_idx: Option<usize>,
    tools: HashMap<String, (usize, usize)>,
    meta: Map<String, Value>,
    context: u64,
}

impl ClaudeState {
    fn new() -> Self {
        Self::default()
    }

    fn handle_local_command(&mut self, content: &str, at: Option<&str>) {
        parse_local_meta(content, &mut self.meta);
        if content.contains("<command-name>") {
            if let Some(slash) = slash_from_wrapper(content) {
                let duplicate = self
                    .messages
                    .last()
                    .and_then(|m| m.get("text").and_then(Value::as_str))
                    == Some(slash.as_str());
                if !duplicate {
                    push_user_message(&mut self.messages, &slash, at);
                    self.cur_idx = None;
                }
            }
        }
        if content.contains("<local-command-stdout>") {
            let text = strip_ansi(&strip_tags(content)).trim().to_owned();
            if !text.is_empty() {
                let duplicate = self
                    .messages
                    .last()
                    .map(|m| m.get("role").and_then(Value::as_str) == Some("assistant")
                        && m.get("text").and_then(Value::as_str) == Some(text.as_str()))
                    .unwrap_or(false);
                if !duplicate {
                    self.messages.push(json!({
                        "role": "assistant",
                        "at": at,
                        "ts": at,
                        "done": at,
                        "text": text,
                        "blocks": [{"kind": "text", "text": text}],
                    }));
                    self.cur_idx = None;
                }
            }
        }
    }

    fn ensure_cur(&mut self, at: Option<&str>) -> usize {
        if self.cur_idx.is_none() {
            self.messages.push(json!({
                "role": "assistant",
                "at": at,
                "ts": at,
                "done": at,
                "text": "",
                "blocks": [],
            }));
            self.cur_idx = Some(self.messages.len() - 1);
        }
        let idx = self.cur_idx.unwrap();
        if let Some(at) = at {
            self.messages[idx]["done"] = Value::String(at.to_owned());
        }
        idx
    }

    fn feed_line(&mut self, line: &str, cat: &Value) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        let Ok(e) = serde_json::from_str::<Value>(trimmed) else { return };
        if e.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
            return;
        }
        let kind = e.get("type").and_then(Value::as_str).unwrap_or("");
        let at = e.get("timestamp").and_then(Value::as_str).map(str::to_owned);
        if kind == "system" && e.get("subtype").and_then(Value::as_str) == Some("compact_boundary") {
            self.messages.push(json!({
                "role": "assistant",
                "at": at,
                "ts": at,
                "done": at,
                "text": "",
                "blocks": [{"kind": "note", "text": "Conversation compacted"}],
            }));
            self.cur_idx = None;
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
                self.meta.insert("mode".into(), Value::String(label.to_owned()));
            }
        }
        if kind == "ai-title" {
            if let Some(title) = e.get("aiTitle").and_then(Value::as_str) {
                self.meta.insert("title".into(), Value::String(title.to_owned()));
            }
        }
        if let Some(cwd) = e.get("cwd").and_then(Value::as_str) {
            self.meta.insert("cwd".into(), Value::String(cwd.to_owned()));
        }
        if let Some(branch) = e.get("gitBranch").and_then(Value::as_str) {
            self.meta.insert("branch".into(), Value::String(branch.to_owned()));
        }
        if let Some(version) = e.get("version").and_then(Value::as_str) {
            self.meta.insert("version".into(), Value::String(version.to_owned()));
        }
        if kind == "attachment" {
            let attachment = e.get("attachment").cloned().unwrap_or(Value::Null);
            let origin_kind = attachment.pointer("/origin/kind").and_then(Value::as_str).unwrap_or("human");
            if attachment.get("type").and_then(Value::as_str) == Some("queued_command") && origin_kind == "human" {
                if let Some(prompt) = attachment.get("prompt").and_then(Value::as_str) {
                    let text = normalize_user_text(prompt);
                    if !text.is_empty() {
                        push_user_message(&mut self.messages, &text, at.as_deref());
                        self.cur_idx = None;
                    }
                }
            }
            return;
        }
        if kind == "system" && e.get("subtype").and_then(Value::as_str) == Some("local_command") {
            if let Some(out) = e.get("content").and_then(Value::as_str) {
                self.handle_local_command(out, at.as_deref());
            }
            return;
        }
        if kind == "user" {
            let msg = e.get("message").cloned().unwrap_or(Value::Null);
            let content = msg.get("content").cloned().unwrap_or(Value::Null);
            if content.is_string() && content.as_str().unwrap_or("").contains("local-command-stdout") {
                self.handle_local_command(content.as_str().unwrap_or(""), at.as_deref());
            }
            if e.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
                return;
            }
            if has_block_type(&content, "tool_result") {
                if let Some(arr) = content.as_array() {
                    for b in arr {
                        if b.get("type").and_then(Value::as_str) != Some("tool_result") {
                            continue;
                        }
                        let Some(id) = b.get("tool_use_id").and_then(Value::as_str) else { continue };
                        if let Some((mi, bi)) = self.tools.get(id).copied() {
                            let result = cut(tool_result_text(b.get("content").unwrap_or(&Value::Null)).trim());
                            let images = result_images(b.get("content").unwrap_or(&Value::Null));
                            if let Some(block) = self.messages.get_mut(mi).and_then(|m| m.get_mut("blocks")).and_then(Value::as_array_mut).and_then(|a| a.get_mut(bi)) {
                                block["result"] = Value::String(result);
                                block["error"] = Value::Bool(b.get("is_error").and_then(Value::as_bool).unwrap_or(false));
                                block["pending"] = Value::Bool(false);
                                if !images.is_empty() {
                                    block["images"] = Value::Array(images);
                                }
                            }
                        }
                    }
                }
                if let Some(idx) = self.cur_idx {
                    if let Some(at) = at {
                        self.messages[idx]["done"] = Value::String(at);
                    }
                }
                return;
            }
            if content.is_string() && content.as_str().unwrap_or("").contains("local-command-stdout") {
                return;
            }
            let (raw_text, prompt_images) = extract_prompt_content(&content);
            if raw_text.trim().is_empty() && prompt_images.is_empty() {
                return;
            }
            let mut text = normalize_user_text(&raw_text);
            if text.starts_with("[Request interrupted") {
                if let Some(idx) = self.cur_idx {
                    if let Some(blocks) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        blocks.push(json!({"kind": "note", "text": "Interrupted"}));
                    }
                }
                return;
            }
            if text.starts_with("<command-") {
                if let Some(slash) = slash_from_wrapper(&text) {
                    text = slash;
                } else {
                    return;
                }
            } else if CC_SKIP.iter().any(|p| text.starts_with(p)) {
                return;
            }
            push_user_message_with_images(&mut self.messages, &text, at.as_deref(), prompt_images);
            self.cur_idx = None;
            return;
        }
        if kind != "assistant" {
            return;
        }
        let msg = e.get("message").cloned().unwrap_or(Value::Null);
        let model = msg.get("model").and_then(Value::as_str).unwrap_or("");
        if model.starts_with('<') || e.get("isApiErrorMessage").and_then(Value::as_bool).unwrap_or(false) {
            return;
        }
        if !model.is_empty() {
            if let Some(id) = model_id(model, cat) {
                let name = model_name(&id, cat).unwrap_or_else(|| id.clone());
                self.meta.insert("model_id".into(), Value::String(id));
                self.meta.insert("model".into(), Value::String(name));
            }
            if let Some(effort) = e.get("effort").and_then(Value::as_str) {
                self.meta.insert("effort".into(), Value::String(effort.to_owned()));
            }
        }
        if let Some(at) = &at {
            self.meta.insert("cache_at".into(), Value::String(at.clone()));
            let ttl = if e.get("promptCacheRequested").and_then(Value::as_str) == Some("1h") { 3600 } else { 300 };
            self.meta.insert("cache_ttl_secs".into(), json!(ttl));
        }
        if let Some(usage) = msg.get("usage") {
            let sum = usage.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + usage.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + usage.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
            if sum > 0 {
                self.context = sum;
            }
        }
        if let Some(idx) = self.cur_idx {
            if let Some(at) = &at {
                self.messages[idx]["done"] = Value::String(at.clone());
            }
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
                        let idx = self.ensure_cur(at.as_deref());
                        if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                            arr.push(json!({"kind": "text", "text": text}));
                        }
                        let existing = self.messages[idx]["text"].as_str().unwrap_or("").to_owned();
                        let combined = if existing.is_empty() { text.to_owned() } else { format!("{existing}\n\n{text}") };
                        self.messages[idx]["text"] = Value::String(combined);
                    }
                }
                "thinking" => {
                    let text = b.get("thinking").and_then(Value::as_str).unwrap_or("").trim();
                    if !text.is_empty() {
                        let idx = self.ensure_cur(at.as_deref());
                        if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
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
                    let idx = self.ensure_cur(at.as_deref());
                    let block_index = self.messages[idx].get("blocks").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
                    if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                        arr.push(tool);
                    }
                    if !id.is_empty() {
                        self.tools.insert(id, (idx, block_index));
                    }
                }
                _ => {}
            }
        }
    }

    fn output(&self, limit: usize) -> Value {
        let total = self.messages.len();
        let earlier = if limit > 0 && total > limit { total - limit } else { 0 };
        let shown = self.messages[earlier..].to_vec();
        let mut meta = self.meta.clone();
        meta.insert("context".into(), json!(self.context));
        let model_id_hint = self.meta.get("model_id").and_then(Value::as_str).map(str::to_owned);
        json!({
            "messages": shown,
            "earlier": earlier,
            "total": total,
            "context": self.context,
            "meta": Value::Object(meta),
            "controls": claude_controls(model_id_hint.as_deref()),
        })
    }
}


// ---- pi (pi-coding-agent / pi-bolt) session files ----------------------------

fn pi_tool_input(name: &str, args: &Value) -> (String, Value) {
    let lower = name.to_ascii_lowercase();
    let path = {
        let p = s_field(args, "path");
        if p.is_empty() { s_field(args, "file_path") } else { p }
    };
    match lower.as_str() {
        "bash" | "shell" | "exec" | "execute" => {
            let command = {
                let c = s_field(args, "command");
                if c.is_empty() { s_field(args, "cmd") } else { c }
            };
            let desc = {
                let d = s_field(args, "displaySummary");
                if d.is_empty() { s_field(args, "description") } else { d }
            };
            ("Bash".into(), json!({"command": command, "description": desc}))
        }
        "read" => ("Read".into(), json!({"file_path": path})),
        "edit" | "multiedit" => {
            let mut edits = Vec::new();
            if let Some(list) = args.get("edits").and_then(Value::as_array) {
                for e in list {
                    let old = if !s_field(e, "oldText").is_empty() { s_field(e, "oldText") } else { s_field(e, "old_string") };
                    let new = if !s_field(e, "newText").is_empty() { s_field(e, "newText") } else { s_field(e, "new_string") };
                    edits.push(json!({"old_string": old, "new_string": new}));
                }
            } else {
                let old = if !s_field(args, "oldText").is_empty() { s_field(args, "oldText") } else { s_field(args, "old_string") };
                let new = if !s_field(args, "newText").is_empty() { s_field(args, "newText") } else { s_field(args, "new_string") };
                edits.push(json!({"old_string": old, "new_string": new}));
            }
            ("Edit".into(), json!({"file_path": path, "edits": edits}))
        }
        "write" => ("Write".into(), json!({"file_path": path, "content": args.get("content").and_then(Value::as_str).unwrap_or("")})),
        "grep" => ("Grep".into(), json!({"pattern": s_field(args, "pattern"), "path": path, "glob": s_field(args, "glob")})),
        "glob" | "find" => ("Glob".into(), json!({"pattern": s_field(args, "pattern"), "path": path})),
        "todo" | "todowrite" => ("TodoWrite".into(), json!({"todos": args.get("todos").cloned().unwrap_or(json!([]))})),
        "webfetch" => ("WebFetch".into(), json!({"url": s_field(args, "url"), "prompt": s_field(args, "prompt")})),
        "websearch" => ("WebSearch".into(), json!({"query": s_field(args, "query")})),
        "task" | "agent" | "subagent" => ("Agent".into(), json!({
            "description": s_field(args, "description"),
            "subagent_type": s_field(args, "subagent_type"),
            "prompt": s_field(args, "prompt"),
        })),
        _ => (name.to_owned(), args.clone()),
    }
}

#[derive(Default)]
struct PiState {
    messages: Vec<Value>,
    cur_idx: Option<usize>,
    tools: HashMap<String, (usize, usize)>,
    meta: Map<String, Value>,
    context: u64,
}

impl PiState {
    fn new() -> Self {
        Self::default()
    }

    fn ensure_cur(&mut self, at: Option<&str>) -> usize {
        if self.cur_idx.is_none() {
            self.messages.push(json!({
                "role": "assistant",
                "at": at,
                "ts": at,
                "done": at,
                "text": "",
                "blocks": [],
            }));
            self.cur_idx = Some(self.messages.len() - 1);
        }
        let idx = self.cur_idx.unwrap();
        if let Some(at) = at {
            self.messages[idx]["done"] = Value::String(at.to_owned());
        }
        idx
    }

    fn feed_line(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        let Ok(e) = serde_json::from_str::<Value>(trimmed) else { return };
        let kind = e.get("type").and_then(Value::as_str).unwrap_or("");
        let at = e.get("timestamp").and_then(Value::as_str).map(str::to_owned);
        match kind {
            "session" => {
                if let Some(cwd) = e.get("cwd").and_then(Value::as_str) {
                    self.meta.insert("cwd".into(), Value::String(cwd.to_owned()));
                }
                if let Some(id) = e.get("id").and_then(Value::as_str) {
                    self.meta.insert("title".into(), Value::String(id.to_owned()));
                }
            }
            "model_change" => {
                if let Some(model) = e.get("modelId").and_then(Value::as_str) {
                    self.meta.insert("model_id".into(), Value::String(model.to_owned()));
                    self.meta.insert("model".into(), Value::String(model.to_owned()));
                }
                if let Some(provider) = e.get("provider").and_then(Value::as_str) {
                    self.meta.insert("provider".into(), Value::String(provider.to_owned()));
                }
            }
            "thinking_level_change" => {
                if let Some(level) = e.get("thinkingLevel").and_then(Value::as_str) {
                    self.meta.insert("effort".into(), Value::String(level.to_owned()));
                }
            }
            "message" => {
                let Some(msg) = e.get("message") else { return };
                let role = msg.get("role").and_then(Value::as_str).unwrap_or("");
                match role {
                    "user" => {
                        let content = msg.get("content").unwrap_or(&Value::Null);
                        let (raw, images) = extract_prompt_content(content);
                        let text = normalize_user_text(&raw);
                        if text.trim().is_empty() && images.is_empty() {
                            return;
                        }
                        push_user_message_with_images(&mut self.messages, text.trim(), at.as_deref(), images);
                        self.cur_idx = None;
                    }
                    "assistant" => {
                        if let Some(provider) = msg.get("provider").and_then(Value::as_str) {
                            self.meta.insert("provider".into(), Value::String(provider.to_owned()));
                        }
                        if let Some(model) = msg.get("model").and_then(Value::as_str) {
                            self.meta.insert("model".into(), Value::String(model.to_owned()));
                        }
                        if let Some(usage) = msg.get("usage") {
                            let input = usage.get("input").and_then(Value::as_u64).unwrap_or(0);
                            let cache_read = usage.get("cacheRead").and_then(Value::as_u64).unwrap_or(0);
                            let cache_write = usage.get("cacheWrite").and_then(Value::as_u64).unwrap_or(0);
                            let total = usage.get("totalTokens").and_then(Value::as_u64).unwrap_or(0);
                            let context = if total > 0 { total } else { input + cache_read + cache_write };
                            if context > 0 {
                                self.context = context;
                            }
                            if let Some(output) = usage.get("output").and_then(Value::as_u64) {
                                self.meta.insert("last_output_tokens".into(), json!(output));
                            }
                        }
                        let content = msg.get("content").cloned().unwrap_or(Value::Null);
                        let items: Vec<Value> = match &content {
                            Value::Array(arr) => arr.clone(),
                            Value::String(s) => vec![json!({"type": "text", "text": s})],
                            _ => Vec::new(),
                        };
                        for b in items {
                            match b.get("type").and_then(Value::as_str).unwrap_or("") {
                                "text" => {
                                    let text = b.get("text").and_then(Value::as_str).unwrap_or("").trim();
                                    if !text.is_empty() {
                                        let idx = self.ensure_cur(at.as_deref());
                                        if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                                            arr.push(json!({"kind": "text", "text": text}));
                                        }
                                        let existing = self.messages[idx]["text"].as_str().unwrap_or("").to_owned();
                                        let combined = if existing.is_empty() { text.to_owned() } else { format!("{existing}\n\n{text}") };
                                        self.messages[idx]["text"] = Value::String(combined);
                                    }
                                }
                                "thinking" => {
                                    let text = b.get("thinking").and_then(Value::as_str).unwrap_or("").trim();
                                    if !text.is_empty() {
                                        let idx = self.ensure_cur(at.as_deref());
                                        if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                                            arr.push(json!({"kind": "thinking", "text": cut(text)}));
                                        }
                                    }
                                }
                                "toolCall" => {
                                    let name = b.get("name").and_then(Value::as_str).unwrap_or("tool");
                                    let raw_args = b.get("arguments").cloned().unwrap_or_else(|| json!({}));
                                    let args = match raw_args {
                                        Value::String(s) => serde_json::from_str::<Value>(&s).unwrap_or_else(|_| json!({"input": s})),
                                        other => other,
                                    };
                                    let (norm_name, input) = pi_tool_input(name, &args);
                                    let mut tool = build_tool(&norm_name, &input);
                                    let id = b.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
                                    tool["id"] = Value::String(id.clone());
                                    let idx = self.ensure_cur(at.as_deref());
                                    let block_index = self.messages[idx].get("blocks").and_then(Value::as_array).map(|a| a.len()).unwrap_or(0);
                                    if let Some(arr) = self.messages[idx].get_mut("blocks").and_then(Value::as_array_mut) {
                                        arr.push(tool);
                                    }
                                    if !id.is_empty() {
                                        self.tools.insert(id, (idx, block_index));
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    "toolResult" => {
                        let id = msg.get("toolCallId").and_then(Value::as_str).unwrap_or("");
                        if let Some((mi, bi)) = self.tools.get(id).copied() {
                            let content = msg.get("content").unwrap_or(&Value::Null);
                            let result = cut(tool_result_text(content).trim());
                            let images = result_images(content);
                            if let Some(block) = self.messages.get_mut(mi).and_then(|m| m.get_mut("blocks")).and_then(Value::as_array_mut).and_then(|a| a.get_mut(bi)) {
                                block["result"] = Value::String(result);
                                block["error"] = Value::Bool(msg.get("isError").and_then(Value::as_bool).unwrap_or(false));
                                block["pending"] = Value::Bool(false);
                                if let Some(diff) = msg.pointer("/details/diff").and_then(Value::as_str) {
                                    if block.get("file").map(Value::is_object).unwrap_or(false) {
                                        block["file"]["diff"] = Value::String(cut_chars(diff, 12000));
                                    }
                                }
                                if !images.is_empty() {
                                    block["images"] = Value::Array(images);
                                }
                            }
                        }
                        if let Some(idx) = self.cur_idx {
                            if let Some(at) = at {
                                self.messages[idx]["done"] = Value::String(at);
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    fn output(&self, limit: usize) -> Value {
        let total = self.messages.len();
        let earlier = if limit > 0 && total > limit { total - limit } else { 0 };
        let shown = self.messages[earlier..].to_vec();
        let mut meta = self.meta.clone();
        meta.insert("context".into(), json!(self.context));
        json!({
            "messages": shown,
            "earlier": earlier,
            "total": total,
            "context": self.context,
            "meta": Value::Object(meta),
            "controls": Value::Null,
        })
    }
}

#[allow(dead_code)]
fn parse_claude_stream<I: Iterator<Item = String>>(lines: I, limit: usize) -> Value {
    let cat = claude_catalog();
    let mut state = ClaudeState::new();
    for line in lines {
        state.feed_line(&line, &cat);
    }
    state.output(limit)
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
                let (text_raw, images) = extract_prompt_content(payload.get("content").unwrap_or(&Value::Null));
                let text = text_raw.trim();
                if text.is_empty() && images.is_empty() {
                    continue;
                }
                if role == "user" {
                    push_user_message_with_images(&mut messages, text, at.as_deref(), images);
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

fn pi_root() -> PathBuf {
    if let Ok(dir) = env::var("PI_CODING_AGENT_DIR") {
        return PathBuf::from(dir).join("sessions");
    }
    home_dir().join(".pi").join("agent").join("sessions")
}

fn pi_pick_latest(root: &Path, id: &str, cwd: &str) -> Option<PathBuf> {
    if !id.trim().is_empty() {
        if let Some(found) = pick_file(root, id, cwd) {
            return Some(found);
        }
    }
    let trimmed = cwd.trim().trim_end_matches('/');
    if !trimmed.is_empty() {
        let slug = format!("--{}--", trimmed.replace('/', "-"));
        let direct = root.join(&slug);
        if direct.is_dir() {
            if let Some(found) = candidates(direct).into_iter().next() {
                return Some(found.path);
            }
        }
        // Fall back to scanning session headers for the matching cwd.
        let files = candidates(root.to_path_buf());
        for found in files {
            let Ok(file) = fs::File::open(&found.path) else { continue };
            let mut reader = BufReader::new(file);
            let mut first = String::new();
            if reader.read_line(&mut first).unwrap_or(0) == 0 {
                continue;
            }
            if let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(&first).map(|v| v) {
                if obj.get("cwd").and_then(Value::as_str) == Some(trimmed) {
                    return Some(found.path);
                }
            }
        }
        None
    } else {
        candidates(root.to_path_buf()).into_iter().next().map(|f| f.path)
    }
}

fn omp_root() -> PathBuf {
    if let Ok(dir) = env::var("OMP_CODING_AGENT_DIR") {
        return PathBuf::from(dir).join("sessions");
    }
    home_dir().join(".omp").join("agent").join("sessions")
}

fn omp_pick_latest(root: &Path, id: &str, cwd: &str) -> Option<PathBuf> {
    fn collect(dir: &Path, depth: usize, out: &mut Vec<(PathBuf, u64)>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') { continue; }
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                if depth < 2 { collect(&path, depth + 1, out); }
            } else if path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                let modified = meta.modified().ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                out.push((path, modified));
            }
        }
    }
    let trimmed = cwd.trim().trim_end_matches('/');
    if let Some(hint) = id.trim().strip_prefix('/') {
        let direct = PathBuf::from(format!("/{hint}"));
        if direct.is_file() { return Some(direct); }
    }
    let base = if !trimmed.is_empty() {
        let slug = trimmed.replace('/', "-");
        let direct = root.join(&slug);
        if direct.is_dir() { direct } else { root.to_path_buf() }
    } else {
        root.to_path_buf()
    };
    let mut files = Vec::new();
    collect(&base, 0, &mut files);
    if files.is_empty() && base != root {
        collect(root, 0, &mut files);
    }
    if !id.trim().is_empty() {
        if let Some((path, _)) = files.iter().find(|(p, _)| p.to_string_lossy().contains(id.trim())) {
            return Some(path.clone());
        }
    }
    files.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
    files.into_iter().next().map(|(p, _)| p)
}

struct CacheEntry {
    head: Vec<u8>,
    size: u64,
    offset: u64,
    claude: Option<ClaudeState>,
    pi: Option<PiState>,
    result: Option<Value>,
    tick: u64,
}

static SESSION_CACHE: OnceLock<Mutex<HashMap<String, CacheEntry>>> = OnceLock::new();
static CACHE_TICK: AtomicU64 = AtomicU64::new(1);

fn file_head_hash(path: &Path) -> Vec<u8> {
    let Ok(mut file) = fs::File::open(path) else { return Vec::new() };
    let mut buf = vec![0u8; 4096];
    let n = file.read(&mut buf).unwrap_or(0);
    buf.truncate(n);
    buf
}

fn session_meta_fields(parsed: &mut Value, path: &Path, source: &str, size: u64, cache: &str, appended: u64) {
    parsed["ok"] = Value::Bool(true);
    parsed["source"] = Value::String(source.to_owned());
    parsed["harness"] = Value::String(if source == "claude" { "claude-code".into() } else if source == "codex" { "codex".into() } else if source == "pi" { "pi".into() } else if source == "omp" { "omp".into() } else { "generic".into() });
    parsed["path"] = Value::String(path.display().to_string());
    parsed["size"] = json!(size);
    parsed["cache"] = Value::String(cache.to_owned());
    parsed["appendedBytes"] = json!(appended);
}

fn slice_result(full: &Value, limit: usize) -> Value {
    let msgs = full.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
    let total = msgs.len();
    let earlier = if limit > 0 && total > limit { total - limit } else { 0 };
    let mut out = full.clone();
    out["messages"] = Value::Array(msgs[earlier..].to_vec());
    out["earlier"] = json!(earlier);
    out["total"] = json!(total);
    out
}

fn read_rich_file(path: &Path, source: &str, limit: usize) -> Value {
    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let head = file_head_hash(path);
    let key = format!("{source}:{}", path.display());
    let cache = SESSION_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = cache.lock().unwrap_or_else(|poison| poison.into_inner());
    let tick = CACHE_TICK.fetch_add(1, Ordering::Relaxed);

    // Hit or incremental append from the previous offset.
    if let Some(entry) = guard.get_mut(&key) {
        if head.starts_with(&entry.head) && size >= entry.size {
            let mut status = "hit";
            let mut appended = 0u64;
            if size > entry.size {
                if let Some(state) = entry.claude.as_mut() {
                    if let Ok(mut file) = fs::File::open(path) {
                        if file.seek(SeekFrom::Start(entry.offset)).is_ok() {
                            let mut buf = Vec::new();
                            if file.read_to_end(&mut buf).is_ok() {
                                let consumed = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1).unwrap_or(0);
                                if consumed > 0 {
                                    let cat = claude_catalog();
                                    let text = String::from_utf8_lossy(&buf[..consumed]);
                                    for line in text.lines() {
                                        state.feed_line(line, &cat);
                                    }
                                    entry.offset += consumed as u64;
                                    entry.size = size;
                                    entry.tick = tick;
                                    status = "append";
                                    appended = consumed as u64;
                                }
                            }
                        }
                    }
                }
            }
            if size > entry.size {
                if let Some(state) = entry.pi.as_mut() {
                    if let Ok(mut file) = fs::File::open(path) {
                        if file.seek(SeekFrom::Start(entry.offset)).is_ok() {
                            let mut buf = Vec::new();
                            if file.read_to_end(&mut buf).is_ok() {
                                let consumed = buf.iter().rposition(|b| *b == b'\n').map(|i| i + 1).unwrap_or(0);
                                if consumed > 0 {
                                    let text = String::from_utf8_lossy(&buf[..consumed]);
                                    for line in text.lines() {
                                        state.feed_line(line);
                                    }
                                    entry.offset += consumed as u64;
                                    entry.size = size;
                                    entry.tick = tick;
                                    status = "append";
                                    appended = consumed as u64;
                                }
                            }
                        }
                    }
                }
            }
            if let Some(state) = entry.claude.as_ref() {
                let mut out = state.output(limit);
                if status == "hit" {
                    entry.tick = tick;
                }
                session_meta_fields(&mut out, path, source, size, status, appended);
                return out;
            }
            if let Some(state) = entry.pi.as_ref() {
                let mut out = state.output(limit);
                if status == "hit" {
                    entry.tick = tick;
                }
                session_meta_fields(&mut out, path, source, size, status, appended);
                return out;
            }
            if let Some(full) = entry.result.as_ref() {
                let mut out = slice_result(full, limit);
                if status == "hit" {
                    entry.tick = tick;
                }
                session_meta_fields(&mut out, path, source, size, status, appended);
                return out;
            }
        }
    }

    // Miss / rewrite / appended codex or generic file: parse from the start.
    let Ok(file) = fs::File::open(path) else {
        let mut out: Value = serde_json::from_str(EMPTY_RESPONSE).unwrap_or(Value::Null);
        session_meta_fields(&mut out, path, source, size, "miss", 0);
        return out;
    };
    let lines = BufReader::new(file).lines().map_while(Result::ok);
    if source == "claude" {
        let cat = claude_catalog();
        let mut state = ClaudeState::new();
        for line in lines {
            state.feed_line(&line, &cat);
        }
        let mut out = state.output(limit);
        if guard.len() >= 64 {
            if let Some(old) = guard.iter().min_by_key(|(_, e)| e.tick).map(|(k, _)| k.clone()) {
                guard.remove(&old);
            }
        }
        guard.insert(key, CacheEntry { head, size, offset: size, claude: Some(state), pi: None, result: None, tick });
        session_meta_fields(&mut out, path, source, size, "miss", 0);
        return out;
    }
    if source == "pi" || source == "omp" {
        let lines = BufReader::new(fs::File::open(path).unwrap()).lines().map_while(Result::ok);
        let mut state = PiState::new();
        for line in lines {
            state.feed_line(&line);
        }
        let mut out = state.output(limit);
        if guard.len() >= 64 {
            if let Some(old) = guard.iter().min_by_key(|(_, e)| e.tick).map(|(k, _)| k.clone()) {
                guard.remove(&old);
            }
        }
        guard.insert(key, CacheEntry { head, size, offset: size, claude: None, pi: Some(state), result: None, tick });
        session_meta_fields(&mut out, path, source, size, "miss", 0);
        return out;
    }

    let full = if source == "codex" {
        parse_codex_stream(lines, 0)
    } else {
        let text: String = lines.collect::<Vec<_>>().join("\n");
        let msgs = parse_generic_text(&text);
        json!({"messages": msgs, "earlier": 0, "context": 0, "meta": {}, "controls": null})
    };
    if guard.len() >= 64 {
        if let Some(old) = guard.iter().min_by_key(|(_, e)| e.tick).map(|(k, _)| k.clone()) {
            guard.remove(&old);
        }
    }
    let mut out = slice_result(&full, limit);
    guard.insert(key, CacheEntry { head, size, offset: size, claude: None, pi: None, result: Some(full), tick });
    session_meta_fields(&mut out, path, source, size, "miss", 0);
    out
}

const EMPTY_RESPONSE: &str = r#"{"ok":false,"messages":[],"earlier":0,"context":0,"meta":{},"controls":null}"#;

fn locate_session(kind: &str, id: &str, cwd: &str) -> (&'static str, Option<PathBuf>) {
    let kind = kind.to_ascii_lowercase();
    let path_hint = if kind == "path" || id.starts_with('/') {
        Some(PathBuf::from(id))
    } else {
        None
    };
    if let Some(path) = path_hint {
        let source = if kind.contains("codex") {
            "codex"
        } else if kind.contains("claude") {
            "claude"
        } else if kind == "pi" || kind.starts_with("pi-") {
            "pi"
        } else if kind.contains("omp") {
            "omp"
        } else {
            "generic"
        };
        return (source, Some(path));
    }
    if kind == "pi" || kind.starts_with("pi-") {
        return ("pi", pi_pick_latest(&pi_root(), id, cwd));
    }
    if kind.contains("omp") {
        return ("omp", omp_pick_latest(&omp_root(), id, cwd));
    }
    if kind.contains("codex") {
        return ("codex", pick_file(&codex_root(), id, cwd));
    }
    if kind.contains("claude") {
        let found = if id.trim().is_empty() {
            pick_latest_for_cwd(&claude_root(), cwd)
        } else {
            pick_file(&claude_root(), id, cwd)
        };
        return ("claude", found);
    }
    if kind.is_empty() {
        let claude = pick_file(&claude_root(), id, cwd);
        if claude.is_some() {
            return ("claude", claude);
        }
        return ("codex", pick_file(&codex_root(), id, cwd));
    }
    let claude = pick_file(&claude_root(), id, cwd);
    if claude.is_some() {
        return ("claude", claude);
    }
    let codex = pick_file(&codex_root(), id, cwd);
    if codex.is_some() {
        return ("codex", codex);
    }
    ("generic", None)
}

/// Returns `{ ok, source, path, messages, meta, controls, context, earlier, total, cache }`
/// for an agent kind + session id.
pub fn read_session(kind: &str, id: &str, cwd: &str, limit: usize) -> Value {
    let (source, path) = locate_session(kind, id, cwd);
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

// ---- timeline (prompt-by-prompt) ---------------------------------------------

static TIMELINE_CACHE: OnceLock<Mutex<HashMap<String, (u64, Vec<u8>, Value)>>> = OnceLock::new();

fn user_content_text(content: &Value) -> Option<String> {
    match content {
        Value::String(s) => Some(s.clone()),
        Value::Array(parts) => {
            if parts.iter().any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result")) {
                return None;
            }
            let mut chunks = Vec::new();
            for b in parts {
                if let Some(t) = b.get("text").and_then(Value::as_str) {
                    chunks.push(t.to_owned());
                } else if let Some(t) = b.get("input_text").and_then(Value::as_str) {
                    chunks.push(t.to_owned());
                }
            }
            Some(chunks.join("\n"))
        }
        _ => None,
    }
}

fn timeline_skip(text: &str) -> bool {
    text.starts_with("<command-")
        || text.starts_with("[Request interrupted")
        || CC_SKIP.iter().any(|p| text.starts_with(p))
        || text.starts_with("<local-command")
}

fn push_timeline_prompt(prompts: &mut Vec<Value>, tok_maps: &mut Vec<HashMap<String, u64>>, at: Option<&str>, text: &str) -> usize {
    prompts.push(json!({
        "at": at,
        "done": Value::Null,
        "text": text,
        "also": [],
        "reply": "",
        "edits": [],
        "cmds": 0,
        "tools": 0,
        "tokens": 0,
    }));
    tok_maps.push(HashMap::new());
    prompts.len() - 1
}

fn parse_claude_timeline_stream<I: Iterator<Item = String>>(lines: I) -> (Vec<Value>, u64) {
    let mut prompts: Vec<Value> = Vec::new();
    let mut tok_maps: Vec<HashMap<String, u64>> = Vec::new();
    let mut cur_idx: Option<usize> = None;
    let mut context: u64 = 0;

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

        let mut said: Option<String> = None;
        let mut queued = false;
        if kind == "user" && !e.get("isMeta").and_then(Value::as_bool).unwrap_or(false) {
            let content = e.pointer("/message/content").cloned().unwrap_or(Value::Null);
            if let Some(text) = user_content_text(&content) {
                said = Some(text);
            }
        } else if kind == "attachment" {
            let a = e.get("attachment").cloned().unwrap_or(Value::Null);
            let origin = a.pointer("/origin/kind").and_then(Value::as_str).unwrap_or("human");
            if a.get("type").and_then(Value::as_str) == Some("queued_command") && origin == "human" {
                if let Some(prompt) = a.get("prompt").and_then(Value::as_str) {
                    said = Some(prompt.to_owned());
                    queued = true;
                }
            }
        }
        if let Some(raw) = said {
            let text = normalize_user_text(&raw);
            let text = text.trim();
            if !text.is_empty() && !timeline_skip(text) {
                if queued {
                    if let Some(idx) = cur_idx {
                        if let Some(arr) = prompts[idx].get_mut("also").and_then(Value::as_array_mut) {
                            arr.push(json!({"at": at, "text": text}));
                        }
                    } else {
                        cur_idx = Some(push_timeline_prompt(&mut prompts, &mut tok_maps, at.as_deref(), text));
                    }
                } else {
                    cur_idx = Some(push_timeline_prompt(&mut prompts, &mut tok_maps, at.as_deref(), text));
                }
            }
            continue;
        }

        let Some(idx) = cur_idx else { continue };
        if kind != "assistant" && kind != "user" {
            continue;
        }
        if let Some(at) = &at {
            prompts[idx]["done"] = Value::String(at.clone());
        }
        if kind != "assistant" {
            continue;
        }
        let msg = e.get("message").cloned().unwrap_or(Value::Null);
        let usage = msg.get("usage").cloned().unwrap_or(Value::Null);
        if let Some(u) = usage.as_object() {
            let sum = u.get("input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + u.get("cache_read_input_tokens").and_then(Value::as_u64).unwrap_or(0)
                + u.get("cache_creation_input_tokens").and_then(Value::as_u64).unwrap_or(0);
            if sum > 0 {
                context = sum;
            }
            let out_tokens = u.get("output_tokens").and_then(Value::as_u64).unwrap_or(0);
            let msg_id = msg.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
            let map = &mut tok_maps[idx];
            let entry = map.entry(msg_id).or_insert(0);
            if out_tokens > *entry {
                *entry = out_tokens;
            }
        }
        if let Some(blocks) = msg.get("content").and_then(Value::as_array) {
            for b in blocks {
                match b.get("type").and_then(Value::as_str).unwrap_or("") {
                    "text" => {
                        if let Some(t) = b.get("text").and_then(Value::as_str) {
                            let t = t.trim();
                            if !t.is_empty() {
                                prompts[idx]["reply"] = Value::String(t.to_owned());
                            }
                        }
                    }
                    "tool_use" => {
                        prompts[idx]["tools"] = json!(prompts[idx]["tools"].as_u64().unwrap_or(0) + 1);
                        let name = b.get("name").and_then(Value::as_str).unwrap_or("");
                        let input = b.get("input").cloned().unwrap_or(Value::Null);
                        if matches!(name, "Edit" | "Write" | "NotebookEdit" | "MultiEdit") {
                            let p = input
                                .get("file_path")
                                .and_then(Value::as_str)
                                .or_else(|| input.get("notebook_path").and_then(Value::as_str))
                                .unwrap_or("");
                            if !p.is_empty() {
                                let exists = prompts[idx]["edits"]
                                    .as_array()
                                    .map(|a| a.iter().any(|v| v.as_str() == Some(p)))
                                    .unwrap_or(false);
                                if !exists {
                                    if let Some(arr) = prompts[idx].get_mut("edits").and_then(Value::as_array_mut) {
                                        arr.push(Value::String(p.to_owned()));
                                    }
                                }
                            }
                        } else if name == "Bash" {
                            prompts[idx]["cmds"] = json!(prompts[idx]["cmds"].as_u64().unwrap_or(0) + 1);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    for (i, map) in tok_maps.iter().enumerate() {
        prompts[i]["tokens"] = json!(map.values().sum::<u64>());
    }
    (prompts, context)
}

fn parse_fallback_timeline(path: &Path, source: &str) -> (Vec<Value>, u64) {
    let Ok(file) = fs::File::open(path) else { return (Vec::new(), 0) };
    let lines = BufReader::new(file).lines().map_while(Result::ok);
    let result = if source == "codex" {
        parse_codex_stream(lines, 0)
    } else if source == "pi" || source == "omp" {
        let mut state = PiState::new();
        for line in lines {
            state.feed_line(&line);
        }
        state.output(0)
    } else {
        let text: String = lines.collect::<Vec<_>>().join("\n");
        let msgs = parse_generic_text(&text);
        json!({"messages": msgs, "context": 0, "meta": {}})
    };
    let mut prompts: Vec<Value> = Vec::new();
    let mut cur_idx: Option<usize> = None;
    for m in result.get("messages").and_then(Value::as_array).cloned().unwrap_or_default() {
        let role = m.get("role").and_then(Value::as_str).unwrap_or("");
        let at = m.get("at").and_then(Value::as_str).or_else(|| m.get("ts").and_then(Value::as_str));
        if role == "user" {
            let text = m.get("text").and_then(Value::as_str).unwrap_or("").trim();
            if !text.is_empty() {
                prompts.push(json!({
                    "at": at, "done": Value::Null, "text": text, "also": [], "reply": "",
                    "edits": [], "cmds": 0, "tools": 0, "tokens": 0,
                }));
                cur_idx = Some(prompts.len() - 1);
            }
            continue;
        }
        if role != "assistant" {
            continue;
        }
        let Some(idx) = cur_idx else { continue };
        if let Some(at) = at {
            prompts[idx]["done"] = Value::String(at.to_owned());
        }
        if let Some(blocks) = m.get("blocks").and_then(Value::as_array) {
            for b in blocks {
                match b.get("kind").and_then(Value::as_str).unwrap_or("") {
                    "text" => {
                        let t = b.get("text").and_then(Value::as_str).unwrap_or("").trim();
                        if !t.is_empty() {
                            prompts[idx]["reply"] = Value::String(t.to_owned());
                        }
                    }
                    "tool" => {
                        prompts[idx]["tools"] = json!(prompts[idx]["tools"].as_u64().unwrap_or(0) + 1);
                        if let Some(file) = b.get("file").and_then(|f| f.get("path")).and_then(Value::as_str) {
                            let exists = prompts[idx]["edits"]
                                .as_array()
                                .map(|a| a.iter().any(|v| v.as_str() == Some(file)))
                                .unwrap_or(false);
                            if !exists {
                                if let Some(arr) = prompts[idx].get_mut("edits").and_then(Value::as_array_mut) {
                                    arr.push(Value::String(file.to_owned()));
                                }
                            }
                        }
                        if b.get("name").and_then(Value::as_str) == Some("Bash") {
                            prompts[idx]["cmds"] = json!(prompts[idx]["cmds"].as_u64().unwrap_or(0) + 1);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    let context = result.get("context").and_then(Value::as_u64).unwrap_or(0);
    (prompts, context)
}

/// Returns `{ ok, source, path, size, context, prompts }` (prompts oldest first).
pub fn read_timeline(kind: &str, id: &str, cwd: &str) -> Value {
    let (source, path) = locate_session(kind, id, cwd);
    let Some(path) = path else {
        return json!({"ok": false, "source": source, "path": null, "size": 0, "context": 0, "prompts": [], "error": "No local session file found"});
    };
    if !path.exists() {
        return json!({"ok": false, "source": source, "path": path.display().to_string(), "size": 0, "context": 0, "prompts": [], "error": "Session file does not exist"});
    }
    let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let head = file_head_hash(&path);
    let key = format!("{source}:{}", path.display());
    let cache = TIMELINE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    let mut guard = cache.lock().unwrap_or_else(|poison| poison.into_inner());
    if let Some((cached_size, cached_head, cached)) = guard.get(&key) {
        if *cached_size == size && *cached_head == head {
            let mut out = cached.clone();
            out["cache"] = Value::String("hit".into());
            return out;
        }
    }
    let (prompts, context) = if source == "claude" {
        let Ok(file) = fs::File::open(&path) else {
            return json!({"ok": false, "source": source, "prompts": [], "error": "Could not open session"});
        };
        let lines = BufReader::new(file).lines().map_while(Result::ok);
        parse_claude_timeline_stream(lines)
    } else {
        parse_fallback_timeline(&path, source)
    };
    let out = json!({
        "ok": true,
        "source": source,
        "path": path.display().to_string(),
        "size": size,
        "context": context,
        "cache": "miss",
        "prompts": prompts,
    });
    if guard.len() >= 64 {
        if let Some(old) = guard.keys().next().cloned() {
            guard.remove(&old);
        }
    }
    guard.insert(key, (size, head, out.clone()));
    out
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
    } else if kind == "pi" || kind.starts_with("pi-") {
        for (name, desc, args) in [
            ("model", "Choose the model", "[model]"),
            ("thinking", "Set the thinking level", "[off|minimal|low|medium|high|xhigh]"),
            ("new", "Start a new session", ""),
            ("compact", "Compact the conversation", ""),
            ("resume", "Resume an earlier session", "[session]"),
            ("export", "Export the session", "[path]"),
            ("status", "Show session status", ""),
        ] {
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
    use std::time::UNIX_EPOCH;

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
    #[test]
    fn media_dims_and_data_uri() {
        // 1x1 PNG
        let png: Vec<u8> = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R',
            0, 0, 0, 1, 0, 0, 0, 2, 8, 6, 0, 0, 0,
        ];
        assert_eq!(image_dims(&png, "png"), (1, 2));
        let path = std::env::temp_dir().join(format!("ons-media-{}-{}.png", std::process::id(), now_nanos()));
        fs::write(&path, &png).unwrap();
        let value = media_data_url(&path.display().to_string());
        assert_eq!(value["ok"], true, "media: {value}");
        assert!(value["dataUri"].as_str().unwrap().starts_with("data:image/png;base64,"));
        assert_eq!(value["w"], 1);
        assert_eq!(value["h"], 2);
        let _ = fs::remove_file(path);
        assert_eq!(media_data_url("/tmp/ons-missing-image.png")["ok"], false);
    }

    #[test]
    fn full_session_cache_reads_incrementally() {
        let path = std::env::temp_dir().join(format!("ons-session-{}-{}.jsonl", std::process::id(), now_nanos()));
        let user = json!({"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"First prompt"}});
        fs::write(&path, format!("{}\n", user)).unwrap();
        let id = path.display().to_string();
        let first = read_session("claude", &id, "", 0);
        assert_eq!(first["cache"], "miss");
        assert_eq!(first["total"], 1);
        let second = read_session("claude", &id, "", 0);
        assert_eq!(second["cache"], "hit");
        assert_eq!(second["messages"].as_array().unwrap().len(), 1);
        let assistant = json!({"type":"assistant","timestamp":"2026-01-01T00:00:05Z","message":{"role":"assistant","content":[{"type":"text","text":"Done now."}]}});
        use std::io::Write;
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(file, "{}", assistant).unwrap();
        let third = read_session("claude", &id, "", 0);
        assert_eq!(third["cache"], "append");
        assert!(third["appendedBytes"].as_u64().unwrap() > 0);
        assert_eq!(third["total"], 2);
        assert_eq!(third["messages"][1]["text"], "Done now.");
        let limited = read_session("claude", &id, "", 1);
        assert_eq!(limited["cache"], "hit");
        assert_eq!(limited["earlier"], 1);
        assert_eq!(limited["messages"].as_array().unwrap().len(), 1);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn timeline_tracks_turns_tokens_edits_and_queued_messages() {
        let path = std::env::temp_dir().join(format!("ons-timeline-{}-{}.jsonl", std::process::id(), now_nanos()));
        let lines = vec![
            json!({"type":"user","timestamp":"2026-01-01T00:00:00Z","message":{"role":"user","content":"Fix the bug"}}).to_string(),
            json!({"type":"assistant","timestamp":"2026-01-01T00:00:02Z","message":{"id":"a1","role":"assistant","usage":{"input_tokens":100,"cache_read_input_tokens":900,"output_tokens":40},"content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"/tmp/app.ts"}}]}}).to_string(),
            json!({"type":"attachment","timestamp":"2026-01-01T00:00:03Z","attachment":{"type":"queued_command","origin":{"kind":"human"},"prompt":"Also update the test"}}).to_string(),
            json!({"type":"assistant","timestamp":"2026-01-01T00:00:05Z","message":{"id":"a1","role":"assistant","usage":{"input_tokens":100,"cache_read_input_tokens":900,"output_tokens":70},"content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"npm test"}},{"type":"text","text":"Fixed the bug and updated tests."}]}}).to_string(),
            json!({"type":"user","timestamp":"2026-01-01T00:00:10Z","message":{"role":"user","content":"Next task"}}).to_string(),
        ];
        fs::write(&path, lines.join("\n")).unwrap();
        let id = path.display().to_string();
        let out = read_timeline("claude", &id, "");
        assert_eq!(out["ok"], true, "timeline: {out}");
        let prompts = out["prompts"].as_array().unwrap();
        assert_eq!(prompts.len(), 2);
        assert_eq!(prompts[0]["text"], "Fix the bug");
        assert_eq!(prompts[0]["also"].as_array().unwrap().len(), 1);
        assert_eq!(prompts[0]["also"][0]["text"], "Also update the test");
        assert_eq!(prompts[0]["edits"][0], "/tmp/app.ts");
        assert_eq!(prompts[0]["cmds"], 1);
        assert_eq!(prompts[0]["tools"], 2);
        assert_eq!(prompts[0]["tokens"], 70);
        assert_eq!(prompts[0]["reply"], "Fixed the bug and updated tests.");
        assert_eq!(prompts[1]["text"], "Next task");
        assert_eq!(out["context"], 1000);
        let hit = read_timeline("claude", &id, "");
        assert_eq!(hit["cache"], "hit");
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn pi_pick_latest_locates_cwd_project_dir() {
        let root = std::env::temp_dir().join(format!("ons-pi-root-{}-{}", std::process::id(), now_nanos()));
        let dir = root.join("--Users-tester-project--");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("2026-01-01_session-abc.jsonl");
        fs::write(&file, "{\"type\":\"session\",\"id\":\"abc\",\"cwd\":\"/Users/tester/project\"}\n").unwrap();
        let found = pi_pick_latest(&root, "", "/Users/tester/project").unwrap();
        assert_eq!(found, file);
        let by_id = pi_pick_latest(&root, "abc", "").unwrap();
        assert_eq!(by_id, file);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn parses_pi_session_with_tools_edits_and_usage() {
        let path = std::env::temp_dir().join(format!("ons-pi-{}-{}.jsonl", std::process::id(), now_nanos()));
        let lines = vec![
            json!({"type":"session","version":3,"id":"pi-session-1","timestamp":"2026-01-01T00:00:00Z","cwd":"/tmp/project"}).to_string(),
            json!({"type":"model_change","id":"m1","timestamp":"2026-01-01T00:00:01Z","provider":"magpie","modelId":"auto/model"}).to_string(),
            json!({"type":"thinking_level_change","id":"t0","timestamp":"2026-01-01T00:00:01Z","thinkingLevel":"high"}).to_string(),
            json!({"type":"message","id":"u1","timestamp":"2026-01-01T00:00:02Z","message":{"role":"user","content":[{"type":"text","text":"Fix the bug"}]}}).to_string(),
            json!({"type":"message","id":"a1","timestamp":"2026-01-01T00:00:03Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"Let me inspect."},{"type":"toolCall","id":"c1","name":"edit","arguments":{"path":"/tmp/app.ts","edits":[{"oldText":"let a = 1;","newText":"let a = 2;"}]}}],"usage":{"input":100,"output":20,"cacheRead":900,"totalTokens":1020}}}).to_string(),
            json!({"type":"message","id":"r1","timestamp":"2026-01-01T00:00:04Z","message":{"role":"toolResult","toolCallId":"c1","toolName":"edit","content":[{"type":"text","text":"Successfully replaced 1 block"}],"isError":false,"details":{"diff":"- let a = 1;\n+ let a = 2;"}}}).to_string(),
            json!({"type":"message","id":"a2","timestamp":"2026-01-01T00:00:05Z","message":{"role":"assistant","content":[{"type":"text","text":"Fixed the bug."}]}}).to_string(),
        ];
        fs::write(&path, lines.join("\n") + "\n").unwrap();
        let id = path.display().to_string();
        let out = read_session("pi-bolt", &id, "", 0);
        assert_eq!(out["ok"], true, "pi: {out}");
        assert_eq!(out["source"], "pi");
        assert_eq!(out["harness"], "pi");
        assert_eq!(out["context"], 1020);
        assert_eq!(out["meta"]["model"], "auto/model");
        assert_eq!(out["meta"]["effort"], "high");
        let msgs = out["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[0]["text"], "Fix the bug");
        assert_eq!(msgs[1]["text"], "Fixed the bug.");
        let blocks = msgs[1]["blocks"].as_array().unwrap();
        assert_eq!(blocks[0]["kind"], "thinking");
        assert_eq!(blocks[1]["title"], "Edited app.ts");
        assert_eq!(blocks[1]["file"]["diff"], "- let a = 1;\n+ let a = 2;");
        assert_eq!(blocks[1]["result"], "Successfully replaced 1 block");
        assert_eq!(blocks[1]["pending"], false);
        assert_eq!(blocks[2]["kind"], "text");
        let hit = read_session("pi-bolt", &id, "", 0);
        assert_eq!(hit["cache"], "hit");
        use std::io::Write;
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(file, "{}", json!({"type":"message","id":"a3","timestamp":"2026-01-01T00:00:06Z","message":{"role":"assistant","content":[{"type":"text","text":"All done."}]}})).unwrap();
        let append = read_session("pi-bolt", &id, "", 0);
        assert_eq!(append["cache"], "append");
        assert_eq!(append["messages"].as_array().unwrap().len(), 2);
        assert!(append["messages"][1]["text"].as_str().unwrap().contains("All done."));
        let _ = fs::remove_file(&path);
    }

    fn now_nanos() -> u128 {
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
    }


    #[test]
    fn omp_pick_latest_locates_project_session() {
        let base = std::env::temp_dir().join(format!("ons-omp-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let project = base.join("-Users-demo-project");
        let nested = project.join("2026-12-18T10-00-00Z_id");
        fs::create_dir_all(&nested).unwrap();
        let session = nested.join("chat.jsonl");
        fs::write(&session, "{\"type\":\"session\",\"cwd\":\"/Users/demo/project\"}\n").unwrap();
        let found = omp_pick_latest(&base, "", "/Users/demo/project");
        assert_eq!(found, Some(session));
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn reads_model_picker_options_from_claude_settings() {
        let settings = json!({
            "modelPicker": {
                "options": [
                    {"model": "group/auto[1m]", "label": "auto · routing group", "description": "via magpie"},
                    {"model": "zhipu/glm-5.4[1m]", "label": "GLM-5.4", "description": "via magpie"}
                ]
            }
        });
        let cat = catalog_from_model_picker(&settings).expect("picker");
        assert_eq!(cat["order"].as_array().unwrap().len(), 2);
        assert_eq!(cat["models"]["group/auto[1m]"]["name"], "auto · routing group");
        let controls = claude_controls_from(&cat, None);
        let models = controls["model"]["options"].as_array().unwrap();
        assert_eq!(models.len(), 2);
        assert!(models.iter().any(|m| m["value"] == "group/auto[1m]" && m["label"] == "auto · routing group"));
    }

    #[test]
    fn claude_local_slash_commands_appear_in_chat() {
        let lines = vec![
            json!({
                "type":"system","subtype":"local_command",
                "timestamp":"2026-01-01T00:00:01Z",
                "content":"<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>group/auto[1m]</command-args>"
            }).to_string(),
            json!({
                "type":"system","subtype":"local_command",
                "timestamp":"2026-01-01T00:00:02Z",
                "content":"<local-command-stdout>Set model to `auto · routing group`</local-command-stdout>"
            }).to_string(),
        ];
        let mut state = ClaudeState::new();
        let cat = json!({"models":{},"order":[],"aliases":{}});
        for line in lines {
            state.feed_line(&line, &cat);
        }
        let out = state.output(20);
        let msgs = out["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[0]["text"], "/model group/auto[1m]");
        assert_eq!(msgs[1]["role"], "assistant");
        assert_eq!(msgs[1]["text"], "Set model to `auto · routing group`");
    }
}
