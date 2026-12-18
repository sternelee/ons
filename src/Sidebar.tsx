import { Image, Scroll, Text, View } from "nsh";
import appLogo from "../resources/logo.png";
import { Avatar, Btn, C, Label } from "./components";
import { AppIcons, Lucide } from "./icons";
import {
  agentColor,
  projectName,
  STATUS_COLORS,
  STATUS_LABELS,
  threadTitle,
  type Agent,
} from "./model";
import type { OneStore } from "./store";

function GroupHeader(props: { label: string; count: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 4 }}>
      <Text style={{ fontSize: 11.5, fontWeight: "700", color: C.muted, letterSpacing: 0.2 }}>{props.label}</Text>
      <View style={{ flex: 1 }} />
      <Text style={{ fontSize: 10, color: C.faint }}>{props.count}</Text>
    </View>
  );
}

function InboxAgentRow(props: { store: OneStore; agent: Agent }) {
  const s = props.store;
  const a = () => props.agent;
  const recap = () => s.recapFor(a());
  const selected = () => s.selected() === a().name && s.screen() === "agent";
  const isBot = () => s.bots().some((b) => b.name === a().name);
  const subtitle = () => {
    const r = recap();
    if (r?.summary) return r.summary;
    return `${a().name} · ${a().kind}`;
  };
  return (
    <View
      role="button"
      accessibilityLabel={`Agent ${a().name}`}
      onPress={() => s.selectAgent(a().name)}
      hoverStyle={{ backgroundColor: C.hoverBg }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 9,
        paddingVertical: 8,
        borderRadius: 12,
        backgroundColor: selected() ? "#3A3A3E" : "transparent",
        borderWidth: 1,
        borderColor: selected() ? "#4E4E54" : "transparent",
      }}
    >
      <View style={{ width: 32, height: 32 }}>
        <Avatar label={a().kind.slice(0, 2)} color={agentColor(a().name)} size={30} />
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: 11,
            height: 11,
            borderRadius: 6,
            backgroundColor: STATUS_COLORS[a().status],
            borderWidth: 2,
            borderColor: selected() ? "#3A3A3E" : C.panel,
          }}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 13, fontWeight: "700", color: C.text, numberOfLines: 1 }}>
          {threadTitle(a(), recap())}
        </Text>
        <Text style={{ fontSize: 11, color: C.muted, numberOfLines: 1 }}>
          {subtitle()}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: 3 }}>
        <Text style={{ fontSize: 10, color: C.faint, numberOfLines: 1 }}>{projectName(a().cwd)}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <If when={isBot()}>
            <Lucide icon={AppIcons.Star} size={10} color={C.amber} />
          </If>
          <Text style={{ fontSize: 9.5, color: STATUS_COLORS[a().status], fontWeight: "600" }}>
            {STATUS_LABELS[a().status]}
          </Text>
        </View>
      </View>
    </View>
  );
}

