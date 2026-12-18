import { Text, View, windowSize } from "nsh";
import { TitleBar } from "nsh/base";
import { AgentView } from "./AgentView";
import { AgentsView } from "./AgentsView";
import { Btn, C, Pill } from "./components";
import { AppIcons } from "./icons";
import { InboxView } from "./InboxView";
import { MachinesView } from "./MachinesView";
import { MemoryView } from "./MemoryView";
import { bindShortcuts } from "./shortcuts";
import { Overlays } from "./Overlays";
import { Sidebar } from "./Sidebar";
import { createStore } from "./store";
import { threadTitle } from "./model";
import { displayStyle } from "./theme";

export const store = createStore();

export function OneApp() {
  const s = store;
  const compact = () => windowSize().width < 820;
  const env = () => s.snap();
  const screenLabel = () => {
    switch (s.screen()) {
      case "inbox": return "Inbox";
      case "agent": {
        const name = s.selected();
        if (!name) return "Agent";
        const a = s.agents().find((x) => x.name === name) ?? s.allAgents().find((x) => x.name === name);
        return a ? threadTitle(a, s.recapFor(a)) : name;
      }
      case "agents": return "Agents";
      case "machines": return "Machines";
      case "memory": return "Memory";
    }
  };

  s.start();
  bindShortcuts(s);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, backgroundImage: C.windowBg, position: "relative", overflow: "hidden" }}>
      <If when={displayStyle() !== "default"}>
        <View style={{ position: "absolute", pointerEvents: "none", top: -170, right: -110, width: 520, height: 520, borderRadius: 260, backgroundImage: C.ambient1 }} />
        <View style={{ position: "absolute", pointerEvents: "none", bottom: -210, left: -150, width: 560, height: 560, borderRadius: 280, backgroundImage: C.ambient2 }} />
        <View style={{ position: "absolute", pointerEvents: "none", top: 140, left: "38%", width: 360, height: 360, borderRadius: 180, opacity: 0.45, backgroundImage: C.ambient1 }} />
      </If>
      <TitleBar>
        <View
          style={{
            height: 36,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 12,
            borderBottomWidth: 1,
            borderBottomColor: C.border,
            backgroundColor: C.titlebarBg,
            backdropFilter: C.blur,
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: env()?.connected ? C.green : C.red }} />
          <Text style={{ fontSize: 12, fontWeight: "800", color: C.text }}>Ons</Text>
          <Text style={{ fontSize: 11, color: C.faint }}>/</Text>
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: C.soft }}>{screenLabel()}</Text>
          <If when={s.demo()}>
            <Pill label="PREVIEW" color="#FFD48A" bg={C.amberSoft} />
          </If>
          <If when={env()?.connected}>
            <Text style={{ fontSize: 10.5, color: C.faint }}>
              herdr {env()?.version ?? ""} · {s.agents().length} agent{s.agents().length === 1 ? "" : "s"}
            </Text>
          </If>
          <View style={{ flex: 1 }} />
          <If when={s.blockedCount() > 0}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, backgroundColor: C.amberSoft }}>
              <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: C.amber }} />
              <Text style={{ fontSize: 10.5, fontWeight: "700", color: "#FFD48A" }}>
                {s.blockedCount()} needs you
              </Text>
            </View>
          </If>
          <Btn label={s.sidebarOpen() ? "Hide sidebar" : "Show sidebar"} icon={s.sidebarOpen() ? AppIcons.PanelLeftClose : AppIcons.PanelLeftOpen} tone="ghost" small onPress={s.toggleSidebar} />
          <Btn label="Talk · ⌘D" icon={AppIcons.Mic} tone="accent" small onPress={s.openRouter} />
          <Btn label="Refresh" icon={AppIcons.RefreshCw} tone="ghost" small onPress={() => s.refresh(true)} />
          <Btn label="Settings" icon={AppIcons.Settings} tone="ghost" small onPress={s.openSettings} />
        </View>
      </TitleBar>

      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <If when={!compact() && s.sidebarOpen()}>
          <Sidebar store={s} />
        </If>
        <View style={{ flex: 1, minWidth: 0 }}>
          <If when={s.screen() === "inbox"}><InboxView store={s} /></If>
          <If when={s.screen() === "agent"}><AgentView store={s} /></If>
          <If when={s.screen() === "agents"}><AgentsView store={s} /></If>
          <If when={s.screen() === "machines"}><MachinesView store={s} /></If>
          <If when={s.screen() === "memory"}><MemoryView store={s} /></If>
        </View>
      </View>

      <Overlays store={s} />
    </View>
  );
}
