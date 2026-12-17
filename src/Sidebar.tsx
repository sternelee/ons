import { Text, View } from "nsh";
import { C, Dot, Label, Pill } from "./components";
import { initials, projectName, shortPath, STATUS_COLORS, STATUS_LABELS, type Agent } from "./model";
import type { OneStore } from "./store";

function NavRow(props: { active: boolean; onPress: () => void; label: string; count?: number; accent?: string }) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: "#1A1F29" }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: props.active ? "#1E2738" : "transparent",
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: props.active ? C.accent : C.faint }} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: props.active ? "700" : "500", color: props.active ? C.text : C.soft }}>
        {props.label}
      </Text>
      <If when={props.count !== undefined}>
        <View
          style={{
            minWidth: 20,
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: 10,
            alignItems: "center",
            backgroundColor: props.accent ?? "#262D3B",
          }}
        >
          <Text style={{ fontSize: 10.5, fontWeight: "700", color: props.accent ? "#1A1205" : C.soft }}>
            {props.count ?? 0}
          </Text>
        </View>
      </If>
    </View>
  );
}

function AgentRow(props: { agent: Agent; active: boolean; onPress: () => void; bot?: boolean }) {
  const a = () => props.agent;
  return (
    <View
      role="button"
      accessibilityLabel={`Agent ${a().name}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: "#1A1F29" }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: props.active ? "#1E2738" : "transparent",
      }}
    >
      <Dot status={a().status} size={8} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text }}>
          {a().name}
        </Text>
        <Text style={{ fontSize: 10.5, color: C.muted }}>
          {a().kind} · {projectName(a().cwd)}
        </Text>
      </View>
      <Text style={{ fontSize: 10, color: STATUS_COLORS[a().status], fontWeight: "600" }}>
        {STATUS_LABELS[a().status]}
      </Text>
    </View>
  );
}

export function Sidebar(props: { store: OneStore }) {
  const s = props.store;
  const env = () => s.snap();
  const liveAgents = () => s.allAgents();
  const bots = () => s.bots();

  return (
    <View
      style={{
        width: 256,
        alignSelf: "stretch",
        backgroundColor: C.panel,
        borderRightWidth: 1,
        borderRightColor: C.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 16, paddingBottom: 12 }}>
        <View
          style={{
            width: 30,
            height: 30,
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: C.accent,
          }}
        >
          <Text style={{ fontSize: 16, fontWeight: "800", color: "#FFFFFF" }}>O</Text>
        </View>
        <View style={{ gap: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, letterSpacing: -0.2 }}>One</Text>
          <Text style={{ fontSize: 10, color: C.muted }}>Agent UX & Control Plane</Text>
        </View>
      </View>

      <View style={{ paddingHorizontal: 8 }}>
        <NavRow
          active={s.screen() === "inbox"}
          onPress={s.backToInbox}
          label="Inbox"
          count={s.queue().length}
          accent={s.blockedCount() > 0 ? C.amber : undefined}
        />
      </View>

      <View style={{ height: 10 }} />

      <View style={{ flex: 1, minHeight: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 6 }}>
          <Label>BOTS</Label>
          <Text style={{ fontSize: 10, color: C.faint }}>{bots().length}</Text>
        </View>
        <If when={bots().length === 0}>
          <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
            <Text style={{ fontSize: 11, color: C.faint, lineHeight: 16 }}>
              Make any agent permanent and it stays here, even when its terminal exits.
            </Text>
          </View>
        </If>
        <View style={{ paddingHorizontal: 8, gap: 2 }}>
          <Each of={bots()} key={(b) => b.id}>
            {(bot) => {
              const live = () => liveAgents().find((a) => a.name === bot().name);
              const row = () => {
                const b = bot();
                return (
                  <View
                    role="button"
                    accessibilityLabel={`Bot ${b.name}`}
                    onPress={() => {
                      const a = live();
                      if (a) s.selectAgent(a.name);
                      else s.showToast(`${b.name} is offline — running on a paused machine or Linux connector`);
                    }}
                    hoverStyle={{ backgroundColor: "#1A1F29" }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 9,
                      paddingVertical: 7,
                      borderRadius: 8,
                      backgroundColor: s.selected() === b.name && s.screen() === "agent" ? "#1E2738" : "transparent",
                    }}
                  >
                    <View
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: 7,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: "#253047",
                      }}
                    >
                      <Text style={{ fontSize: 10, fontWeight: "700", color: "#C9D9F5" }}>{b.avatar || initials(b.name)}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text }}>
                        {b.name}
                      </Text>
                      <Text style={{ fontSize: 10, color: C.muted }}>
                        {live() ? `${live()!.kind} · online` : "sleeping · offline"}
                      </Text>
                    </View>
                    <View
                      role="button"
                      accessibilityLabel={`Pin ${b.name}`}
                      onPress={() => s.togglePin(b.id)}
                      style={{ padding: 3 }}
                    >
                      <Text style={{ fontSize: 11, color: b.pinned ? C.amber : C.faint }}>{b.pinned ? "★" : "☆"}</Text>
                    </View>
                  </View>
                );
              };
              return (
                <View>
                  {row()}
                </View>
              );
            }}
          </Each>
        </View>

        <View style={{ height: 12 }} />

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, paddingVertical: 6 }}>
          <Label>AGENTS</Label>
          <Text style={{ fontSize: 10, color: C.faint }}>{liveAgents().length}</Text>
        </View>
        <If when={liveAgents().length === 0}>
          <View style={{ paddingHorizontal: 14, gap: 8 }}>
            <Text style={{ fontSize: 11.5, color: C.muted, lineHeight: 17 }}>
              No coding agents detected. Start Claude Code, Codex or OpenCode inside a herdr pane.
            </Text>
            <View
              role="button"
              accessibilityLabel="Preview sample inbox"
              onPress={s.toggleDemo}
              style={{ alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#1E2738", borderWidth: 1, borderColor: C.border }}
            >
              <Text style={{ fontSize: 11.5, color: "#A9CBFF", fontWeight: "600" }}>Preview sample inbox</Text>
            </View>
          </View>
        </If>
        <View style={{ paddingHorizontal: 8, gap: 1 }}>
          <Each of={liveAgents()} key={(a) => a.name}>
            {(agent) => (
              <View>
                <AgentRow
                  agent={agent()}
                  active={s.selected() === agent().name && s.screen() === "agent"}
                  onPress={() => s.selectAgent(agent().name)}
                  bot={bots().some((b) => b.name === agent().name)}
                />
              </View>
            )}
          </Each>
        </View>
      </View>

      <View
        role="button"
        accessibilityLabel="Open settings and diagnostics"
        onPress={s.openSettings}
        hoverStyle={{ backgroundColor: "#171C25" }}
        style={{
          margin: 8,
          padding: 10,
          borderRadius: 9,
          backgroundColor: "#0F1218",
          borderWidth: 1,
          borderColor: C.border,
          gap: 5,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: env()?.connected ? C.green : C.red }} />
          <Text style={{ fontSize: 11.5, fontWeight: "600", color: env()?.connected ? "#9BE7B7" : "#FFADAD" }}>
            {env()?.connected ? `herdr ${env()?.version ?? ""}` : "herdr offline"}
          </Text>
          <View style={{ flex: 1 }} />
          <If when={s.demo()}>
            <Pill label="DEMO" color="#FFD48A" bg={C.amberSoft} />
          </If>
        </View>
        <Text style={{ fontSize: 10, color: C.faint }}>
          {env()?.connected ? `events ${env()?.events ?? 0} · ${shortPath(s.info().socket)}` : "Start herdr to connect"}
        </Text>
      </View>
    </View>
  );
}
