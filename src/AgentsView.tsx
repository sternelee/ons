// Agents page: live agents grouped by project/folder, with thread titles from
// Recaps, search and a Bots section — aligned with One's Agents board.
import { Input } from "nsh/base";
import { Scroll, Text, View, signal } from "nsh";
import { Avatar, Btn, C, Card, Dot, Label, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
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

export function ScreenHeader(props: {
  title: string;
  subtitle: string;
  store: OneStore;
  showMachines?: boolean;
  showMemory?: boolean;
}) {
  const s = props.store;
  return (
    <View
      style={{
        paddingHorizontal: 22,
        paddingTop: 16,
        paddingBottom: 12,
        borderBottomWidth: 1,
        borderBottomColor: C.border,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 10,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ fontSize: 21, fontWeight: "800", color: C.text, letterSpacing: -0.4 }}>{props.title}</Text>
        <Text style={{ fontSize: 12, color: C.muted }}>{props.subtitle}</Text>
      </View>
      <If when={props.showMachines}>
        <Btn label="Machines" small onPress={s.openMachines} />
      </If>
      <If when={props.showMemory}>
        <Btn label="Memory" icon={AppIcons.Brain} small onPress={s.openMemory} />
      </If>
      <Btn label="Inbox" small tone="accent" onPress={s.backToInbox} />
    </View>
  );
}

function AgentCard(props: { store: OneStore; agent: Agent }) {
  const s = props.store;
  const a = () => props.agent;
  const recap = () => s.recapFor(a());
  const title = () => threadTitle(a(), recap());
  const isBot = () => s.bots().some((b) => b.name === a().name);
  return (
    <Card
      onPress={() => s.selectAgent(a().name)}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}
    >
      <Avatar label={a().kind.slice(0, 2)} color={agentColor(a().name)} size={34} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.text, numberOfLines: 1 }}>{title()}</Text>
          <Pill label={a().name} color={C.soft} bg="#38383D" />
          <Pill label={a().kind} />
          <If when={isBot()}>
            <Pill label="BOT" color="#FFD48A" bg={C.amberSoft} />
          </If>
        </View>
        <Text style={{ fontSize: 11.5, lineHeight: 17, color: C.muted, numberOfLines: 2 }}>
          {recap()?.summary || "No recap yet — finished turns show their recap and next steps here."}
        </Text>
        <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{shortPath(a().cwd)}</Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Dot status={a().status} size={7} />
          <Text style={{ fontSize: 10.5, fontWeight: "700", color: STATUS_COLORS[a().status] }}>
            {STATUS_LABELS[a().status]}
          </Text>
        </View>
        <Btn label="Open" small tone="ghost" onPress={() => s.selectAgent(a().name)} />
      </View>
    </Card>
  );
}

