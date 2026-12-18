// Machines page: connect devices, Linux/PC connectors and E2EE trust chain.
import { Input } from "nsh/base";
import { Scroll, Text, View } from "nsh";
import { Btn, C, Card, Pill } from "./components";
import { ScreenHeader } from "./AgentsView";
import { RemoteSettings } from "./SettingsPanel";
import type { OneStore } from "./store";


function RelayClientCard(props: { store: OneStore }) {
  const s = props.store;
  const st = () => s.relayState();
  const color = () => (st() === "on" ? C.green : st() === "connecting" ? C.amber : st() === "error" ? C.red : C.faint);
  const label = () => (st() === "on" ? "CONNECTED" : st() === "connecting" ? "CONNECTING" : st() === "error" ? "ERROR" : "OFFLINE");
  const hostName = () => s.relayHosts().find((h) => h.hostId === s.relayHostId())?.name || s.relayHostId() || "";
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color() }} />
        <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.text, flex: 1 }}>Remote Relay · Web & Mobile client</Text>
        <Pill label={label()} color={st() === "on" ? "#9BE7B7" : st() === "error" ? "#FFB3B3" : "#FFD48A"} bg="#161B25" />
      </View>
      <Text style={{ fontSize: 11.5, lineHeight: 17, color: C.muted }}>
        Connect this app to your own ons-relay (same relay the browser/phone web UI uses) to view another machine's
        agents, read conversations and reply. Status streams live over WebSocket; wss:// is supported.
        This card is for viewing remote hosts. To share this device's own agents, start sharing below (or run{" "}
        <Text style={{ fontFamily: C.mono, color: C.soft }}>ons-connector --relay {s.relayUrl() || "wss://your-relay"} --host-id this-mac</Text>{" "}
        from a terminal).
      </Text>
      <If when={st() === "on" && s.relayHosts().length === 0}>
        <Text style={{ fontSize: 11, lineHeight: 16, color: "#FFD48A" }}>
          Connected to relay, but no hosts are published yet. Start ons-connector on a machine so it registers to /agent.
        </Text>
      </If>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Input
          testID="relay-url"
          value={s.relayUrl()}
          onChange={(e) => s.relayUrl.set(e.value)}
          placeholder="wss://relay.example.com or ws://127.0.0.1:8787"
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{ flex: 1, minWidth: 190, height: 36, paddingHorizontal: 11, borderRadius: 9, backgroundColor: "#202023", borderWidth: 1, borderColor: C.border, fontSize: 12.5, color: C.text, placeholderColor: C.faint, caretColor: C.accent, selectionColor: "rgba(110,168,255,0.3)" }}
        />
        <Input
          testID="relay-token"
          value={s.relayToken()}
          onChange={(e) => s.relayToken.set(e.value)}
          masked
          placeholder="Access key (optional)"
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{ flex: 1, minWidth: 150, height: 36, paddingHorizontal: 11, borderRadius: 9, backgroundColor: "#202023", borderWidth: 1, borderColor: C.border, fontSize: 12.5, color: C.text, placeholderColor: C.faint, caretColor: C.accent, selectionColor: "rgba(110,168,255,0.3)" }}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <If when={st() !== "on"}>
          <Btn label={st() === "connecting" ? "Connecting…" : "Connect relay"} primary small disabled={st() === "connecting"} onPress={() => s.connectRelay()} />
        </If>
        <If when={st() === "on"}>
          <Btn label="Disconnect relay" small tone="danger" onPress={s.disconnectRelay} />
        </If>
        <If when={st() === "on" && s.relayHosts().length > 0}>
          <Text style={{ fontSize: 11, color: C.soft, numberOfLines: 1 }}>
            {hostName()} · {s.agents().length} agent{s.agents().length === 1 ? "" : "s"}
          </Text>
        </If>
        <View style={{ flex: 1 }} />
        <If when={s.relayHosts().length > 1}>
          <View style={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
            <Each of={s.relayHosts()} key={(h) => h.hostId}>
              {(host) => (
                <View
                  role="button"
                  accessibilityLabel={`Relay host ${host().name || host().hostId}`}
                  onPress={() => s.selectRelayHost(host().hostId)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: s.relayHostId() === host().hostId ? "#45454A" : "#323236", borderWidth: 1, borderColor: s.relayHostId() === host().hostId ? C.borderStrong : C.border }}
                >
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: host().online ? C.green : C.red }} />
                  <Text style={{ fontSize: 11, color: C.soft }}>{host().name || host().hostId}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
      <If when={s.relayError() !== null}>
        <Text style={{ fontSize: 11, color: "#FFD48A" }}>{s.relayError()}</Text>
      </If>
    </Card>
  );
}

