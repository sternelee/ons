import { setFontScale, signal, Text, View, Scroll, windowSize } from "nsh";
import { Input } from "nsh/base";
import { Btn, C, Divider, KeyCap, Label, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
import { DISPLAY_STYLES, displayStyle, type DisplayStyle } from "./theme";
import type { OneStore } from "./store";

function Row(props: { label: string; value: string; mono?: boolean; valueColor?: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 5 }}>
      <Text style={{ width: 132, fontSize: 11.5, color: C.muted, flexShrink: 0 }}>{props.label}</Text>
      <Text
       
        style={{
          flex: 1,
          fontSize: 11.5,
          lineHeight: 17,
          color: props.valueColor ?? C.soft,
          fontFamily: props.mono ? C.mono : undefined,
        }}
      >
        {props.value}
      </Text>
    </View>
  );
}

function Shortcut(props: { keys: string[]; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3 }}>
      <Each of={props.keys} key="index">
        {(k) => <KeyCap label={k()} />}
      </Each>
      <Text style={{ fontSize: 11.5, color: C.soft, marginLeft: 4 }}>{props.label}</Text>
    </View>
  );
}

const LLM_PROVIDERS: Array<{ id: string; name: string; desc: string; model: string }> = [
  { id: "heuristic", name: "Local heuristic", desc: "No network. Deterministic local recap and routing rules.", model: "local-rules" },
  { id: "openai", name: "OpenAI", desc: "Chat Completions API with JSON mode.", model: "gpt-4o-mini" },
  { id: "anthropic", name: "Anthropic", desc: "Messages API.", model: "claude-3-5-haiku-latest" },
  { id: "openrouter", name: "OpenRouter", desc: "OpenAI-compatible endpoint.", model: "openai/gpt-4o-mini" },
  { id: "claude-cli", name: "Claude CLI", desc: "Local `claude -p`, uses your existing subscription.", model: "claude-cli" },
];

