// Machines page: connect devices, Linux/PC connectors and E2EE trust chain.
import { Scroll, Text, View } from "nsh";
import { C, Card, Pill } from "./components";
import { ScreenHeader } from "./AgentsView";
import { RemoteSettings } from "./SettingsPanel";
import type { OneStore } from "./store";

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
        <RemoteSettings store={s} />
      </Scroll>
    </View>
  );
}
