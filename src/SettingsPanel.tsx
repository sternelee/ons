import { Text, View, Scroll } from "nsh";
import { Btn, C, Divider, KeyCap, Label, Pill } from "./components";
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

export function SettingsPanel(props: { store: OneStore }) {
  const s = props.store;
  const info = () => s.info();
  const env = () => s.snap();
  const state = () => s.state();

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        backgroundColor: "#05070ACC",
        alignItems: "center",
        justifyContent: "center",
        padding: 28,
        zIndex: 100,
      }}
    >
      <View
        style={{
          width: 760,
          maxWidth: "100%",
          maxHeight: "92%",
          backgroundColor: C.panel,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: C.borderStrong,
          overflow: "hidden",
          boxShadow: [{ x: 0, y: 24, blur: 60, color: "#00000088" }],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: C.text, flex: 1 }}>Settings & diagnostics</Text>
          <Pill label="NSH MIXED · RUST + TSX" color="#A9CBFF" bg="#1E2E4A" />
          <Btn label="Close" small onPress={s.closeSettings} />
        </View>

        <Scroll style={{ maxHeight: 620 }} contentStyle={{ padding: 20, gap: 16 }}>
          <View style={{ gap: 8 }}>
            <Label>TERMINAL RUNTIME</Label>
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
            <Label>KEYBOARD FLOW</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 18, backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12 }}>
              <View style={{ gap: 2, minWidth: 220 }}>
                <Shortcut keys={["J"]} label="Next inbox card" />
                <Shortcut keys={["K"]} label="Previous inbox card" />
                <Shortcut keys={["1", "2", "3"]} label="Reply with option" />
                <Shortcut keys={["E"]} label="Archive current card" />
              </View>
              <View style={{ gap: 2, minWidth: 220 }}>
                <Shortcut keys={["Esc"]} label="Take back pending send (1.5s)" />
                <Shortcut keys={["Enter"]} label="Send from composer" />
                <Shortcut keys={["!" ]} label="Prefix shell command" />
                <Shortcut keys={["⌥", "⌥"]} label="Global router (macOS milestone)" />
              </View>
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <Label>NATIVE RUST SURFACE (ons-native)</Label>
            <View style={{ backgroundColor: C.card, borderRadius: 10, borderWidth: 1, borderColor: C.border, paddingHorizontal: 12, paddingVertical: 8 }}>
              <Row label="One.snapshot()" value="cached session.snapshot refreshed by events.subscribe watcher" mono />
              <Row label="One.readPane()" value="pane.read · recent_unwrapped" mono />
              <Row label="One.sendPrompt()" value="agent.prompt · rejects blocked agents" mono />
              <Row label="One.sendKeys()" value="agent.send_keys · 1 / 2 / 3 / enter / esc" mono />
              <Row label="One.session()" value="~/.claude/projects/**/*.jsonl + ~/.codex/sessions/**/*.jsonl" mono />
              <Row label="One.recap()" value="cap 1,500 chars → secrets redaction → metrics + next steps" mono />
              <Row label="One.loadState()" value="~/.config/nsh-one/state.json" mono />
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Btn
              label={s.demo() ? "Exit sample inbox" : "Enable sample inbox"}
              tone="accent"
              onPress={s.toggleDemo}
            />
            <Btn label="Refresh herdr snapshot" onPress={() => s.refresh(true)} />
            <Btn label="Clear history & recaps" tone="danger" onPress={s.clearHistory} />
            <View style={{ flex: 1 }} />
            <Text style={{ fontSize: 10.5, color: C.faint }}>v1.0 · local-first</Text>
          </View>
          <Divider />
          <Text style={{ fontSize: 10.5, lineHeight: 16, color: C.faint }}>
            One is an agent UX and control plane: it never wraps or modifies Claude Code, Codex, OpenCode, Pi, Amp or
            Grok, and it never runs autonomous loops. One dispatch produces a receipt and stops.
          </Text>
        </Scroll>
      </View>
    </View>
  );
}