function LlmSettings(props: { store: OneStore }) {
  const s = props.store;
  const cfg = () => s.llmConfig();
  const initial = cfg();
  const provider = signal(initial.provider);
  const model = signal(initial.model);
  const baseUrl = signal(initial.baseUrl);
  const apiKey = signal("");
  const selected = () => LLM_PROVIDERS.find((p) => p.id === provider()) ?? LLM_PROVIDERS[0];
  const statusColor = () => (cfg().configured ? "#9BE7B7" : cfg().provider === "heuristic" ? C.soft : "#FFD48A");
  const statusText = () => {
    const c = cfg();
    if (c.provider === "heuristic") return "local heuristic active — no request leaves this machine";
    if (!c.configured) return "not ready — add an API key or set a compatible base URL";
    if (c.provider === "claude-cli") return "ready — local Claude CLI will be invoked";
    return c.hasKey ? `ready — key loaded from ${c.keySource === "env" ? "environment" : "llm.json"}` : "ready — custom endpoint without key";
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Label>AI PROVIDER · BYOK</Label>
        <View style={{ flex: 1 }} />
        <Pill
          label={cfg().configured ? `${cfg().provider} · ${cfg().model}` : "LOCAL HEURISTIC"}
          color={statusColor()}
          bg="#2F2F33"
        />
      </View>
      <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 10 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Each of={LLM_PROVIDERS} key={(p) => p.id}>
            {(p) => (
              <View
                role="button"
                accessibilityLabel={`Provider ${p().name}`}
                onPress={() => {
                  provider.set(p().id);
                  model.set(p().model);
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: provider() === p().id ? "#45454A" : "#2E2E31",
                  borderWidth: 1,
                  borderColor: provider() === p().id ? C.accent : C.border,
                }}
              >
                <Text style={{ fontSize: 11.5, fontWeight: "600", color: provider() === p().id ? "#ECECEF" : C.soft }}>
                  {p().name}
                </Text>
              </View>
            )}
          </Each>
        </View>

        <Text style={{ fontSize: 11.5, color: C.muted, lineHeight: 17 }}>
          {selected().desc} API keys are stored locally in <Text style={{ fontFamily: C.mono, color: C.soft }}>~/.config/nsh-one/llm.json</Text> with 0600 permissions and are never returned to the UI. Environment fallback: <Text style={{ fontFamily: C.mono, color: C.soft }}>OPENAI_API_KEY / ANTHROPIC_API_KEY / OPENROUTER_API_KEY</Text>.
        </Text>

        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
            <Label>MODEL</Label>
            <Input
              testID="llm-model"
              value={model()}
              onChange={(e) => model.set(e.value)}
              placeholder={selected().model}
              focusStyle={{ borderColor: "#6E6E76" }}
              style={inputStyle()}
            />
          </View>
          <View style={{ flex: 1, minWidth: 220, gap: 4 }}>
            <Label>BASE URL (OPTIONAL)</Label>
            <Input
              testID="llm-base-url"
              value={baseUrl()}
              onChange={(e) => baseUrl.set(e.value)}
              placeholder={provider() === "anthropic" ? "https://api.anthropic.com/v1/messages" : "https://api.openai.com/v1/chat/completions"}
              focusStyle={{ borderColor: "#6E6E76" }}
              style={inputStyle()}
            />
          </View>
        </View>

        <View style={{ gap: 4 }}>
          <Label>API KEY</Label>
          <Input
            testID="llm-api-key"
            value={apiKey()}
            onChange={(e) => apiKey.set(e.value)}
            masked
            placeholder={cfg().hasKey ? "•••••••• saved · leave empty to keep" : "paste API key (or set env var)"}
            focusStyle={{ borderColor: "#6E6E76" }}
            style={inputStyle()}
          />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: cfg().configured ? C.green : C.amber }} />
          <Text style={{ fontSize: 11.5, color: statusColor(), flex: 1 }}>{statusText()}</Text>
          <Btn
            label="Clear saved key"
            small
            onPress={() => {
              s.saveLlmConfig(provider(), model(), "-", baseUrl());
              apiKey.set("");
            }}
          />
          <Btn label="Regenerate recaps" small onPress={s.regenerateRecaps} />
          <Btn
            label="Save AI settings"
            primary
            small
            onPress={() => {
              s.saveLlmConfig(provider(), model(), apiKey(), baseUrl());
              apiKey.set("");
            }}
          />
        </View>
        <Text style={{ fontSize: 10.5, color: C.faint }}>
          Prompts are redacted locally and capped (Recap tail 1,500 chars, router tails 600 chars per agent). Never sent when provider is Local heuristic.
        </Text>
      </View>
    </View>
  );
}

function inputStyle(): object {
  return {
    height: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: C.inputBg,
    borderWidth: 1,
    borderColor: C.border,
    fontSize: 12,
    color: C.text,
    placeholderColor: C.faint,
    caretColor: C.accent,
    selectionColor: "rgba(91,157,255,0.3)",
  };
}

