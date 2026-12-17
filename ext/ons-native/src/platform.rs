//! M3: macOS native experience.
//! - Global double-Option (⌥⌥) hotkey through a CGEventTap listener thread
//! - Accessibility / Screen Recording permission probes and Settings deep links
//! - Point at it: interactive region capture through `screencapture -i`
//! - Local STT through an embedded Swift Speech + AVAudioEngine helper
//!
//! Non-macOS targets compile with clear "unsupported" responses.

use std::{
    fs,
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde_json::{Value, json};

use crate::llm::run_cli;
use crate::store::config_dir;

static EVENTS: Mutex<Vec<String>> = Mutex::new(Vec::new());
static LAST_STT: Mutex<Option<Value>> = Mutex::new(None);
static HOTKEY_STARTED: AtomicBool = AtomicBool::new(false);
static HOTKEY_RUNNING: AtomicBool = AtomicBool::new(false);
static HOTKEY_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn push_event(name: &str) {
    if let Ok(mut events) = EVENTS.lock() {
        events.push(name.to_owned());
        if events.len() > 64 {
            let drain = events.len() - 64;
            events.drain(0..drain);
        }
    }
}

pub fn poll_events_json() -> String {
    let mut events = Vec::new();
    if let Ok(mut queue) = EVENTS.lock() {
        events.append(&mut *queue);
    }
    json!({ "ok": true, "events": events }).to_string()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/* ------------------------------ macOS FFI ------------------------------ */

#[cfg(target_os = "macos")]
mod mac {
    use std::{
        ffi::c_void,
        sync::atomic::{AtomicBool, AtomicU64, Ordering},
        thread,
        time::Duration,
    };

    use super::{HOTKEY_ERROR, HOTKEY_RUNNING, HOTKEY_STARTED, push_event};
    use std::time::{SystemTime, UNIX_EPOCH};

    type CGEventTapProxy = *mut c_void;
    type CGEventRef = *mut c_void;
    type CFMachPortRef = *mut c_void;
    type CFRunLoopSourceRef = *mut c_void;
    type CFRunLoopRef = *mut c_void;
    type CFStringRef = *const c_void;
    type CFAllocatorRef = *const c_void;

    type CGEventTapCallBack = extern "C" fn(
        proxy: CGEventTapProxy,
        type_: u32,
        event: CGEventRef,
        user_info: *mut c_void,
    ) -> CGEventRef;

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn CGEventTapCreate(
            tap: u32,
            place: u32,
            options: u32,
            events_of_interest: u64,
            callback: CGEventTapCallBack,
            user_info: *mut c_void,
        ) -> CFMachPortRef;
        fn CGEventGetFlags(event: CGEventRef) -> u64;
        fn AXIsProcessTrusted() -> u8;
        fn CGPreflightScreenCaptureAccess() -> u8;
        fn CGRequestScreenCaptureAccess() -> u8;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFMachPortCreateRunLoopSource(
            allocator: CFAllocatorRef,
            port: CFMachPortRef,
            order: isize,
        ) -> CFRunLoopSourceRef;
        fn CFRunLoopGetCurrent() -> CFRunLoopRef;
        fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRun();
        static kCFRunLoopCommonModes: CFStringRef;
    }

    const K_CG_EVENT_FLAGS_CHANGED: u32 = 12;
    const K_CG_SESSION_EVENT_TAP: u32 = 1;
    const K_CG_HEAD_INSERT_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_TAP_OPTION_LISTEN_ONLY: u32 = 1;
    const K_CG_EVENT_FLAG_MASK_ALTERNATE: u64 = 0x0008_0000;
    const FLAGS_CHANGED_MASK: u64 = 1 << K_CG_EVENT_FLAGS_CHANGED;
    const DOUBLE_OPTION_WINDOW_MS: u64 = 380;

    static ALT_DOWN: AtomicBool = AtomicBool::new(false);
    static LAST_ALT_DOWN_MS: AtomicU64 = AtomicU64::new(0);

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    extern "C" fn event_tap_callback(
        _proxy: CGEventTapProxy,
        type_: u32,
        event: CGEventRef,
        _user_info: *mut c_void,
    ) -> CGEventRef {
        if type_ == K_CG_EVENT_FLAGS_CHANGED && !event.is_null() {
            let flags = unsafe { CGEventGetFlags(event) };
            let alt = (flags & K_CG_EVENT_FLAG_MASK_ALTERNATE) != 0;
            let was = ALT_DOWN.swap(alt, Ordering::SeqCst);
            if alt && !was {
                let now = now_ms();
                let last = LAST_ALT_DOWN_MS.load(Ordering::Relaxed);
                if last != 0 && now.saturating_sub(last) <= DOUBLE_OPTION_WINDOW_MS {
                    LAST_ALT_DOWN_MS.store(0, Ordering::Relaxed);
                    push_event("hotkey_double_option");
                } else {
                    LAST_ALT_DOWN_MS.store(now, Ordering::Relaxed);
                }
            }
        }
        event
    }

    pub fn accessibility_trusted() -> bool {
        unsafe { AXIsProcessTrusted() != 0 }
    }

    pub fn screen_recording_granted() -> bool {
        unsafe { CGPreflightScreenCaptureAccess() != 0 }
    }

    pub fn request_screen_recording() -> bool {
        unsafe { CGRequestScreenCaptureAccess() != 0 }
    }

    pub fn start_hotkey_listener() {
        if HOTKEY_STARTED
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let spawned = thread::Builder::new()
            .name("ons-option-hotkey".to_owned())
            .spawn(|| unsafe {
                if !accessibility_trusted() {
                    *HOTKEY_ERROR.lock().unwrap() =
                        Some("Accessibility permission is required for the global ⌥⌥ hotkey".to_owned());
                    HOTKEY_STARTED.store(false, Ordering::SeqCst);
                    HOTKEY_RUNNING.store(false, Ordering::SeqCst);
                    return;
                }
                let tap = CGEventTapCreate(
                    K_CG_SESSION_EVENT_TAP,
                    K_CG_HEAD_INSERT_EVENT_TAP,
                    K_CG_EVENT_TAP_OPTION_LISTEN_ONLY,
                    FLAGS_CHANGED_MASK,
                    event_tap_callback,
                    std::ptr::null_mut(),
                );
                if tap.is_null() {
                    *HOTKEY_ERROR.lock().unwrap() = Some(
                        "CGEventTapCreate failed — grant Accessibility / Input Monitoring to One".to_owned(),
                    );
                    HOTKEY_STARTED.store(false, Ordering::SeqCst);
                    HOTKEY_RUNNING.store(false, Ordering::SeqCst);
                    return;
                }
                let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
                if source.is_null() {
                    *HOTKEY_ERROR.lock().unwrap() =
                        Some("CFMachPortCreateRunLoopSource failed".to_owned());
                    HOTKEY_STARTED.store(false, Ordering::SeqCst);
                    HOTKEY_RUNNING.store(false, Ordering::SeqCst);
                    return;
                }
                let run_loop = CFRunLoopGetCurrent();
                CFRunLoopAddSource(run_loop, source, kCFRunLoopCommonModes);
                *HOTKEY_ERROR.lock().unwrap() = None;
                HOTKEY_RUNNING.store(true, Ordering::SeqCst);
                CFRunLoopRun();
                HOTKEY_RUNNING.store(false, Ordering::SeqCst);
            });
        if spawned.is_err() {
            HOTKEY_STARTED.store(false, Ordering::SeqCst);
            *HOTKEY_ERROR.lock().unwrap() = Some("could not spawn hotkey thread".to_owned());
        }
        let _ = Duration::from_millis(0);
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    pub fn accessibility_trusted() -> bool {
        false
    }
    pub fn screen_recording_granted() -> bool {
        false
    }
    pub fn request_screen_recording() -> bool {
        false
    }
    pub fn start_hotkey_listener() {}
}

/* ------------------------------ status ------------------------------ */

fn helper_paths() -> (PathBuf, PathBuf) {
    let dir = config_dir().join("bin");
    (dir.join("ons-stt.swift"), dir.join("ons-stt"))
}

fn ensure_stt_helper() -> Result<PathBuf, String> {
    let (source_path, binary_path) = helper_paths();
    let source = include_str!("../swift/ons-stt.swift");
    let existing = fs::read_to_string(&source_path).unwrap_or_default();
    if existing == source && binary_path.exists() {
        return Ok(binary_path);
    }
    let dir = source_path.parent().unwrap_or(&source_path);
    fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    fs::write(&source_path, source).map_err(|e| format!("write {}: {e}", source_path.display()))?;
    let tmp = dir.join(format!("ons-stt.tmp.{}", std::process::id()));
    let result = run_cli(
        "swiftc",
        &[
            "-O".to_owned(),
            "-o".to_owned(),
            tmp.display().to_string(),
            source_path.display().to_string(),
        ],
        Duration::from_secs(90),
    );
    match result {
        Ok(_) => {
            let _ = fs::remove_file(&binary_path);
            fs::rename(&tmp, &binary_path)
                .map_err(|e| format!("install stt helper {}: {e}", binary_path.display()))?;
            Ok(binary_path)
        }
        Err(error) => {
            let _ = fs::remove_file(&tmp);
            Err(format!("compile STT helper: {error}"))
        }
    }
}

fn parse_last_json(stdout: &str) -> Option<Value> {
    for line in stdout.lines().rev() {
        let line = line.trim();
        if line.starts_with('{') {
            if let Ok(value) = serde_json::from_str::<Value>(line) {
                return Some(value);
            }
        }
    }
    serde_json::from_str::<Value>(stdout.trim()).ok()
}

pub fn platform_status_json() -> String {
    let (_, helper_bin) = helper_paths();
    let captures = config_dir().join("captures");
    let stt = LAST_STT.lock().ok().and_then(|v| v.clone());
    let hotkey_error = HOTKEY_ERROR.lock().ok().and_then(|v| v.clone());
    json!({
        "ok": true,
        "platform": std::env::consts::OS,
        "isMacos": cfg!(target_os = "macos"),
        "accessibility": mac::accessibility_trusted(),
        "screenRecording": mac::screen_recording_granted(),
        "hotkeyRunning": HOTKEY_RUNNING.load(Ordering::SeqCst),
        "hotkeyError": hotkey_error,
        "sttCompiled": helper_bin.exists(),
        "sttHelper": helper_bin.display().to_string(),
        "stt": stt,
        "capturesDir": captures.display().to_string(),
    })
    .to_string()
}

pub fn start_hotkey_json() -> String {
    if cfg!(target_os = "macos") {
        mac::start_hotkey_listener();
    }
    platform_status_json()
}

pub fn open_permission_settings_json(kind: &str) -> String {
    if !cfg!(target_os = "macos") {
        return json!({ "ok": false, "error": "macOS permission settings are only available on macOS" }).to_string();
    }
    let pane = match kind.to_ascii_lowercase().as_str() {
        "accessibility" => "Privacy_Accessibility",
        "screen" | "screen-recording" => "Privacy_ScreenCapture",
        "microphone" | "mic" => "Privacy_Microphone",
        "speech" | "speech-recognition" => "Privacy_SpeechRecognition",
        other => return json!({ "ok": false, "error": format!("unknown permission pane: {other}") }).to_string(),
    };
    if kind.eq_ignore_ascii_case("screen") || kind.eq_ignore_ascii_case("screen-recording") {
        let _ = mac::request_screen_recording();
    }
    let url = format!("x-apple.systempreferences:com.apple.preference.security?{pane}");
    match std::process::Command::new("open").arg(&url).status() {
        Ok(status) if status.success() => json!({ "ok": true, "url": url }).to_string(),
        Ok(status) => json!({ "ok": false, "error": format!("open returned {status}") }).to_string(),
        Err(error) => json!({ "ok": false, "error": format!("open failed: {error}") }).to_string(),
    }
}

pub fn capture_region_json() -> String {
    if !cfg!(target_os = "macos") {
        return json!({ "ok": false, "error": "Point at it capture is only available on macOS" }).to_string();
    }
    if !mac::screen_recording_granted() {
        let _ = mac::request_screen_recording();
        return json!({
            "ok": false,
            "code": "screen_recording_permission_required",
            "error": "Screen Recording permission is required for Point at it. Grant it in System Settings, then try again.",
        })
        .to_string();
    }
    let dir = config_dir().join("captures");
    if let Err(error) = fs::create_dir_all(&dir) {
        return json!({ "ok": false, "error": format!("create {}: {error}", dir.display()) }).to_string();
    }
    let path = dir.join(format!("point-{}.png", now_millis()));
    let args: Vec<String> = vec![
        "-i".to_owned(),
        "-x".to_owned(),
        "-t".to_owned(),
        "png".to_owned(),
        path.display().to_string(),
    ];
    match run_cli("/usr/sbin/screencapture", &args, Duration::from_secs(120)) {
        Ok(_) => {
            let bytes = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if bytes == 0 {
                let _ = fs::remove_file(&path);
                json!({
                    "ok": false,
                    "code": "cancelled",
                    "error": "Selection cancelled or screen capture returned an empty image",
                })
                .to_string()
            } else {
                json!({
                    "ok": true,
                    "path": path.display().to_string(),
                    "bytes": bytes,
                })
                .to_string()
            }
        }
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

pub fn stt_check_json() -> String {
    if !cfg!(target_os = "macos") {
        return json!({ "ok": false, "error": "local STT is only available on macOS" }).to_string();
    }
    let helper = match ensure_stt_helper() {
        Ok(path) => path,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    match run_cli(
        &helper.display().to_string(),
        &["--check".to_owned()],
        Duration::from_secs(10),
    ) {
        Ok(stdout) => {
            let mut value = parse_last_json(&stdout).unwrap_or_else(|| json!({ "ok": false, "error": "helper returned no JSON" }));
            value["helper"] = json!(helper.display().to_string());
            value["compiled"] = json!(true);
            if let Ok(mut cached) = LAST_STT.lock() {
                *cached = Some(value.clone());
            }
            value.to_string()
        }
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

pub fn speech_listen_json(seconds: u32) -> String {
    if !cfg!(target_os = "macos") {
        return json!({ "ok": false, "error": "local STT is only available on macOS" }).to_string();
    }
    let helper = match ensure_stt_helper() {
        Ok(path) => path,
        Err(error) => return json!({ "ok": false, "error": error }).to_string(),
    };
    let seconds = seconds.clamp(2, 15);
    match run_cli(
        &helper.display().to_string(),
        &["--listen".to_owned(), seconds.to_string()],
        Duration::from_secs(seconds as u64 + 25),
    ) {
        Ok(stdout) => parse_last_json(&stdout)
            .map(|v| v.to_string())
            .unwrap_or_else(|| json!({ "ok": false, "error": format!("STT helper returned no JSON: {stdout}") }).to_string()),
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_last_json_line() {
        let output = "warning: something\n{\"ok\":true,\"text\":\"hello\"}\n";
        let value = parse_last_json(output).unwrap();
        assert_eq!(value["text"], "hello");
        assert_eq!(parse_last_json("not json"), None);
    }

    #[test]
    fn status_is_valid_json() {
        let value: Value = serde_json::from_str(&platform_status_json()).unwrap();
        assert_eq!(value["ok"], true);
        assert_eq!(value["platform"], std::env::consts::OS);
    }
}
