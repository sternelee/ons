import { Text, View } from "nsh";
import { Btn, C, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
import { projectName } from "./model";
import { RouterPanel } from "./RouterPanel";
import { SettingsPanel } from "./SettingsPanel";
import type { OneStore } from "./store";

/// Shared overlays for the desktop window and the mobile companion:
/// 1.5s undo banner, toast, high-risk shell confirm, Router and Settings.
export function Overlays(props: { store: OneStore }) {
  const s = props.store;
  return (
    <>
      <If when={s.pending() !== null}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 22, alignItems: "center", zIndex: 60, pointerEvents: "box-none", paddingHorizontal: 12 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: 11,
              backgroundColor: C.edgePill,
              backdropFilter: C.blur,
              glassEffect: C.glassCard,
              glassTintColor: C.glassTint,
              borderWidth: 1,
              borderColor: "#5A4218",
              boxShadow: C.cardShadow ?? [{ x: 0, y: 6, blur: 18, color: "#00000055" }],
              flexWrap: "wrap",
              justifyContent: "center",
            }}
          >
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.amber }} />
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: "#FFE1AD" }}>
              Sending {s.pending()?.label} to {s.pending()?.agent} in 1.5s
            </Text>
            <Btn label="Esc · Take it back" tone="amber" small onPress={s.cancelPending} />
          </View>
        </View>
      </If>

      <If when={s.pending() === null && s.toast() !== null}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 22, alignItems: "center", zIndex: 60, pointerEvents: "none", paddingHorizontal: 12 }}>
          <View
            style={{
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: C.edgePill,
              backdropFilter: C.blur,
              borderWidth: 1,
              borderColor: C.borderStrong,
            }}
          >
            <Text style={{ fontSize: 12, color: C.text, fontWeight: "500" }}>{s.toast()}</Text>
          </View>
        </View>
      </If>

      <If when={s.shellConfirm() !== null}>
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
            padding: 20,
            zIndex: 110,
          }}
        >
          <View
            style={{
              width: 520,
              maxWidth: "100%",
              backgroundColor: C.panel,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: "#5A4218",
              padding: 18,
              gap: 12,
              boxShadow: [{ x: 0, y: 16, blur: 40, color: "#00000066" }],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.amber }} />
              <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, flex: 1 }}>Run shell command?</Text>
              <Pill label="HIGH RISK · CONFIRM" color="#FFD48A" bg={C.amberSoft} />
            </View>
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>
              A message starting with <Text style={{ fontFamily: C.mono, color: "#FFD48A" }}>!</Text> is typed directly
              into the target terminal and executed as a shell command. Confirm the exact text:
            </Text>
            <View style={{ backgroundColor: C.codeBg, borderRadius: 8, borderWidth: 1, borderColor: C.border, padding: 10 }}>
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: "#FFE1AD", fontFamily: C.mono }}>
                {s.shellConfirm()?.text ?? ""}
              </Text>
            </View>
            <Text style={{ fontSize: 11, color: C.muted }}>
              Target: {s.shellConfirm()?.agent.name} · Ons still holds the reply in the 1.5s undo buffer after you confirm.
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1 }} />
              <Btn label="Cancel" onPress={s.cancelShellSend} />
              <Btn label="Run command" tone="danger" onPress={s.confirmShellSend} />
            </View>
          </View>
        </View>
      </If>

      <If when={s.killConfirm() !== null}>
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
            padding: 20,
            zIndex: 115,
          }}
        >
          <View
            style={{
              width: 500,
              maxWidth: "100%",
              backgroundColor: C.panel,
              backdropFilter: C.blur,
              glassEffect: C.glassEffect,
              glassTintColor: C.glassTint,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: C.borderStrong,
              padding: 18,
              gap: 12,
              boxShadow: C.modalShadow ?? [{ x: 0, y: 16, blur: 40, color: "#00000066" }],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Lucide icon={AppIcons.AlertTriangle} size={16} color={C.red} />
              <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, flex: 1 }}>Kill this agent?</Text>
              <Pill label="CLOSES PANE" color="#FFD48A" bg={C.redSoft} />
            </View>
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>
              This closes the agent's terminal pane in herdr / Herdr.app and stops its process. Uncommitted work may be lost.
              Use <Text style={{ fontWeight: "700", color: C.amber }}>Stop</Text> instead to send Escape and let the agent finish cleanly.
            </Text>
            <View style={{ backgroundColor: C.codeBg, borderRadius: 8, borderWidth: 1, borderColor: C.border, padding: 10 }}>
              <Text style={{ fontSize: 12.5, color: C.text, fontFamily: C.mono }}>{s.killConfirm()?.name}</Text>
              <Text style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{projectName(s.killConfirm()?.cwd ?? "")}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1 }} />
              <Btn label="Cancel" onPress={s.cancelKillAgent} />
              <Btn label="Kill agent" tone="danger" onPress={s.confirmKillAgent} />
            </View>
          </View>
        </View>
      </If>

      <If when={s.routerOpen()}>
        <RouterPanel store={s} />
      </If>

      <If when={s.settingsOpen()}>
        <SettingsPanel store={s} />
      </If>
    </>
  );
}