export function RemoteSettings(props: { store: OneStore }) {
  const s = props.store;
  const r = () => s.remote();
  const host = () => r().host;
  const device = () => r().device;
  const res = () => s.remoteResult();
  const shortKey = (key: string) => (key.length > 22 ? `${key.slice(0, 12)}…${key.slice(-6)}` : key);
  const devices = () => host()?.approvedDevices ?? [];
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Label>REMOTE & E2EE · M4</Label>
        <View style={{ flex: 1 }} />
        <Pill
          label={r().ok ? `AES-256-GCM · KEY V${host()?.keyVersion ?? 1}` : "REMOTE UNAVAILABLE"}
          color={r().ok ? "#9BE7B7" : "#FFD48A"}
          bg="#2F2F33"
        />
      </View>
      <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 10 }}>
        <If when={!r().ok}>
          <Text style={{ fontSize: 11.5, color: "#FFD48A" }}>{r().error ?? "Could not load remote device state"}</Text>
        </If>
        <If when={r().ok}>
          <View style={{ gap: 4 }}>
            <Row label="device id" value={shortKey(device()?.deviceId ?? "")} mono />
            <Row label="signing key" value={`Ed25519 · ${shortKey(device()?.signPublicKey ?? "")}`} mono />
            <Row label="wrapping key" value={`X25519 · ${shortKey(device()?.wrapPublicKey ?? "")}`} mono />
            <Row label="key backend" value={`${device()?.backend ?? "software"}${device()?.secureEnclave ? " · Secure Enclave" : ""}`} />
            <Row label="content key" value={`${host()?.keyId ?? ""} · v${host()?.keyVersion ?? 1} · ${host()?.approvedCount ?? 0} approved device(s)`} mono />
            <Row label="key files" value={`${r().devicePath ?? ""} · ${r().remotePath ?? ""}`} mono />
          </View>
        </If>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Btn
            label={s.remoteBusy() ? "Working…" : "Pair demo iPhone"}
            tone="accent"
            small
            disabled={s.remoteBusy()}
            onPress={() => s.pairDemoDevice("Demo iPhone")}
          />
          <Btn
            label="Pair demo browser"
            tone="accent"
            small
            disabled={s.remoteBusy()}
            onPress={() => s.pairDemoDevice("Demo Browser")}
          />
          <Text style={{ fontSize: 10.5, color: C.faint, flex: 1 }}>
            New devices must present public keys + the same 16-digit code; the trusted Mac signs a certificate and wraps the content key.
          </Text>
        </View>

        <If when={devices().length === 0}>
          <Text style={{ fontSize: 11.5, color: C.muted }}>
            No devices approved yet. Pair a demo device or call Ons.remotePairingCode / Ons.remoteApproveDevice from the pairing flow.
          </Text>
        </If>

        <Each of={devices()} key={(d) => d.deviceId}>
          {(item) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", padding: 9, borderRadius: 8, backgroundColor: C.subtleBg, borderWidth: 1, borderColor: C.border }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.green }} />
              <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: C.text }}>{item().name}</Text>
                  <If when={item().demo}>
                    <Pill label="DEMO" color="#FFD48A" bg={C.amberSoft} />
                  </If>
                </View>
                <Text style={{ fontSize: 10.5, color: C.muted, fontFamily: C.mono }}>
                  {shortKey(item().deviceId)} · code {item().code} · key {item().keyId}
                </Text>
              </View>
              <If when={item().demo}>
                <Btn label="Test E2EE" small onPress={() => s.demoE2ee(item().deviceId)} />
                <Btn label="Test command" small onPress={() => s.testRemoteCommand(item().deviceId)} />
              </If>
              <Btn label="Remove & rotate" small tone="danger" disabled={s.remoteBusy()} onPress={() => s.removeRemoteDevice(item().deviceId)} />
            </View>
          )}
        </Each>

        <If when={res() !== null}>
          <View
            style={{
              padding: 10,
              borderRadius: 8,
              backgroundColor: res()?.ok ? C.greenSoft : C.redSoft,
              borderWidth: 1,
              borderColor: res()?.ok ? "#1F5136" : "#5A2424",
              gap: 3,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: res()?.ok ? "#9BE7B7" : "#FFB3B3" }}>{res()?.title}</Text>
            <Text style={{ fontSize: 11, lineHeight: 16, color: C.soft, fontFamily: C.mono }}>{res()?.detail}</Text>
          </View>
        </If>

        <View style={{ gap: 4, padding: 9, borderRadius: 8, backgroundColor: C.codeBg, borderWidth: 1, borderColor: C.border }}>
          <Label>SELF-HOSTED RELAY + LINUX OUTBOUND CONNECTOR</Label>
          <Text style={{ fontSize: 10.5, lineHeight: 16, color: C.muted, fontFamily: C.mono }}>
            ons-relay --listen 0.0.0.0:8787 --token RELAY_TOKEN{"\n"}
            ons-connector --relay ws://relay.example.com:8787 --token RELAY_TOKEN --host-id linux-vps{"\n"}
            # open http://relay:8787 on desktop or phone browser · wss:// via TLS reverse proxy{"\n"}
            # connector dials out only; no inbound port
            # or in Ons desktop: Machines → Share this device (acts as connector)
          </Text>
          <Text style={{ fontSize: 10.5, lineHeight: 16, color: C.faint }}>
            Web & mobile browser: the relay serves a responsive UI to view agent status, read conversations / terminal
            output and reply. Commands carry Ed25519 signature + timestamp + unique command id; payloads use
            AES-256-GCM content keys; replay and expired commands are rejected. Protect the relay with --token and TLS
            (reverse proxy or Tailscale).
          </Text>
        </View>
      </View>
    </View>
  );
}

