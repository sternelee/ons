import { Scroll, Text, View, signal } from "nsh";
import { Avatar, C, Dot, Label } from "./components";
import {
  agentColor,
  projectName,
  shortPath,
  STATUS_COLORS,
  STATUS_LABELS,
  threadTitle,
  type Agent,
} from "./model";
import type { OneStore } from "./store";

function NavRow(props: { active: boolean; onPress: () => void; label: string; count?: number; accent?: string; hint?: string }) {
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
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: props.active ? "#1E2738" : "transparent",
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: props.active ? C.accent : C.faint }} />
      <Text style={{ flex: 1, fontSize: 13, fontWeight: props.active ? "700" : "500", color: props.active ? C.text : C.soft }}>
        {props.label}
      </Text>
      <If when={props.hint !== undefined}>
        <Text style={{ fontSize: 9.5, color: C.faint }}>{props.hint}</Text>
      </If>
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

function AgentRow(props: { store: OneStore; agent: Agent; active: boolean }) {
  const s = props.store;
  const a = () => props.agent;
  const recap = () => s.recapFor(a());
  return (
    <View
      role="button"
      accessibilityLabel={`Agent ${a().name}`}
      onPress={() => s.selectAgent(a().name)}
      hoverStyle={{ backgroundColor: "#1A1F29" }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: props.active ? "#1E2738" : "transparent",
      }}
    >
      <Avatar label={a().kind.slice(0, 2)} color={agentColor(a().name)} size={24} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text, numberOfLines: 1 }}>
          {threadTitle(a(), recap())}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Dot status={a().status} size={6} />
          <Text style={{ fontSize: 10, color: C.muted, numberOfLines: 1 }}>
            {a().name} · {a().kind}
          </Text>
        </View>
      </View>
      <Text style={{ fontSize: 9.5, color: STATUS_COLORS[a().status], fontWeight: "600" }}>
        {STATUS_LABELS[a().status]}
      </Text>
    </View>
  );
}