function PublisherCard(props: { store: OneStore }) {
  const s = props.store;
  const st = () => s.publishState();
  const active = () => st() === "on" || st() === "connecting";
  const color = () => (st() === "on" ? C.green : st() === "connecting" ? C.amber : st() === "error" ? C.red : C.faint);
  const label = () => (st() === "on" ? "SHARING" : st() === "connecting" ? "CONNECTING" : st() === "error" ? "ERROR" : "NOT SHARED");
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color() }} />
        <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.text, flex: 1 }}>Share this device · Desktop connector</Text>
        <Pill label={label()} color={st() === "on" ? "#9BE7B7" : st() === "error" ? "#FFB3B3" : "#FFD48A"} bg="#161B25" />
      </View>
      <Text style={{ fontSize: 11.5, lineHeight: 17, color: C.muted }}>
        Act as an outbound connector (/agent) from this app: publishes this device's herdr / Herdr.app agents so the
        relay web page, phone browsers and other desktop or mobile clients can view conversations and reply. It uses
        the Relay URL and Access key above and does not replace the viewer connection.
      </Text>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        <Input
          testID="publish-host-id"
          value={s.publishHostId()}
          onChange={(e) => s.publishHostId.set(e.value)}
          placeholder="host id, e.g. my-mac"
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{ flex: 1, minWidth: 150, height: 36, paddingHorizontal: 11, borderRadius: 9, backgroundColor: "#202023", borderWidth: 1, borderColor: C.border, fontSize: 12.5, color: C.text, placeholderColor: C.faint, caretColor: C.accent, selectionColor: "rgba(110,168,255,0.3)" }}
        />
        <Input
          testID="publish-name"
          value={s.publishName()}
          onChange={(e) => s.publishName.set(e.value)}
          placeholder="display name, e.g. My Mac"
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{ flex: 1, minWidth: 150, height: 36, paddingHorizontal: 11, borderRadius: 9, backgroundColor: "#202023", borderWidth: 1, borderColor: C.border, fontSize: 12.5, color: C.text, placeholderColor: C.faint, caretColor: C.accent, selectionColor: "rgba(110,168,255,0.3)" }}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <If when={!active()}>
          <Btn label="Share this device" primary small onPress={s.startPublish} />
        </If>
        <If when={active()}>
          <Btn label="Stop sharing" small tone="danger" onPress={s.stopPublish} />
        </If>
        <If when={st() === "on"}>
          <Text style={{ fontSize: 11, color: C.soft, numberOfLines: 1 }}>
            Published as {s.publishHostId()} · {s.publishName()} · pushing local snapshot every 2s
          </Text>
        </If>
      </View>
      <If when={s.publishError() !== null}>
        <Text style={{ fontSize: 11, color: "#FFD48A" }}>{s.publishError()}</Text>
      </If>
      <Text style={{ fontSize: 10.5, lineHeight: 15, color: C.faint }}>
        Same protocol as ons-connector: register → status / __snapshot__, commands (snapshot, messages, read, timeline,
        commands, files, media, prompt, send_keys, focus). Works with both the Rust relay and the Cloudflare Worker.
      </Text>
    </Card>
  );
}

export function MachinesView(props: { store: OneStore }) {
  const s = props.store;
  const host = () => s.remote().host;
  const connected = () => (host()?.approvedCount ?? 0) > 0;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <ScreenHeader
        title="Machines"
        subtitle="Connect a device · Connect a Linux server or PC to see its agents on your Mac and phone."
        store={s}
        showMemory
      />
      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 20, gap: 14, paddingBottom: 96 }}>
        <Card style={{ backgroundColor: "#2A2A2D", borderColor: "#3D3D42", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: connected() ? C.green : C.amber }} />
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.text, flex: 1 }}>
              {connected() ? "Connected. All approved devices can use it." : "No devices connected yet"}
            </Text>
            <Pill label="END-TO-END ENCRYPTED" color="#9BE7B7" bg={C.greenSoft} />
          </View>
          <Text style={{ fontSize: 12, lineHeight: 18, color: C.soft }}>
            {connected()
              ? "Your approved devices share access through AES-256-GCM content keys. Removing a device rotates the key for every remaining device."
              : "Choose Connect a device, then scan or compare this Mac's verification code on the other device. Either way it is encrypted end to end with your devices' own keys."}
          </Text>
          <Text style={{ fontSize: 11, color: C.muted }}>
            This Mac's device id: {s.remote().device?.deviceId ?? "—"}
          </Text>
        </Card>
        <RelayClientCard store={s} />
        <PublisherCard store={s} />
        <RemoteSettings store={s} />
      </Scroll>
    </View>
  );
}
