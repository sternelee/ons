//! Visual Recap + Next Steps. The terminal tail is capped at 1,500 characters
//! and redacted locally before any heuristic or model sees it.

use serde_json::{Value, json};

use crate::redact::{redact, tail_chars};

fn first_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.chars().all(|c| c == '─' || c == '━' || c == '-'))
        .map(str::to_owned)
}

fn is_terminal_chrome(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return true;
    }
    // Claude Code's welcome logo is drawn with Unicode block glyphs; when a
    // terminal tail is flattened into a recap sentence those shapes split
    // around the banner text ("Claude Code v…", model, billing, cwd).
    let block_glyphs = trimmed
        .chars()
        .filter(|c| matches!(c, '▐' | '▛' | '█' | '▜' | '▌' | '▝' | '▘' | '▖' | '▗' | '▚' | '▞' | '▙' | '▟'))
        .count();
    if block_glyphs >= 2 {
        return true;
    }
    if trimmed.starts_with('▐') || trimmed.starts_with('▝') || trimmed.starts_with('▘') {
        return true;
    }
    if trimmed.contains("Claude Code v")
        || trimmed.contains("API Usage Billing")
        || trimmed.contains("routing group")
    {
        return true;
    }
    // Bare terminal prompt / cwd banner line (e.g. "~/www/github/ons >").
    let stripped = trimmed.trim_end_matches('>').trim();
    if stripped.starts_with("~/") && !stripped.contains(' ') {
        return true;
    }
    false
}

fn clean_preview(text: &str, max: usize) -> String {
    let flat = text
        .lines()
        .map(str::trim)
        .filter(|l| !is_terminal_chrome(l))
        .collect::<Vec<_>>()
        .join(" ");
    let flat = flat
        .trim_start_matches(|c: char| c == '⏺' || c == '✳' || c == '•' || c == '·')
        .trim();
    if flat.chars().count() <= max {
        flat.to_owned()
    } else {
        let cut: String = flat.chars().take(max).collect();
        format!("{}…", cut.trim_end())
    }
}

fn extract_metrics(text: &str) -> Vec<String> {
    let mut metrics: Vec<String> = Vec::new();
    let tokens: Vec<&str> = text.split_whitespace().collect();
    for pair in tokens.windows(2) {
        let (num, unit) = (pair[0].trim_matches(|c: char| !c.is_ascii_digit() && c != '.' && c != ','), pair[1]);
        if num.is_empty() {
            continue;
        }
        let unit_clean = unit.trim_matches(|c: char| !c.is_ascii_alphabetic());
        if matches!(unit_clean, "ms" | "s" | "seconds" | "tests" | "passed" | "failed" | "files" | "line" | "lines") {
            let item = format!("{num} {unit_clean}");
            if !metrics.contains(&item) {
                metrics.push(item);
            }
        }
        if metrics.len() >= 4 {
            break;
        }
    }
    // Percentage changes like "↓87%".
    for token in tokens {
        if token.contains('%') && token.chars().any(|c| c.is_ascii_digit()) {
            let clean = token.trim_matches(|c: char| !c.is_ascii_digit() && c != '%' && c != '↑' && c != '↓');
            if !clean.is_empty() && clean.contains('%') && !metrics.iter().any(|m| m == clean) {
                metrics.push(clean.to_owned());
            }
            if metrics.len() >= 6 {
                break;
            }
        }
    }
    metrics
}

fn next_steps(text: &str) -> Vec<String> {
    let lower = text.to_ascii_lowercase();
    let mut steps = Vec::new();
    if lower.contains("test") || lower.contains("fail") || lower.contains("error") {
        steps.push("Run the test suite".to_owned());
    }
    if lower.contains("diff") || lower.contains("changed") || lower.contains("refactor") || lower.contains("implement") {
        steps.push("Review the diff".to_owned());
    }
    if steps.len() < 2 && (lower.contains("review") || lower.contains("risk") || lower.contains("security")) {
        steps.push("Ask for a focused review".to_owned());
    }
    if steps.is_empty() {
        steps.push("Continue with the next step".to_owned());
        steps.push("Ask for a summary of the changes".to_owned());
    } else if steps.len() == 1 {
        steps.push("Continue with the next step".to_owned());
    }
    steps.truncate(2);
    steps
}

/// `recap(agent, cwd, tail)` → `{ title, summary, metrics, nextSteps, redacted, truncated, chars }`.
pub fn build(agent: &str, cwd: &str, tail: &str) -> Value {
    let (capped, truncated) = tail_chars(tail, 1500);
    let safe = redact(capped);
    let project = cwd
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("workspace");
    let label = if agent.is_empty() { "agent" } else { agent };
    let subject = first_line(&safe).unwrap_or_else(|| format!("{label} · {project}"));
    let title = format!("{} · {}", label, clean_preview(&subject, 42));
    let summary = clean_preview(&safe, 220);
    let metrics = extract_metrics(&safe);
    let steps = next_steps(&safe);
    let lower = safe.to_ascii_lowercase();
    let (kind, completion) = if lower.contains("waiting for approval")
        || lower.contains("needs your permission")
        || lower.contains("allow ")
        || lower.contains("approve")
        || lower.contains("trust this folder")
    {
        ("question", 0.4)
    } else if lower.contains("tests pass")
        || lower.contains("all tests")
        || lower.contains("done")
        || lower.contains("completed")
        || lower.contains("passed")
    {
        ("done", 0.9)
    } else {
        ("info", 0.6)
    };
    let mut items: Vec<Value> = Vec::new();
    let sentences = summary
        .split(". ")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(3)
        .collect::<Vec<_>>();
    if sentences.is_empty() {
        items.push(json!({ "kind": kind, "text": summary }));
    } else {
        for (i, sentence) in sentences.iter().enumerate() {
            let text = if sentence.ends_with('.') { (*sentence).to_owned() } else { format!("{sentence}.") };
            items.push(json!({ "kind": if i == 0 { kind } else { "info" }, "text": text }));
        }
    }
    json!({
        "title": title,
        "project": project,
        "summary": summary,
        "metrics": metrics,
        "nextSteps": steps,
        "redacted": safe != capped,
        "truncated": truncated,
        "chars": safe.chars().count(),
        "completionProbability": completion,
        "items": items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caps_context_at_1500_chars() {
        let long = "x".repeat(3000);
        let value = build("claude", "/tmp/demo", &long);
        assert_eq!(value["chars"], 1500);
        assert_eq!(value["truncated"], true);
    }

    #[test]
    fn extracts_metrics_and_steps() {
        let value = build(
            "codex",
            "/repo/app",
            "Refactored parser: 2,400 ms -> 310 ms ↓87%\nAll tests passed. Review the diff.",
        );
        assert!(value["metrics"].as_array().unwrap().len() >= 1);
        assert!(value["nextSteps"].as_array().unwrap().len() <= 2);
    }
    #[test]
    fn strips_claude_banner_logo_from_recap() {
        let tail = "▐▛███▜▌   Claude Code v2.1.348\n▝▜█████▛▘  auto · routing group · API Usage Billing\n  ▘▘ ▝▝    ~/www/github/ons >\n● Hi! What can I help you with in ons? Also, I notice this project does…";
        let value = build("claude", "/Users/you/www/github/ons", tail);
        let summary = value["summary"].as_str().unwrap();
        assert!(!summary.contains("▐"), "summary: {summary}");
        assert!(!summary.contains("Claude Code v"), "summary: {summary}");
        assert!(!summary.contains("API Usage Billing"), "summary: {summary}");
        assert!(summary.contains("Hi! What can I help you with in ons?"), "summary: {summary}");
    }

}
