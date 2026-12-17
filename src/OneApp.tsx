import { Text, View, windowSize } from "nsh";
import { TitleBar } from "nsh/base";
import { AgentView } from "./AgentView";
import { Btn, C, Dot, Pill } from "./components";
import { InboxView } from "./InboxView";
import { bindShortcuts } from "./shortcuts";
import { Overlays } from "./Overlays";
import { Sidebar } from "./Sidebar";
import { createStore } from "./store";
import { STATUS_COLORS } from "./model";

export const store = createStore();

export function OneApp() {
  const s = store;
  const compact = () => windowSize().width < 820;
  const env = () => s.snap();

  s.start();
  bindShortcuts(s);

  return (
    <View style={{ flex: 1, backgroundColor: C.bg, position: "relative" }}>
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
            backgroundColor: "#0A0C10",
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: env()?.connected ? C.green : C.red }} />
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: C.soft }}>
            One — Agent Control Plane
          </Text>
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
          <Btn label="Router" tone="accent" small onPress={s.openRouter} />
          <Btn label="Refresh" tone="ghost" small onPress={() => s.refresh(true)} />
          <Btn label="Settings" tone="ghost" small onPress={s.openSettings} />
        </View>
      </TitleBar>

      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <If when={!compact()}>
          <Sidebar store={s} />
        </If>
        <View style={{ flex: 1, minWidth: 0 }}>
          <If when={s.screen() === "inbox"} else={<AgentView store={s} />}>
            <InboxView store={s} />
          </If>
        </View>
      </View>

      {/* Edge Toolbar: every active agent as a colour dot on the screen edge. */}
      <If when={s.allAgents().length > 0}>
        <View
          style={{
            position: "absolute",
            right: 4,
            top: 86,
            width: 18,
            paddingVertical: 7,
            alignItems: "center",
            gap: 7,
            borderRadius: 9,
            backgroundColor: "#0D1016E6",
            borderWidth: 1,
            borderColor: C.border,
            zIndex: 40,
            boxShadow: [{ x: 0, y: 4, blur: 16, color: "#00000066" }],
          }}
        >
          <Each of={s.allAgents()} key={(a) => a.name}>
            {(agent) => (
              <View
                role="button"
                accessibilityLabel={`Edge ${agent().name} ${agent().status}`}
                onPress={() => s.selectAgent(agent().name)}
                style={{
                  padding: 3,
                  borderRadius: 7,
                  backgroundColor: s.selected() === agent().name && s.screen() === "agent" ? "#25314A" : "transparent",
                }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: STATUS_COLORS[agent().status],
                  }}
                />
              </View>
            )}
          </Each>
        </View>
      </If>

      <Overlays store={s} />
    </View>
  );
}