export function AgentsView(props: { store: OneStore }) {
  const s = props.store;
  const query = signal("");

  const filtered = () => {
    const q = query().trim().toLowerCase();
    const list = s.allAgents();
    if (!q) return list;
    return list.filter((a) => {
      const recap = s.recapFor(a);
      return (
        a.name.toLowerCase().includes(q) ||
        a.kind.toLowerCase().includes(q) ||
        a.cwd.toLowerCase().includes(q) ||
        a.status.toLowerCase().includes(q) ||
        threadTitle(a, recap).toLowerCase().includes(q) ||
        (recap?.summary ?? "").toLowerCase().includes(q)
      );
    });
  };

  const groups = () => {
    const map = new Map<string, { project: string; cwd: string; agents: Agent[] }>();
    for (const agent of filtered()) {
      const project = projectName(agent.cwd);
      const key = `${project}|${agent.cwd}`;
      const entry = map.get(key) ?? { project, cwd: agent.cwd, agents: [] };
      entry.agents.push(agent);
      map.set(key, entry);
    }
    const rank: Record<string, number> = { blocked: 0, working: 1, done: 2, idle: 3, unknown: 4 };
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        agents: [...g.agents].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.project.localeCompare(b.project));
  };

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <ScreenHeader
        title="Agents"
        subtitle={`${s.agents().length} live · ${s.bots().length} bot${s.bots().length === 1 ? "" : "s"} · grouped by project`}
        store={s}
        showMachines
        showMemory
      />

      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 6, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Input
          testID="agent-search"
          value={query()}
          onChange={(e) => query.set(e.value)}
          placeholder="Find agents or folders"
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{
            flex: 1,
            height: 36,
            paddingHorizontal: 12,
            borderRadius: 9,
            backgroundColor: C.inputBg,
            borderWidth: 1,
            borderColor: C.border,
            fontSize: 12.5,
            color: C.text,
            placeholderColor: C.faint,
            caretColor: C.accent,
            selectionColor: "rgba(91,157,255,0.3)",
          }}
        />
        <If when={query().trim().length > 0}>
          <Btn label="Clear" small onPress={() => query.set("")} />
        </If>
      </View>

      <Scroll style={{ flex: 1 }} contentStyle={{ padding: 20, paddingTop: 10, gap: 14, paddingBottom: 96 }}>
        <If when={s.bots().length > 0}>
          <View style={{ gap: 7 }}>
            <Label>BOTS</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Each of={s.bots()} key={(b) => b.id}>
                {(bot) => {
                  const live = () => s.agents().find((a) => a.name === bot().name);
                  return (
                    <View
                      role="button"
                      accessibilityLabel={`Bot ${bot().name}`}
                      onPress={() => {
                        const a = live();
                        if (a) s.selectAgent(a.name);
                        else s.showToast(`${bot().name} is offline on its machine`);
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: C.card,
                        borderWidth: 1,
                        borderColor: C.border,
                      }}
                    >
                      <Avatar label={bot().avatar} color={agentColor(bot().name)} size={26} />
                      <View style={{ gap: 1 }}>
                        <Text style={{ fontSize: 12, fontWeight: "700", color: C.text }}>{bot().name}</Text>
                        <Text style={{ fontSize: 10, color: live() ? "#9BE7B7" : C.muted }}>
                          {live() ? `${live()!.kind} · online` : "sleeping · offline"}
                        </Text>
                      </View>
                      <Lucide icon={AppIcons.Star} size={12} color={bot().pinned ? C.amber : C.faint} />
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        <If when={filtered().length === 0}>
          <View style={{ alignItems: "center", paddingVertical: 48, gap: 10 }}>
            <Text style={{ fontSize: 16, fontWeight: "700", color: C.text }}>
              {s.allAgents().length === 0 ? "No agents running." : "No agents match that search."}
            </Text>
            <Text style={{ fontSize: 12.5, color: C.muted, textAlign: "center", maxWidth: 420 }}>
              Ask Ons to start one from the Router, or start Claude Code / Codex / OpenCode inside a herdr pane.
            </Text>
            <Btn label="Open Router" primary onPress={s.openRouter} />
          </View>
        </If>

        <Each of={groups()} key={(g) => `${g.project}|${g.cwd}`}>
          {(group) => (
            <View style={{ gap: 7 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 18, height: 18, borderRadius: 5, alignItems: "center", justifyContent: "center", backgroundColor: C.subtleBg, borderWidth: 1, borderColor: C.border }}>
                  <Lucide icon={AppIcons.ChevronRight} size={13} color={C.soft} />
                </View>
                <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text }}>{group().project}</Text>
                <Text style={{ fontSize: 10.5, color: C.faint }}>{shortPath(group().cwd)}</Text>
                <View style={{ flex: 1 }} />
                <Text style={{ fontSize: 10.5, color: C.muted }}>{group().agents.length}</Text>
              </View>
              <View style={{ gap: 8 }}>
                <Each of={group().agents} key={(a) => a.name}>
                  {(agent) => (
                    <View>
                      <AgentCard store={s} agent={agent()} />
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  );
}
