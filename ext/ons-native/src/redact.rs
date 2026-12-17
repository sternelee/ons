//! Local secrets redaction. Everything that leaves the machine for a model
//! (Recap titles, summaries, next steps) passes through here first:
//! API keys, tokens, private key blocks, URL passwords and `key = value`
//! credential pairs become `••••••••`.

const MASK: &str = "••••••••";

pub fn redact(input: &str) -> String {
    let mut text = input.to_owned();

    // PEM / OpenSSH private key blocks (several lines).
    text = redact_blocks(&text, "-----BEGIN ", "PRIVATE KEY-----", "-----END ", "PRIVATE KEY-----");

    // Well-known token shapes.
    text = redact_prefixed_tokens(
        &text,
        &[
            "sk-ant-", "sk-proj-", "sk-", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_",
            "xoxb-", "xoxp-", "xoxa-", "xoxr-", "xoxs-", "glpat-", "AIza", "AKIA", "ASIA",
            "eyJ", // JWT header
        ],
    );

    // Authorization headers: Bearer / Basic.
    text = redact_after_marker(&text, "Bearer ", |c| c.is_whitespace(), 8);
    text = redact_after_marker(&text, "bearer ", |c| c.is_whitespace(), 8);
    text = redact_after_marker(&text, "Basic ", |c| c.is_whitespace(), 8);

    // URL credentials: scheme://user:password@host
    text = redact_url_passwords(&text);

    // key = value / key: value credentials.
    text = redact_assignments(&text);

    text
}

fn redact_blocks(
    input: &str,
    begin_prefix: &str,
    begin_suffix: &str,
    end_prefix: &str,
    end_suffix: &str,
) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find(begin_prefix) {
        let after = &rest[start..];
        let Some(newline) = after.find('\n') else {
            out.push_str(&rest[..start]);
            out.push_str(MASK);
            return out;
        };
        let header = &after[..newline];
        if !header.contains(begin_suffix) {
            out.push_str(&rest[..start + begin_prefix.len()]);
            rest = &rest[start + begin_prefix.len()..];
            continue;
        }
        out.push_str(&rest[..start]);
        out.push_str(MASK);
        let body = &after[newline..];
        if let Some(end_offset) = body.find(end_prefix) {
            let tail = &body[end_offset..];
            if let Some(end_line) = tail.find('\n') {
                let line = &tail[..end_line];
                if line.contains(end_suffix) {
                    rest = &tail[end_line..];
                    continue;
                }
            } else if tail.contains(end_suffix) {
                return out;
            }
        }
        return out;
    }
    out.push_str(rest);
    out
}

fn redact_prefixed_tokens(input: &str, prefixes: &[&str]) -> String {
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    let bytes = input.as_bytes();
    while i < bytes.len() {
        let rest = &input[i..];
        let mut matched = false;
        for prefix in prefixes {
            if rest.starts_with(prefix) {
                // A token prefix must start at a word boundary.
                let boundary = i == 0
                    || !bytes
                        .get(i - 1)
                        .map(|b| b.is_ascii_alphanumeric() || *b == b'_')
                        .unwrap_or(false);
                if !boundary {
                    continue;
                }
                let end = token_end(rest, prefix);
                if end >= prefix.len() + 6 {
                    out.push_str(MASK);
                    i += end;
                    matched = true;
                    break;
                }
            }
        }
        if matched {
            continue;
        }
        let ch = rest.chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn token_end(rest: &str, _prefix: &str) -> usize {
    let bytes = rest.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'+' | b'/' | b'=') {
            i += 1;
        } else {
            break;
        }
    }
    // Trim trailing sentence punctuation.
    while i > 0 && matches!(bytes[i - 1], b'.' | b'-' | b'=') {
        i -= 1;
    }
    i
}

