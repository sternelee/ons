// Mobile companion (iOS / iPadOS): the same control plane and inbox rendered
// full-screen with touch tabs, sharing Inbox, Agent, Agents, Machines, Memory
// and the Router/Settings overlays with the desktop window.
import { Image, Text, View } from "nsh";
import appLogo from "../resources/logo.png";
import { AgentView } from "./AgentView";
import { AgentsView } from "./AgentsView";
import { Btn, C } from "./components";
import { InboxView } from "./InboxView";
import { MachinesView } from "./MachinesView";
import { MemoryView } from "./MemoryView";
import { Overlays } from "./Overlays";
import { bindShortcuts } from "./shortcuts";
import type { OneStore } from "./store";
import { displayStyle } from "./theme";

function Tab(props: { label: string; active?: boolean; count?: number; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={`Tab ${props.label}`}
      onPress={props.onPress}
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        paddingVertical: 7,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text style={{ fontSize: 11.5, fontWeight: props.active ? "700" : "500", color: props.active ? C.accent : C.muted }}>
          {props.label}
        </Text>
        <If when={props.count !== undefined && (props.count ?? 0) > 0}>
          <View style={{ minWidth: 16, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 8, backgroundColor: props.active ? C.accent : "#3A3A3E", alignItems: "center" }}>
            <Text style={{ fontSize: 9.5, fontWeight: "700", color: props.active ? "#FFFFFF" : C.soft }}>{props.count ?? 0}</Text>
          </View>
        </If>
      </View>
      <View style={{ width: props.active ? 18 : 0, height: 2, borderRadius: 1, backgroundColor: C.accent }} />
    </View>
  );
}

export function MobileApp(props: { store: OneStore }) {
  const s = props.store;
  const env = () => s.snap();
  s.start();
  bindShortcuts(s);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: C.bg,
        backgroundImage: C.windowBg,
        position: "relative",
        overflow: "hidden",
        paddingTop: "env(safe-area-inset-top)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <If when={displayStyle() !== "default"}>
        <View style={{ position: "absolute", pointerEvents: "none", top: -150, right: -120, width: 420, height: 420, borderRadius: 210, backgroundImage: C.ambient1 }} />
        <View style={{ position: "absolute", pointerEvents: "none", bottom: -180, left: -140, width: 460, height: 460, borderRadius: 230, backgroundImage: C.ambient2 }} />
      </If>
      <View
        style={{
          height: 50,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
          backgroundColor: C.titlebarBg,
          backdropFilter: C.blur,
          borderBottomWidth: 1,
          borderBottomColor: C.border,
        }}
      >
        <Image
          src={appLogo}
          style={{ width: 26, height: 26, borderRadius: 8, backgroundColor: "#1B1B1D" }}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ fontSize: 14, fontWeight: "800", color: C.text, numberOfLines: 1 }}>Ons</Text>
          <Text style={{ fontSize: 9.5, color: C.muted, numberOfLines: 1 }}>
            {s.relayState() === "on"
              ? s.relayHostId() === "__local__"
                ? `relay · this device · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}`
                : `relay · ${s.relayHosts().find((h) => h.hostId === s.relayHostId())?.name || "connected"} · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}`
              : env()?.connected ? `herdr ${env()?.version ?? ""} · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}` : "herdr offline"}
          </Text>
        </View>
        <If when={s.blockedCount() > 0}>
          <View style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: 9, backgroundColor: C.amberSoft }}>
            <Text style={{ fontSize: 10, fontWeight: "700", color: "#FFD48A" }}>{s.blockedCount()} needs you</Text>
          </View>
        </If>
        <Btn label="Talk" tone="accent" small onPress={s.openRouter} />
        <Btn label="Settings" small onPress={s.openSettings} />
      </View>

      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={s.screen() === "inbox"}><InboxView store={s} /></If>
        <If when={s.screen() === "agent"}><AgentView store={s} /></If>
        <If when={s.screen() === "agents"}><AgentsView store={s} /></If>
        <If when={s.screen() === "machines"}><MachinesView store={s} /></If>
        <If when={s.screen() === "memory"}><MemoryView store={s} /></If>
      </View>

      <View
        style={{
          height: 54,
          flexDirection: "row",
          alignItems: "stretch",
          backgroundColor: C.panel,
          borderTopWidth: 1,
          borderTopColor: C.border,
        }}
      >
        <Tab
          label="Inbox"
          count={s.queue().length}
          active={s.screen() === "inbox" || s.screen() === "agent"}
          onPress={s.backToInbox}
        />
        <Tab
          label="Agents"
          count={s.allAgents().length}
          active={s.screen() === "agents"}
          onPress={s.openAgents}
        />
        <Tab label="Talk" active={s.routerOpen()} onPress={s.openRouter} />
        <Tab label="Settings" active={s.settingsOpen()} onPress={s.openSettings} />
      </View>

      <Overlays store={s} />
    </View>
  );
}