function MacNativeSettings(props: { store: OneStore }) {
  const s = props.store;
  const p = () => s.platform();
  const speech = () => p().stt?.speech ?? "not checked";
  const mic = () => p().stt?.microphone ?? "not checked";
  const granted = (v: boolean) => (v ? "#9BE7B7" : "#FFD48A");
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Label>MACOS NATIVE EXPERIENCE · M3</Label>
        <View style={{ flex: 1 }} />
        <Pill
          label={p().hotkeyRunning ? "⌥⌥ LISTENING" : "⌥⌥ INACTIVE"}
          color={p().hotkeyRunning ? "#9BE7B7" : "#FFD48A"}
          bg="#2F2F33"
        />
      </View>
      <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 9 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p().hotkeyRunning ? C.green : C.amber }} />
          <Text style={{ fontSize: 11.5, color: granted(p().hotkeyRunning), flex: 1 }}>
            Global hotkey: {p().isMacos ? (p().hotkeyRunning ? "double Option (⌥⌥) listener is running" : p().hotkeyError ?? "not running") : "macOS only"}
          </Text>
          <Btn label="Retry ⌥⌥ listener" small onPress={() => s.platformRefresh(true)} />
          <Btn label="Open Accessibility settings" small onPress={() => s.openPermission("accessibility")} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p().accessibility ? C.green : C.amber }} />
          <Text style={{ fontSize: 11.5, color: granted(p().accessibility), flex: 1 }}>
            Accessibility: {p().accessibility ? "granted" : "not granted — required for CGEventTap double Option"}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p().screenRecording ? C.green : C.amber }} />
          <Text style={{ fontSize: 11.5, color: granted(p().screenRecording), flex: 1 }}>
            Screen Recording: {p().screenRecording ? "granted — Point at it can capture a selected region" : "not granted — required for Point at it"}
          </Text>
          <Btn label="Open Screen Recording settings" small onPress={() => s.openPermission("screen")} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: p().sttCompiled ? C.green : C.amber }} />
          <Text style={{ fontSize: 11.5, color: granted(p().sttCompiled), flex: 1 }}>
            Local STT: {p().sttCompiled ? `helper compiled · mic ${mic()} · speech ${speech()}` : "helper compiles on demand with swiftc"}
          </Text>
          <Btn label="Prepare STT" small onPress={s.prepareSpeech} />
          <Btn label="Open Microphone settings" small onPress={() => s.openPermission("microphone")} />
          <Btn label="Open Speech settings" small onPress={() => s.openPermission("speech")} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.accent }} />
          <Text style={{ fontSize: 11.5, color: C.soft, flex: 1 }}>
            Edge HUD: floating NSH overlay window (always on top, taskbar hidden, transparent) shows one coloured dot per active agent; clicking a dot selects the agent and focuses the main window.
          </Text>
        </View>
        <Text style={{ fontSize: 10.5, color: C.faint, fontFamily: C.mono }}>
          captures: {p().capturesDir || "~/.config/nsh-one/captures"} · helper: {p().sttHelper || "not compiled"}
        </Text>
        <If when={s.voiceError() !== null}>
          <Text style={{ fontSize: 11, color: "#FFD48A" }}>{s.voiceError()}</Text>
        </If>
      </View>
    </View>
  );
}