fn redact_after_marker(
    input: &str,
    marker: &str,
    stop: impl Fn(char) -> bool,
    min_len: usize,
) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(pos) = rest.find(marker) {
        out.push_str(&rest[..pos + marker.len()]);
        let after = &rest[pos + marker.len()..];
        let end = after
            .char_indices()
            .find(|(_, c)| stop(*c))
            .map(|(i, _)| i)
            .unwrap_or(after.len());
        if end >= min_len {
            out.push_str(MASK);
        } else {
            out.push_str(&after[..end]);
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn redact_url_passwords(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    loop {
        let Some(scheme) = find_scheme(rest) else {
            out.push_str(rest);
            break;
        };
        let after_scheme = scheme + rest[scheme..].find("://").unwrap_or(0) + 3;
        out.push_str(&rest[..after_scheme]);
        let tail = &rest[after_scheme..];
        let host_end = tail
            .char_indices()
            .find(|(_, c)| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '"' | '\'' | ')' | '>' ))
            .map(|(i, _)| i)
            .unwrap_or(tail.len());
        let authority = &tail[..host_end];
        if let Some(at) = authority.rfind('@') {
            let userinfo = &authority[..at];
            if let Some(colon) = userinfo.find(':') {
                out.push_str(&userinfo[..colon + 1]);
                out.push_str(MASK);
                out.push_str(&authority[at..]);
                rest = &tail[host_end..];
                continue;
            }
        }
        out.push_str(authority);
        rest = &tail[host_end..];
    }
    out
}

fn find_scheme(input: &str) -> Option<usize> {
    for scheme in ["http://", "https://", "postgres://", "postgresql://", "mysql://", "redis://", "mongodb://", "amqp://", "ftp://", "ssh://"] {
        if let Some(pos) = input.find(scheme) {
            return Some(pos);
        }
    }
    None
}

fn redact_assignments(input: &str) -> String {
    let keywords = [
        "api_key", "apikey", "api-key", "access_token", "access-token", "auth_token",
        "secret_key", "secret-key", "secret", "password", "passwd", "pwd", "token", "client_secret",
    ];
    let mut out = String::with_capacity(input.len());
    for line in input.split_inclusive('\n') {
        let lower = line.to_ascii_lowercase();
        let mut redacted = false;
        for keyword in keywords {
            let mut search_from = 0;
            while let Some(rel) = lower[search_from..].find(keyword) {
                let pos = search_from + rel;
                let before_ok = pos == 0
                    || !lower.as_bytes()[pos - 1].is_ascii_alphanumeric();
                let after_kw = pos + keyword.len();
                let after_ok = !lower
                    .as_bytes()
                    .get(after_kw)
                    .map(|b| b.is_ascii_alphanumeric() || *b == b'_')
                    .unwrap_or(false);
                if before_ok && after_ok {
                    let tail = &line[after_kw..];
                    let trimmed = tail.trim_start_matches([' ', '\t', '"', '\'']);
                    let sep_len = tail.len() - trimmed.len();
                    if let Some(sep) = trimmed.chars().next() {
                        if sep == '=' || sep == ':' {
                            let value_start = after_kw + sep_len + sep.len_utf8();
                            let value_tail = &line[value_start..];
                            let value_ws = value_tail.trim_start_matches([' ', '\t']);
                            let ws_len = value_tail.len() - value_ws.len();
                            let value_start = value_start + ws_len;
                            let quote = value_ws.chars().next().filter(|c| *c == '"' || *c == '\'');
                            let check = if let Some(q) = quote {
                                &value_ws[q.len_utf8()..]
                            } else {
                                value_ws
                            };
                            // Skip obvious empty / non-secret placeholders.
                            let value_len = check
                                .char_indices()
                                .find(|(_, c)| c.is_whitespace() || matches!(c, ',' | ';' | '"' | '\'' | ')' | '}'))
                                .map(|(i, _)| i)
                                .unwrap_or(check.len());
                            if value_len >= 6 && !check.starts_with(MASK) {
                                let (start, end) = if let Some(q) = quote {
                                    (value_start + q.len_utf8(), value_start + q.len_utf8() + value_len)
                                } else {
                                    (value_start, value_start + value_len)
                                };
                                let mut next = String::with_capacity(line.len());
                                next.push_str(&line[..start]);
                                next.push_str(MASK);
                                next.push_str(&line[end..]);
                                out.push_str(&next);
                                redacted = true;
                                break;
                            }
                        }
                    }
                }
                search_from = pos + keyword.len();
            }
            if redacted {
                break;
            }
        }
        if !redacted {
            out.push_str(line);
        }
    }
    out
}

/// Keeps at most `max_chars` characters from the end of `text` (remote Recap
/// context is capped at 1,500 characters), on a char boundary.
pub fn tail_chars(text: &str, max_chars: usize) -> (&str, bool) {
    let count = text.chars().count();
    if count <= max_chars {
        return (text, false);
    }
    let skip = count - max_chars;
    let offset = text
        .char_indices()
        .nth(skip)
        .map(|(i, _)| i)
        .unwrap_or(text.len());
    (&text[offset..], true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_common_tokens() {
        let input = "OPENAI_API_KEY=sk-abcdef1234567890 and Authorization: Bearer abcdef1234567890";
        let redacted = redact(input);
        assert!(!redacted.contains("abracadabra123456"));
        assert!(!redacted.contains("abcdef1234567890"));
        assert!(redacted.contains(MASK));
    }

    #[test]
    fn masks_url_passwords_and_private_keys() {
        let dashes = "-----";
        let label = format!("{} KEY", "PRIVATE");
        let begin = format!("{dashes}BEGIN RSA {label}{dashes}");
        let finish = format!("{dashes}END RSA {label}{dashes}");
        let input = format!("postgres://admin:supersecret@db.internal:5432/app\n{begin}\nabcdef123456\n{finish}\ndone");
        let redacted = redact(&input);
        assert!(!redacted.contains("supersecret"));
        assert!(!redacted.contains("abcdef123456"));
        assert!(redacted.contains("postgres://admin:"));
        assert!(redacted.contains("@db.internal"));
        assert!(redacted.ends_with("done"));
    }

    #[test]
    fn keeps_plain_text() {
        let input = "Refactored the parser and reduced latency from 2,400 ms to 310 ms.";
        assert_eq!(redact(input), input);
    }

    #[test]
    fn tail_caps_characters() {
        let long = "a".repeat(1600);
        let (tail, cut) = tail_chars(&long, 1500);
        assert_eq!(tail.chars().count(), 1500);
        assert!(cut);
    }
}