export function Sidebar(props: { store: OneStore }) {
  const s = props.store;
  const env = () => s.snap();
  const all = () => s.allAgents();
  const byStatus = (statuses: string[]) => all().filter((a) => statuses.includes(a.status));

  return (
    <View
      style={{
        width: 252,
        alignSelf: "stretch",
        backgroundColor: C.panel,
        backdropFilter: C.blur,
        glassEffect: C.glassEffect,
        glassTintColor: C.glassTint,
        borderRightWidth: 1,
        borderRightColor: C.border,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8 }}>
        <Image
          src={appLogo}
          style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: "#1B1B1D" }}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ fontSize: 14.5, fontWeight: "800", color: C.text, numberOfLines: 1 }}>Ons</Text>
          <Text style={{ fontSize: 9.5, color: C.muted, numberOfLines: 1 }}>Inbox for every agent</Text>
        </View>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: env()?.connected ? C.green : C.red }} />
        <If when={s.demo()}>
          <Text style={{ fontSize: 9, color: C.amber, fontWeight: "700" }}>DEMO</Text>
        </If>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, paddingBottom: 8 }}>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Btn
            label="Agents"
            icon={AppIcons.Bot}
            tone={s.screen() === "agents" ? "accent" : "ghost"}
            small
            style={{ alignSelf: "stretch" }}
            onPress={s.openAgents}
          />
        </View>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Btn
            label="Machines"
            icon={AppIcons.MonitorSmartphone}
            tone={s.screen() === "machines" ? "accent" : "ghost"}
            small
            style={{ alignSelf: "stretch" }}
            onPress={s.openMachines}
          />
        </View>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Btn
            label="Memory"
            icon={AppIcons.Brain}
            tone={s.screen() === "memory" ? "accent" : "ghost"}
            small
            style={{ alignSelf: "stretch" }}
            onPress={s.openMemory}
          />
        </View>
      </View>

      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 8, paddingBottom: 10 }}>
        <If when={all().length === 0}>
          <View style={{ paddingHorizontal: 8, paddingTop: 10, gap: 8 }}>
            <Text style={{ fontSize: 11.5, lineHeight: 17, color: C.muted }}>
              No agents running. Start Claude Code, Codex or OpenCode inside herdr or herdr app.
            </Text>
            <View
              role="button"
              accessibilityLabel="Preview sample inbox"
              onPress={s.toggleDemo}
              style={{ alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 5, borderRadius: 7, backgroundColor: C.border, borderWidth: 1, borderColor: C.border }}
            >
              <Text style={{ fontSize: 11, color: C.text, fontWeight: "600" }}>Preview sample inbox</Text>
            </View>
          </View>
        </If>

        <If when={byStatus(["blocked"]).length > 0}>
          <GroupHeader label="Needs you" count={byStatus(["blocked"]).length} />
          <View style={{ gap: 2 }}>
            <Each of={byStatus(["blocked"])} key={(a) => a.name}>
              {(agent) => <View><InboxAgentRow store={s} agent={agent()} /></View>}
            </Each>
          </View>
        </If>

        <If when={byStatus(["done"]).length > 0}>
          <GroupHeader label="Finished" count={byStatus(["done"]).length} />
          <View style={{ gap: 2 }}>
            <Each of={byStatus(["done"])} key={(a) => a.name}>
              {(agent) => <View><InboxAgentRow store={s} agent={agent()} /></View>}
            </Each>
          </View>
        </If>

        <If when={byStatus(["working"]).length > 0}>
          <GroupHeader label="Working" count={byStatus(["working"]).length} />
          <View style={{ gap: 2 }}>
            <Each of={byStatus(["working"])} key={(a) => a.name}>
              {(agent) => <View><InboxAgentRow store={s} agent={agent()} /></View>}
            </Each>
          </View>
        </If>

        <If when={byStatus(["idle", "unknown"]).length > 0}>
          <GroupHeader label="Quiet" count={byStatus(["idle", "unknown"]).length} />
          <View style={{ gap: 2 }}>
            <Each of={byStatus(["idle", "unknown"])} key={(a) => a.name}>
              {(agent) => <View><InboxAgentRow store={s} agent={agent()} /></View>}
            </Each>
          </View>
        </If>
      </Scroll>

      <View
        role="button"
        accessibilityLabel="Open settings and diagnostics"
        onPress={s.openSettings}
        hoverStyle={{ backgroundColor: C.hoverBg }}
        style={{
          marginHorizontal: 8,
          marginBottom: 8,
          paddingHorizontal: 10,
          paddingVertical: 9,
          borderRadius: 10,
          backgroundColor: C.card,
          backdropFilter: C.blur,
          borderWidth: 1,
          borderColor: C.border,
          gap: 4,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Lucide icon={AppIcons.Settings} size={15} color={C.soft} />
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text, flex: 1 }}>Settings</Text>
          <Text style={{ fontSize: 10, color: C.faint, fontFamily: C.mono }}>⌘,</Text>
        </View>
        <Text style={{ fontSize: 9.5, color: C.faint, numberOfLines: 1 }}>
          {s.relayState() === "on"
            ? s.relayHostId() === "__local__"
              ? `Relay · This device · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}`
              : `Remote · ${s.relayHosts().find((h) => h.hostId === s.relayHostId())?.name || "relay"} · ${s.agents().length} agent${s.agents().length === 1 ? "" : "s"}`
            : env()?.connected ? `Connected · herdr ${env()?.version ?? ""} · events ${env()?.events ?? 0}` : "herdr offline"}
        </Text>
      </View>
    </View>
  );
}
