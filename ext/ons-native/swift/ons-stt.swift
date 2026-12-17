// One's local speech-to-text helper (macOS Speech + AVAudioEngine).
// Prints exactly one JSON object: { ok, text, error?, microphone, speech }.
import Foundation
import Speech
import AVFoundation

func emit(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object, options: []),
       let text = String(data: data, encoding: .utf8) {
        print(text)
    }
}

func statusName(_ status: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not_determined"
    @unknown default: return "unknown"
    }
}

func statusName(_ status: AVAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not_determined"
    @unknown default: return "unknown"
    }
}

func waitUntil(_ timeout: TimeInterval, _ condition: () -> Bool) {
    let deadline = Date().addingTimeInterval(timeout)
    while !condition() && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }
}

let args = CommandLine.arguments
let checkOnly = args.contains("--check")
var seconds = 5.0
if let index = args.firstIndex(of: "--listen"), index + 1 < args.count, let value = Double(args[index + 1]) {
    seconds = min(max(value, 2.0), 15.0)
}
var localeId = "en-US"
if let index = args.firstIndex(of: "--locale"), index + 1 < args.count {
    localeId = args[index + 1]
}

var requested = false
if SFSpeechRecognizer.authorizationStatus() == .notDetermined && !checkOnly {
    requested = true
    SFSpeechRecognizer.requestAuthorization { _ in }
    waitUntil(6.0) { SFSpeechRecognizer.authorizationStatus() != .notDetermined }
}
if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined && !checkOnly {
    requested = true
    AVCaptureDevice.requestAccess(for: .audio) { _ in }
    waitUntil(6.0) { AVCaptureDevice.authorizationStatus(for: .audio) != .notDetermined }
}

let speech = SFSpeechRecognizer.authorizationStatus()
let microphone = AVCaptureDevice.authorizationStatus(for: .audio)
let base: [String: Any] = [
    "microphone": statusName(microphone),
    "speech": statusName(speech),
]

if checkOnly {
    var out = base
    out["ok"] = true
    out["text"] = ""
    emit(out)
    exit(0)
}

guard speech == .authorized else {
    var out = base
    out["ok"] = false
    out["text"] = ""
    out["error"] = "Speech recognition permission is not authorized"
    emit(out)
    exit(0)
}
guard microphone == .authorized else {
    var out = base
    out["ok"] = false
    out["text"] = ""
    out["error"] = "Microphone permission is not authorized"
    emit(out)
    exit(0)
}
guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)), recognizer.isAvailable else {
    var out = base
    out["ok"] = false
    out["text"] = ""
    out["error"] = "Speech recognizer is not available for locale \(localeId)"
    emit(out)
    exit(0)
}

let request = SFSpeechAudioBufferRecognitionRequest()
request.shouldReportPartialResults = true
if recognizer.supportsOnDeviceRecognition {
    request.requiresOnDeviceRecognition = true
}

let engine = AVAudioEngine()
let input = engine.inputNode
let format = input.inputFormat(forBus: 0)
input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
    request.append(buffer)
}

var finalText = ""
var lastError = ""
var finished = false

do {
    engine.prepare()
    try engine.start()
} catch {
    var out = base
    out["ok"] = false
    out["text"] = ""
    out["error"] = "Audio engine failed: \(error.localizedDescription)"
    emit(out)
    exit(0)
}

let task = recognizer.recognitionTask(with: request) { result, error in
    if let result = result {
        finalText = result.bestTranscription.formattedString
        if result.isFinal { finished = true }
    }
    if let error = error {
        lastError = error.localizedDescription
        finished = true
    }
}

RunLoop.main.run(until: Date().addingTimeInterval(seconds))
engine.stop()
input.removeTap(onBus: 0)
request.endAudio()
waitUntil(1.2) { finished || Task.isCancelled }
task.cancel()

var out = base
out["ok"] = true
out["text"] = finalText.trimmingCharacters(in: .whitespacesAndNewlines)
if !lastError.isEmpty { out["error"] = lastError }
emit(out)
