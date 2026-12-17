// Mobile companion (iOS / iPadOS): the same control plane and inbox rendered
// full-screen with touch tabs, a slide-over agent list and the shared Router,
// Settings and shell-confirm overlays.
import { signal, Text, View, Scroll } from "nsh";
import { AgentView } from "./AgentView";
import { Btn, C, Dot, Label, Pill } from "./components";
import { InboxView } from "./InboxView";
import { Overlays } from "./Overlays";
import { bindShortcuts } from "./shortcuts";
import type { OneStore } from "./store";
import { projectName, shortPath, STATUS_COLORS, STATUS_LABELS } from "./model";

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
          <View style={{ minWidth: 16, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 8, backgroundColor: props.active ? C.accent : "#262D3B", alignItems: "center" }}>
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
  const drawer = signal(false);
  const env = () => s.snap();
  s.start();
  bindShortcuts(s);

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: C.bg,
        position: "relative",
        paddingTop: "env(safe-area-inset-top)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        paddingBottom: "env(safe-area-inset-bottom)",
      }}
    >
      <View
        style={{
          height: 50,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
          backgroundColor: C.panel,
          borderBottomWidth: 1,
          borderBottomColor: C.border,
        }}
      >
        <View style={{ width: 26, height: 26, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: C.accent }}>
          <Text style={{ fontSize: 14, fontWeight: "800", color: "#FFFFFF" }}>O</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ fontSize: 14, fontWeight: "800", color: C.text }}>One</Text>
          <Text style={{ fontSize: 9.5, color: C.muted }}>
            {env()?.connected ? `herdr ${env()?.version ?? ""} · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}` : "herdr offline"}
          </Text>
        </View>
        <If when={s.blockedCount() > 0}>
          <View style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: 9, backgroundColor: C.amberSoft }}>
            <Text style={{ fontSize: 10, fontWeight: "700", color: "#FFD48A" }}>{s.blockedCount()} needs you</Text>
          </View>
        </If>
        <Btn label="Router" tone="accent" small onPress={s.openRouter} />
        <Btn label="Settings" small onPress={s.openSettings} />
      </View>

      <View style={{ flex: 1, minHeight: 0 }}>
        <If when={s.screen() === "inbox"} else={<AgentView store={s} />}>
          <InboxView store={s} />
        </If>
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
          active={s.screen() === "inbox" && !drawer()}
          onPress={() => {
            drawer.set(false);
            s.backToInbox();
          }}
        />
        <Tab
          label="Agents"
          count={s.allAgents().length}
          active={drawer()}
          onPress={() => drawer.update((v) => !v)}
        />
        <Tab
          label="Router"
          active={s.routerOpen()}
          onPress={() => {
            drawer.set(false);
            s.openRouter();
          }}
        />
        <Tab
          label="Settings"
          active={s.settingsOpen()}
          onPress={() => {
            drawer.set(false);
            s.openSettings();
          }}
        />
      </View>

      <If when={drawer()}>
        <View style={{ position: "absolute", left: 0, right: 0, top: 50, bottom: 54, backgroundColor: "#05070ACC", zIndex: 45, padding: 10 }}>
          <View style={{ flex: 1, backgroundColor: C.panel, borderRadius: 16, borderWidth: 1, borderColor: C.borderStrong, overflow: "hidden" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: C.border }}>
              <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, flex: 1 }}>Agents & Bots</Text>
              <Btn label="Close" small onPress={() => drawer.set(false)} />
            </View>
            <Scroll style={{ flex: 1 }} contentStyle={{ padding: 12, gap: 6 }}>
              <Label>BOTS</Label>
              <If when={s.bots().length === 0}>
                <Text style={{ fontSize: 11, color: C.faint }}>Make an agent permanent on the desktop to keep it here.</Text>
              </If>
              <Each of={s.bots()} key={(b) => b.id}>
                {(bot) => (
                  <View
                    role="button"
                    accessibilityLabel={`Bot ${bot().name}`}
                    onPress={() => {
                      const live = s.allAgents().find((a) => a.name === bot().name);
                      if (live) {
                        drawer.set(false);
                        s.selectAgent(live.name);
                      } else {
                        s.showToast(`${bot().name} is offline on the paired machine`);
                      }
                    }}
                    style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 9, borderRadius: 9, backgroundColor: C.card, borderWidth: 1, borderColor: C.border }}
                  >
                    <View style={{ width: 26, height: 26, borderRadius: 7, alignItems: "center", justifyContent: "center", backgroundColor: "#253047" }}>
                      <Text style={{ fontSize: 10, fontWeight: "700", color: "#C9D9F5" }}>{bot().avatar}</Text>
                    </View>
                    <View style={{ flex: 1, gap: 1 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text }}>{bot().name}</Text>
                      <Text style={{ fontSize: 10, color: C.muted }}>{bot().kind} · permanent</Text>
                    </View>
                    <Text style={{ fontSize: 10, color: C.amber }}>{bot().pinned ? "★" : "☆"}</Text>
                  </View>
                )}
              </Each>

              <View style={{ height: 6 }} />
              <Label>AGENTS</Label>
              <Each of={s.allAgents()} key={(a) => a.name}>
                {(agent) => (
                  <View
                    role="button"
                    accessibilityLabel={`Agent ${agent().name}`}
                    onPress={() => {
                      drawer.set(false);
                      s.selectAgent(agent().name);
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 9,
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: C.card,
                      borderWidth: 1,
                      borderColor: s.selected() === agent().name && s.screen() === "agent" ? C.accent : C.border,
                    }}
                  >
                    <Dot status={agent().status} size={9} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text }}>{agent().name}</Text>
                      <Text style={{ fontSize: 10.5, color: C.muted }}>
                        {agent().kind} · {projectName(agent().cwd)} · {shortPath(agent().cwd)}
                      </Text>
                    </View>
                    <Pill label={STATUS_LABELS[agent().status]} color={STATUS_COLORS[agent().status]} bg="#161B25" />
                  </View>
                )}
              </Each>
            </Scroll>
          </View>
        </View>
      </If>

      <Overlays store={s} />
    </View>
  );
}