export function Sidebar(props: { store: OneStore }) {
  const s = props.store;
  const env = () => s.snap();
  const folded = signal<Record<string, boolean>>({});
  const toggleGroup = (key: string) => folded.update((prev) => ({ ...prev, [key]: !prev[key] }));

  const groups = () => {
    const map = new Map<string, { project: string; cwd: string; agents: Agent[] }>();
    for (const agent of s.allAgents()) {
      const project = projectName(agent.cwd);
      const key = `${project}|${agent.cwd}`;
      const entry = map.get(key) ?? { project, cwd: agent.cwd, agents: [] };
      entry.agents.push(agent);
      map.set(key, entry);
    }
    const rank: Record<string, number> = { blocked: 0, working: 1, done: 2, idle: 3, unknown: 4 };
    return Array.from(map.entries())
      .map(([key, group]) => ({
        key,
        ...group,
        agents: [...group.agents].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.project.localeCompare(b.project));
  };

  return (
    <View
      style={{
        width: 252,
        alignSelf: "stretch",
        backgroundColor: C.panel,
        borderRightWidth: 1,
        borderRightColor: C.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 14, paddingBottom: 10 }}>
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
          <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, letterSpacing: -0.2, numberOfLines: 1 }}>One</Text>
          <Text style={{ fontSize: 9.5, color: C.muted, numberOfLines: 1 }}>Inbox for every agent</Text>
        </View>
      </View>

      <View style={{ paddingHorizontal: 8, gap: 2 }}>
        <NavRow
          active={s.screen() === "inbox"}
          onPress={s.backToInbox}
          label="Inbox"
          count={s.queue().length}
          accent={s.blockedCount() > 0 ? C.amber : undefined}
        />
        <NavRow active={s.screen() === "agents"} onPress={s.openAgents} label="Agents" count={s.allAgents().length} />
        <NavRow
          active={s.screen() === "machines"}
          onPress={s.openMachines}
          label="Machines"
          hint={(s.remote().host?.approvedCount ?? 0) > 0 ? `${s.remote().host?.approvedCount} connected` : "connect"}
        />
        <NavRow active={s.screen() === "memory"} onPress={s.openMemory} label="One Memory" />
      </View>

      <View style={{ height: 8 }} />

      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 8, paddingBottom: 10, gap: 8 }}>
        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingVertical: 4 }}>
            <Label>BOTS</Label>
            <Text style={{ fontSize: 10, color: C.faint }}>{s.bots().length}</Text>
          </View>
          <If when={s.bots().length === 0}>
            <Text style={{ fontSize: 10.5, lineHeight: 15, color: C.faint, paddingHorizontal: 8 }}>
              Make any agent permanent and it stays here, even when its Mac is closed.
            </Text>
          </If>
          <Each of={s.bots()} key={(b) => b.id}>
            {(bot) => {
              const live = () => s.allAgents().find((a) => a.name === bot().name);
              return (
                <View
                  role="button"
                  accessibilityLabel={`Bot ${bot().name}`}
                  onPress={() => {
                    const a = live();
                    if (a) s.selectAgent(a.name);
                    else s.showToast(`${bot().name} is offline on its machine`);
                  }}
                  hoverStyle={{ backgroundColor: "#1A1F29" }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderRadius: 8,
                    backgroundColor: s.selected() === bot().name && s.screen() === "agent" ? "#1E2738" : "transparent",
                  }}
                >
                  <Avatar label={bot().avatar} color={agentColor(bot().name)} size={24} />
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: C.text, numberOfLines: 1 }}>{bot().name}</Text>
                    <Text style={{ fontSize: 9.5, color: live() ? "#9BE7B7" : C.muted, numberOfLines: 1 }}>
                      {live() ? `${live()!.kind} · online` : "sleeping · offline"}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 10.5, color: bot().pinned ? C.amber : C.faint }}>{bot().pinned ? "★" : "☆"}</Text>
                </View>
              );
            }}
          </Each>
        </View>

        <View style={{ gap: 3 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, paddingVertical: 4 }}>
            <Label>PROJECTS</Label>
            <Text style={{ fontSize: 10, color: C.faint }}>{groups().length}</Text>
          </View>
          <If when={groups().length === 0}>
            <View style={{ paddingHorizontal: 8, gap: 7 }}>
              <Text style={{ fontSize: 11, lineHeight: 16, color: C.muted }}>
                No agents running. Start Claude Code, Codex or OpenCode inside a herdr pane.
              </Text>
              <View
                role="button"
                accessibilityLabel="Preview sample inbox"
                onPress={s.toggleDemo}
                style={{ alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 6, backgroundColor: "#1E2738", borderWidth: 1, borderColor: C.border }}
              >
                <Text style={{ fontSize: 11, color: "#A9CBFF", fontWeight: "600" }}>Preview sample inbox</Text>
              </View>
            </View>
          </If>
          <Each of={groups()} key={(g) => g.key}>
            {(group) => (
              <View style={{ gap: 1 }}>
                <View
                  role="button"
                  accessibilityLabel={`Project ${group().project}`}
                  onPress={() => toggleGroup(group().key)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 7 }}
                >
                  <Text style={{ fontSize: 9, color: C.faint }}>{folded()[group().key] ? "▸" : "▾"}</Text>
                  <Text style={{ fontSize: 11.5, fontWeight: "600", color: C.soft, flex: 1, numberOfLines: 1 }}>{group().project}</Text>
                  <Text style={{ fontSize: 9.5, color: C.faint }}>{group().agents.length}</Text>
                </View>
                <Text style={{ fontSize: 9.5, color: C.faint, paddingHorizontal: 22, paddingBottom: 2, numberOfLines: 1 }}>
                  {shortPath(group().cwd)}
                </Text>
                <If when={!folded()[group().key]}>
                  <Each of={group().agents} key={(a) => a.name}>
                    {(agent) => (
                      <View>
                        <AgentRow
                          store={s}
                          agent={agent()}
                          active={s.selected() === agent().name && s.screen() === "agent"}
                        />
                      </View>
                    )}
                  </Each>
                </If>
              </View>
            )}
          </Each>
        </View>
      </Scroll>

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
            <Text style={{ fontSize: 9.5, color: C.amber, fontWeight: "700" }}>DEMO</Text>
          </If>
        </View>
        <Text style={{ fontSize: 10, color: C.faint, numberOfLines: 1 }}>
          {env()?.connected ? `events ${env()?.events ?? 0} · Settings` : "Start herdr to connect · Settings"}
        </Text>
      </View>
    </View>
  );
}