export function SettingsPanel(props: { store: OneStore }) {
  const s = props.store;
  const info = () => s.info();
  const env = () => s.snap();
  const state = () => s.state();
  const tab = signal<"general" | "recaps" | "native" | "security">("general");
  const panelPad = () => (windowSize().width < 520 ? 12 : 28);
  const TABS: Array<{ id: "general" | "recaps" | "native" | "security"; label: string }> = [
    { id: "general", label: "General" },
    { id: "recaps", label: "Recaps & AI" },
    { id: "native", label: "Native" },
    { id: "security", label: "Machines & Security" },
  ];

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        backgroundColor: C.scrim,
        alignItems: "center",
        justifyContent: "center",
        padding: panelPad(),
        zIndex: 100,
      }}
    >
      <View
        style={{
          width: 780,
          maxWidth: "100%",
          maxHeight: "92%",
          backgroundColor: C.panel,
          backdropFilter: C.blur,
          glassEffect: C.glassEffect,
          glassTintColor: C.glassTint,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: C.borderStrong,
          overflow: "hidden",
          boxShadow: C.modalShadow ?? [{ x: 0, y: 20, blur: 44, color: "#00000066" }],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: C.text, flex: 1 }}>Settings</Text>
          <Pill label="NSH MIXED · RUST + TSX" color="#ECECEF" bg="#303035" />
          <Btn label="Close" small onPress={s.closeSettings} />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap", paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.border, backgroundColor: C.subtleBg }}>
          <Each of={TABS} key={(t) => t.id}>
            {(item) => (
              <View
                role="button"
                accessibilityLabel={`Settings tab ${item().label}`}
                onPress={() => tab.set(item().id)}
                hoverStyle={{ backgroundColor: C.hoverBg }}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 8,
                  backgroundColor: tab() === item().id ? "#45454A" : "transparent",
                  borderWidth: 1,
                  borderColor: tab() === item().id ? "#6E6E76" : "transparent",
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: tab() === item().id ? "700" : "500", color: tab() === item().id ? "#ECECEF" : C.muted }}>
                  {item().label}
                </Text>
              </View>
            )}
          </Each>
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10, color: C.faint }}>v1.0 · local-first</Text>
        </View>

        <Scroll style={{ maxHeight: 590 }} contentStyle={{ padding: 20, gap: 16 }}>
          <If when={tab() === "general"}>
            <View style={{ gap: 16 }}>
              <View style={{ gap: 8 }}>
                <Label>APPEARANCE · THEME, SOUND AND TALK KEY</Label>
                <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 10 }}>
                  <Text style={{ fontSize: 11.5, color: C.muted, lineHeight: 17 }}>
                    Theme, how Ons looks and sounds, and the key you talk to it with. The Inbox uses the system dark
                    control-plane surface and follows the selected text scale.
                  </Text>
                  <View style={{ gap: 8 }}>
                    <Label>DISPLAY STYLE</Label>
                    <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                      <Each of={DISPLAY_STYLES} key={(o) => o.id}>
                        {(opt) => {
                          const active = () => (s.state().settings.displayStyle ?? displayStyle()) === opt().id;
                          const icon = () => {
                            const id = opt().id as DisplayStyle;
                            return id === "default" ? AppIcons.Monitor : id === "frosted" ? AppIcons.Droplets : AppIcons.GlassWater;
                          };
                          return (
                            <View
                              role="button"
                              accessibilityLabel={`Display style ${opt().label}`}
                              onPress={() => s.setDisplayStyle(opt().id as DisplayStyle)}
                              hoverStyle={{ backgroundColor: C.hoverBg, borderColor: C.borderStrong }}
                              style={{
                                flex: 1,
                                minWidth: 150,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 9,
                                paddingHorizontal: 10,
                                paddingVertical: 8,
                                borderRadius: 10,
                                backgroundColor: active() ? C.accentSoft : C.subtleBg,
                                backdropFilter: C.blur,
                                borderWidth: 1,
                                borderColor: active() ? C.accent : C.border,
                              }}
                            >
                              <View style={{ width: 28, height: 28, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: active() ? C.card : C.subtleBg }}>
                                <Lucide icon={icon()} size={15} color={active() ? C.accent : C.muted} />
                              </View>
                              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                <Text style={{ fontSize: 12, fontWeight: active() ? "700" : "600", color: active() ? C.text : C.soft }}>{opt().label}</Text>
                                <Text style={{ fontSize: 10, color: C.faint, numberOfLines: 1 }}>{opt().description}</Text>
                              </View>
                              <If when={active()}>
                                <Lucide icon={AppIcons.Check} size={13} color={C.accent} />
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                    <Text style={{ fontSize: 10.5, color: C.faint }}>
                      Default keeps solid graphite surfaces; Frosted adds blurred translucent layers; Glass uses the system glass material with a stronger blur and luminous edge.
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Label>TEXT SIZE</Label>
                    <Btn label="100%" small onPress={() => setFontScale(1)} />
                    <Btn label="120%" small onPress={() => setFontScale(1.2)} />
                    <Btn label="System" small onPress={() => setFontScale("system")} />
                    <View style={{ width: 8 }} />
                    <Btn
                      label={state().settings.soundEnabled ? "Sound: on" : "Sound: off"}
                      small
                      tone={state().settings.soundEnabled ? "accent" : "default"}
                      onPress={s.toggleSound}
                    />
                    <Text style={{ fontSize: 10.5, color: C.faint }}>Sound plays when an agent finishes or needs you.</Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Label>NOTIFICATIONS</Label>
                    <Btn
                      label={state().settings.notificationsEnabled === false ? "Notifications: off" : "Notifications: on"}
                      small
                      tone={state().settings.notificationsEnabled === false ? "default" : "accent"}
                      onPress={s.toggleNotifications}
                    />
                    <Btn
                      label={s.notificationPermission() === "granted" ? "Permission granted" : "Enable system notifications"}
                      small
                      onPress={s.requestNotificationPermission}
                    />
                    <Text style={{ fontSize: 10.5, color: C.faint }}>permission: {s.notificationPermission()}</Text>
                  </View>
                  <Text style={{ fontSize: 10.5, color: C.faint }}>
                    Agents notify you when they need an answer or finish. Tap a notification to open that agent. On mobile and web, notifications use the system/browser permission.
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Label>TALK TO ONS</Label>
                    <KeyCap label="⌘" />
                    <KeyCap label="D" />
                    <Text style={{ fontSize: 11, color: C.muted }}>in-app Talk shortcut</Text>
                    <Text style={{ fontSize: 10.5, color: C.faint }}>· global double Option (⌥⌥) opens the Router too</Text>
                  </View>
                </View>
              </View>

              <View style={{ gap: 8 }}>
                <Label>TERMINAL RUNTIME · WHERE THE AGENTS ONS STARTS RUN</Label>
                <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Row
                    label="herdr"
                    value={env()?.connected ? `connected · v${env()?.version ?? "?"} · protocol ${env()?.protocol ?? "?"}` : `offline · ${env()?.error ?? "not running"}`}
                    valueColor={env()?.connected ? "#9BE7B7" : "#FFB3B3"}
                  />
                  <Row label="socket" value={info().socket} mono />
                  <Row label="socket exists" value={info().socketExists ? "yes" : "no"} />
                  <Row label="events observed" value={String(env()?.events ?? 0)} />
                  <Row label="native state" value={`${state().history.length} commands · ${state().bots.length} bots · ${Object.keys(state().recaps).length} recaps`} />
                  <Row label="state file" value={info().statePath} mono />
                  <Row label="platform" value={`${info().platform} / ${info().arch}`} />
                </View>
              </View>

              <View style={{ gap: 8 }}>
                <Label>KEYBOARD FLOW</Label>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 18, backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12 }}>
                  <View style={{ gap: 2, minWidth: 220 }}>
                    <Shortcut keys={["J"]} label="Previous / next agent" />
                    <Shortcut keys={["K"]} label="Previous inbox card" />
                    <Shortcut keys={["1", "2", "3"]} label="Reply with option" />
                    <Shortcut keys={["E"]} label="Archive current card" />
                  </View>
                  <View style={{ gap: 2, minWidth: 220 }}>
                    <Shortcut keys={["Esc"]} label="Take back pending send (1.5s)" />
                    <Shortcut keys={["Enter"]} label="Send from composer" />
                    <Shortcut keys={["⌘", "⇧", "R"]} label="Open router" />
                    <Shortcut keys={["⌥", "⌥"]} label="Global router shortcut" />
                  </View>
                </View>
              </View>
            </View>
          </If>

          <If when={tab() === "recaps"}>
            <View style={{ gap: 16 }}>
              <View style={{ gap: 8 }}>
                <Label>RECAPS AND NEXT STEPS</Label>
                <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 6 }}>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    Show a recap and suggested next steps for finished turns. Ons turns each finished turn into typed
                    lines (done / info / question / action / warning / error / waiting), metrics, a completion
                    probability and up to two clickable next steps.
                  </Text>
                  <Text style={{ fontSize: 11, color: C.muted }}>
                    Let your agents write their own recaps: Claude Code and Codex can submit their own recap card through
                    the end-of-turn hook; other agents fall back to the session-tail summary.
                  </Text>
                </View>
              </View>
              <LlmSettings store={s} />
            </View>
          </If>

          <If when={tab() === "native"}>
            <MacNativeSettings store={s} />
          </If>

          <If when={tab() === "security"}>
            <View style={{ gap: 16 }}>
              <RemoteSettings store={s} />
              <View style={{ gap: 8 }}>
                <Label>SECURITY POSTURE</Label>
                <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 7 }}>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    • Device trust chain: each device holds a command signing key and a content-key wrapping key; new
                    devices join only by QR / 16-digit code approved by a trusted Mac.
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    • E2EE: every agent host owns an AES-256-GCM content key, fanned out per approved device and rotated
                    when a device is removed. Commands carry a signature, timestamp and unique command id.
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    • High-risk shell: messages starting with <Text style={{ fontFamily: C.mono, color: "#FFD48A" }}>!</Text> run
                    as shell input and require explicit confirmation on mobile.
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    • Secrets redaction: API keys, bearer tokens, private key blocks, URL passwords and key=value pairs are
                    masked locally. Recap context is capped at 1,500 characters.
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
                    • File transfer: ≤ 5 MB rides inside the E2EE message; larger files use a one-time key, uploaded
                    temporarily, fetched by the target and destroyed (max 24 h).
                  </Text>
                </View>
              </View>

              <View style={{ gap: 8 }}>
                <Label>NATIVE RUST SURFACE (ons-native)</Label>
                <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <Row label="One.snapshot()" value="cached session.snapshot refreshed by events.subscribe watcher" mono />
                  <Row label="One.readPane()" value="pane.read · recent_unwrapped" mono />
                  <Row label="One.sendPrompt()" value="agent.prompt · rejects blocked agents" mono />
                  <Row label="One.sendKeys()" value="agent.send_keys · 1 / 2 / 3 / enter / esc" mono />
                  <Row label="One.session()" value="~/.claude/projects/**/*.jsonl + ~/.codex/sessions/**/*.jsonl + ~/.pi/agent/sessions/**/*.jsonl" mono />
                  <Row label="One.recap()" value="cap 1,500 chars → secrets redaction → metrics + next steps" mono />
                  <Row label="One.memoryLoad()" value="~/.config/nsh-one/memory.md working memory" mono />
                  <Row label="One.remoteInfo()" value="device public keys + content key id/version + approved devices" mono />
                  <Row label="One.remotePairDemo()" value="generate phone identity → 16-digit code → trust cert + wrapped key" mono />
                  <Row label="One.remoteRemoveDevice()" value="remove device + rotate AES-256-GCM key + re-wrap for remaining" mono />
                  <Row label="One.filePrepare()" value="≤5 MB inline E2EE · >5 MB one-time key transfer (24h, fetch destroys)" mono />
                </View>
              </View>
            </View>
          </If>
        </Scroll>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingVertical: 11, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.subtleBg, flexWrap: "wrap" }}>
          <Btn
            label={s.demo() ? "Exit sample inbox" : "Enable sample inbox"}
            tone="accent"
            small
            onPress={s.toggleDemo}
          />
          <Btn label="Refresh herdr snapshot" small onPress={() => s.refresh(true)} />
          <Btn label="Clear history & recaps" tone="danger" small onPress={s.clearHistory} />
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10.5, color: C.faint }}>
            Ons is an agent UX and control plane: one dispatch produces a receipt and stops.
          </Text>
        </View>
      </View>
    </View>
  );
}
