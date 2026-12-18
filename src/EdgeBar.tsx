import { Image, Scroll, Text, View, effect, signal } from "nsh";
import appLogo from "../resources/logo.png";
import { currentWindow, displays, Window } from "nsh/desktop";
import { C } from "./components";
import { AppIcons, Lucide } from "./icons";
import {
  codingAgentKindLabel,
  edgeAgentsForStatus,
  edgePanelFitsAbove,
  edgeStatusCounts,
  latestSessionInfo,
  prioritizeEdgeAgent,
  projectName,
  STATUS_COLORS,
  STATUS_LABELS,
  type Agent,
  type AgentStatus,
} from "./model";
import type { OneStore } from "./store";

const COLLAPSED_WIDTH = 232;
const EXPANDED_WIDTH = 304;
const BAR_HEIGHT = 42;
const PANEL_GAP = 0;
const CLOSE_DELAY_MS = 260;
const AUTO_ALERT_MS = 12000;
const STATUSES: AgentStatus[] = ["blocked", "working", "done", "idle"];

/// Always-on-top floating edge shortcut panel:
/// numeric status counters instead of dots; hovering a number previews the
/// coding agents in that group with their latest session; clicking an agent
/// (or clicking the same number again) opens that session in the main window.
export function EdgeBar(props: { store: OneStore }) {
  const s = props.store;
  const hovered = signal(false);
  const pinned = signal(false);
  const autoAlert = signal(false);
  const highlightAgent = signal<string | null>(null);
  const hoverStatus = signal<AgentStatus>("blocked");
  const savedEdge = s.state().settings;
  const anchor = signal<{ x: number; y: number } | null>(
    typeof savedEdge.edgeX === "number" && typeof savedEdge.edgeY === "number"
      ? { x: savedEdge.edgeX, y: savedEdge.edgeY }
      : null,
  );
  let closeTimer: number | undefined;
  let autoTimer: number | undefined;
  let lastAlertId = 0;

  const cancelClose = () => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const cancelAuto = () => {
    if (autoTimer !== undefined) {
      clearTimeout(autoTimer);
      autoTimer = undefined;
    }
  };

  const scheduleAutoClose = () => {
    cancelAuto();
    if (pinned()) return;
    autoTimer = setTimeout(() => {
      autoTimer = undefined;
      if (!pinned()) {
        hovered.set(false);
        autoAlert.set(false);
      }
    }, AUTO_ALERT_MS);
  };

  const scheduleClose = () => {
    cancelClose();
    if (pinned()) return;
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      if (!pinned()) hovered.set(false);
    }, CLOSE_DELAY_MS);
  };

  const agents = () => s.allAgents();
  const counts = () => edgeStatusCounts(agents());
  const statusList = (): AgentStatus[] => (counts().unknown > 0 ? [...STATUSES, "unknown"] : STATUSES);
  const filtered = () => {
    const list = edgeAgentsForStatus(agents(), hoverStatus());
    return hoverStatus() === "blocked" ? prioritizeEdgeAgent(list, highlightAgent()) : list;
  };
  const open = () => hovered() || pinned();
  const panelHeight = () => {
    const n = filtered().length;
    return Math.min(356, Math.max(116, 48 + Math.max(1, n) * 70));
  };
  const colorFor = (status: AgentStatus) => STATUS_COLORS[status] ?? C.muted;

  let win: ReturnType<typeof currentWindow> | undefined;
  try {
    win = currentWindow();
  } catch {
    win = undefined;
  }

  const activeDisplay = () => {
    const screenList = displays();
    if (screenList.length === 0) return null;
    const saved = anchor();
    if (saved) {
      const containing = screenList.find((d) => {
        const a = d.visibleBounds;
        return saved.x >= a.origin.x - COLLAPSED_WIDTH && saved.x <= a.origin.x + a.size.width && saved.y >= a.origin.y - BAR_HEIGHT && saved.y <= a.origin.y + a.size.height;
      });
      if (containing) return containing;
    }
    return screenList.find((d) => d.primary) ?? screenList[0];
  };

  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

  const barAnchor = () => {
    const area = activeDisplay()?.visibleBounds;
    if (!area) return { x: 0, y: 0, area: null as any };
    const fallbackX = area.origin.x + area.size.width - COLLAPSED_WIDTH - 8;
    const fallbackY = area.origin.y + 8;
    const saved = anchor();
    const x = clamp(saved?.x ?? fallbackX, area.origin.x + 8, area.origin.x + area.size.width - COLLAPSED_WIDTH - 8);
    const y = clamp(saved?.y ?? fallbackY, area.origin.y + 8, area.origin.y + area.size.height - BAR_HEIGHT - 8);
    return { x, y, area };
  };

  const panelAbove = () => {
    if (!open()) return false;
    const { y, area } = barAnchor();
    if (!area) return false;
    return edgePanelFitsAbove(y, BAR_HEIGHT, panelHeight(), area.origin.y, area.origin.y + area.size.height);
  };

  const expandLeft = () => {
    const { x, area } = barAnchor();
    if (!area) return true;
    return x - (EXPANDED_WIDTH - COLLAPSED_WIDTH) >= area.origin.x + 8;
  };

  // Track the last programmatic bounds so the boundsChange listener can tell
  // our own hover expansion from a user drag (and never feedback-loop).
  let lastBoundsKey = "";
  let requestedBounds: { x: number; y: number; width: number; height: number } | null = null;

  // Restore persisted anchor once app state has loaded (edge may mount before main).
  effect(() => {
    if (anchor() !== null) return;
    const settings = s.state().settings;
    if (typeof settings.edgeX === "number" && typeof settings.edgeY === "number") {
      anchor.set({ x: settings.edgeX, y: settings.edgeY });
    }
  });

  // Needs-you notifications automatically open the Edge preview to the blocked
  // agent card, without requiring a hover. The panel closes on its own unless
  // the user pins it or moves the pointer into it.
  effect(() => {
    const alert = s.edgeAlert();
    if (!alert || alert.id <= lastAlertId) return;
    lastAlertId = alert.id;
    hoverStatus.set("blocked");
    highlightAgent.set(alert.agent);
    hovered.set(true);
    autoAlert.set(true);
    cancelClose();
    scheduleAutoClose();
  });

  effect(() => {
    const screenList = displays();
    if (!win || screenList.length === 0) return;
    const { x: barX, y: barY, area } = barAnchor();
    if (!area) return;
    const expanded = open();
    const above = panelAbove();
    const left = expandLeft();
    const delta = EXPANDED_WIDTH - COLLAPSED_WIDTH;
    const width = expanded ? EXPANDED_WIDTH : COLLAPSED_WIDTH;
    const height = expanded ? BAR_HEIGHT + PANEL_GAP + panelHeight() : BAR_HEIGHT;
    // Keep the bar itself fixed on screen: expand left when there is room,
    // otherwise keep the window's left edge and grow right.
    const x = expanded && left ? barX - delta : barX;
    const y = above ? barY - panelHeight() : barY;
    const key = `${Math.round(x)},${Math.round(y)},${width},${height}`;
    if (key === lastBoundsKey) return;
    lastBoundsKey = key;
    requestedBounds = { x, y, width, height };
    win.setBounds({
      origin: { x, y },
      size: { width, height },
      animated: false,
    });
  });

  // Persist user drags: native windowDrag moves the window; map its settled
  // bounds back to the collapsed bar anchor. Programmatic hover expansion is
  // ignored so the anchor never changes while hovering.
  if (win) {
    effect(() => {
      return win!.on("boundsChange", ({ bounds }) => {
        const boundsKey = `${Math.round(bounds.origin.x)},${Math.round(bounds.origin.y)},${Math.round(bounds.size.width)},${Math.round(bounds.size.height)}`;
        if (boundsKey === lastBoundsKey) {
          requestedBounds = null;
          return;
        }
        if (requestedBounds) {
          const same =
            Math.abs(bounds.origin.x - requestedBounds.x) <= 1 &&
            Math.abs(bounds.origin.y - requestedBounds.y) <= 1 &&
            Math.abs(bounds.size.width - requestedBounds.width) <= 1 &&
            Math.abs(bounds.size.height - requestedBounds.height) <= 1;
          requestedBounds = null;
          if (same) return;
        }
        const expanded = open();
        const above = expanded && panelAbove();
        const left = expandLeft();
        const barX = bounds.origin.x + (expanded && left ? EXPANDED_WIDTH - COLLAPSED_WIDTH : 0);
        const barY = above ? bounds.origin.y + bounds.size.height - BAR_HEIGHT : bounds.origin.y;
        const current = anchor();
        if (!current || Math.abs(current.x - barX) > 0.5 || Math.abs(current.y - barY) > 0.5) {
          anchor.set({ x: barX, y: barY });
          s.setEdgePosition(barX, barY);
        }
      });
    });
  }

  const close = () => {
    cancelClose();
    cancelAuto();
    hovered.set(false);
    pinned.set(false);
    autoAlert.set(false);
    highlightAgent.set(null);
  };

  const focusMain = () => {
    const main = Window.get("main");
    if (main) main.focus();
  };

  const enterAgent = (agent: Agent) => {
    s.selectAgent(agent.name);
    s.setView("chat");
    close();
    focusMain();
  };

  const enterCounter = (status: AgentStatus) => {
    cancelClose();
    cancelAuto();
    autoAlert.set(false);
    if (!pinned()) hoverStatus.set(status);
    hovered.set(true);
  };

  const pressCounter = (status: AgentStatus) => {
    cancelAuto();
    autoAlert.set(false);
    if (pinned() && hoverStatus() === status) {
      const first = edgeAgentsForStatus(agents(), status)[0];
      if (first) enterAgent(first);
      else close();
      return;
    }
    hoverStatus.set(status);
    hovered.set(true);
    pinned.set(true);
  };

  const enterWindow = () => {
    cancelClose();
    cancelAuto();
    autoAlert.set(false);
  };

  const leaveWindow = () => {
    scheduleClose();
  };

  return (
    <View
      onMouseEnter={enterWindow}
      onMouseLeave={leaveWindow}
      style={{
        flex: 1,
        flexDirection: open() && panelAbove() ? "column-reverse" : "column",
        alignItems: open() && !expandLeft() ? "flex-start" : "flex-end",
        backgroundColor: "transparent",
      }}
    >
      <View
        onMouseEnter={cancelClose}
        desktop={{ windowDrag: true }}
        style={{ width: COLLAPSED_WIDTH, height: BAR_HEIGHT, alignItems: "center", justifyContent: "center", flexShrink: 0, cursor: "grab" }}
      >
        <View
          style={{
            height: 36,
            width: COLLAPSED_WIDTH,
            paddingHorizontal: 8,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            borderRadius: 18,
            backgroundColor: C.edgePill,
            backdropFilter: C.blur,
            glassEffect: C.glassCard,
            glassTintColor: C.glassTint,
            borderWidth: 1,
            borderColor: counts().blocked > 0 ? "#6B4D1B" : C.borderStrong,
          }}
        >
          <Image
            src={appLogo}
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: "#111113",
              borderWidth: 1,
              borderColor: counts().blocked > 0 ? C.amber : C.borderStrong,
            }}
          />

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Each of={statusList()} key={(st) => st}>
              {(st) => {
                const active = () => open() && hoverStatus() === st();
                const count = () => counts()[st()] ?? 0;
                const color = () => colorFor(st());
                return (
                  <View
                    role="button"
                    accessibilityLabel={`Edge HUD ${STATUS_LABELS[st()]} ${count()}`}
                    tooltip={`${STATUS_LABELS[st()]} · ${count()} agent${count() === 1 ? "" : "s"} · hover to preview, click to open`}
                    onMouseEnter={() => enterCounter(st())}
                    onPress={() => pressCounter(st())}
                    hoverStyle={{ backgroundColor: `${color()}22` }}
                    activeStyle={{ opacity: 0.75 }}
                    style={{
                      minWidth: 24,
                      height: 22,
                      paddingHorizontal: 5,
                      borderRadius: 7,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: active() ? `${color()}33` : "#191B20",
                      borderWidth: 1,
                      borderColor: active() ? color() : count() > 0 ? `${color()}66` : C.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "800",
                        fontFamily: C.mono,
                        color: count() > 0 || active() ? color() : C.faint,
                        opacity: count() === 0 && !active() ? 0.55 : 1,
                      }}
                    >
                      {count()}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          <View style={{ flex: 1 }} />
          <View
            role="button"
            accessibilityLabel="Open Inbox from pill"
            tooltip="Bring the Inbox forward"
            onPress={() => {
              s.backToInbox();
              close();
              focusMain();
            }}
            hoverStyle={{ backgroundColor: C.hoverBg }}
            activeStyle={{ opacity: 0.75 }}
            style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 7, backgroundColor: C.subtleBg, flexShrink: 0 }}
          >
            <Text style={{ fontSize: 10, color: C.soft, fontWeight: "600" }}>Inbox</Text>
          </View>
        </View>
      </View>

      <If when={open()}>
        <View
          onMouseEnter={cancelClose}
          style={{
            width: EXPANDED_WIDTH,
            height: panelHeight(),
            marginTop: PANEL_GAP,
            borderRadius: 14,
            borderTopLeftRadius: 14,
            borderTopRightRadius: 14,
            backgroundColor: C.edgePanel,
            backdropFilter: C.blur,
            glassEffect: C.glassEffect,
            glassTintColor: C.glassTint,
            borderWidth: 1,
            borderColor: C.borderStrong,
            overflow: "hidden",
            flexShrink: 0,
          }}
        >
          <View
            style={{
              height: 44,
              paddingHorizontal: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              borderBottomWidth: 1,
              borderBottomColor: C.border,
              flexShrink: 0,
            }}
          >
            <Text style={{ fontSize: 12.5, fontWeight: "800", color: colorFor(hoverStatus()) }}>
              {STATUS_LABELS[hoverStatus()]}
            </Text>
            <Text style={{ fontSize: 10.5, color: C.muted }}>
              {filtered().length} agent{filtered().length === 1 ? "" : "s"}
            </Text>
            <View style={{ flex: 1 }} />
            <Text style={{ fontSize: 9.5, color: autoAlert() && !pinned() ? C.amber : C.faint, numberOfLines: 1 }}>
              {pinned() ? "click number again to open" : autoAlert() ? "needs you · auto" : "hover · click to pin"}
            </Text>
            <View
              role="button"
              accessibilityLabel="Close edge panel"
              onPress={close}
              hoverStyle={{ backgroundColor: C.hoverBg }}
              style={{ width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center" }}
            >
              <Lucide icon={AppIcons.X} size={14} color={C.muted} />
            </View>
          </View>

          <If when={filtered().length > 0} else={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16, gap: 4 }}>
              <Text style={{ fontSize: 12, color: C.soft }}>No {STATUS_LABELS[hoverStatus()].toLowerCase()} agents</Text>
              <Text style={{ fontSize: 10.5, color: C.faint, textAlign: "center" }}>
                {agents().length === 0 ? "Start a coding agent in herdr to see it here." : "Hover another number to preview that group."}
              </Text>
            </View>
          }>
            <Scroll style={{ flex: 1 }} contentStyle={{ padding: 6, gap: 5 }}>
              <Each of={filtered()} key={(a) => a.name}>
                {(agent) => {
                  const a = () => agent();
                  const recap = () => s.recapFor(a());
                  const info = () => latestSessionInfo(a(), recap());
                  const color = () => colorFor(a().status);
                  return (
                    <View
                      role="button"
                      accessibilityLabel={`Open ${a().name} session`}
                      onPress={() => enterAgent(a())}
                      hoverStyle={{ backgroundColor: C.hoverBg, borderColor: C.borderStrong }}
                      activeStyle={{ opacity: 0.8 }}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: highlightAgent() === a().name ? C.amberSoft : C.card,
                        backdropFilter: C.blur,
                        borderWidth: highlightAgent() === a().name ? 1.5 : 1,
                        borderColor: highlightAgent() === a().name ? C.amber : C.border,
                        gap: 4,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, backgroundColor: C.subtleBg, flexShrink: 0 }}>
                          <Text style={{ fontSize: 9.5, fontWeight: "700", color: C.soft }}>{codingAgentKindLabel(a().kind)}</Text>
                        </View>
                        <If when={highlightAgent() === a().name}>
                          <View style={{ paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, backgroundColor: C.amberSoft, flexShrink: 0 }}>
                            <Text style={{ fontSize: 8.5, fontWeight: "800", color: C.amber }}>NEW</Text>
                          </View>
                        </If>
                        <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text, flex: 1, minWidth: 0, numberOfLines: 1 }}>
                          {a().name}
                        </Text>
                        <Text style={{ fontSize: 10, fontWeight: "700", color: color(), flexShrink: 0 }}>
                          {STATUS_LABELS[a().status]}
                        </Text>
                      </View>

                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: C.soft, numberOfLines: 1 }}>
                        {info().title}
                      </Text>
                      <Text style={{ fontSize: 10.5, lineHeight: 15, color: C.muted, numberOfLines: 2 }}>
                        {info().summary}
                      </Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                        <Text style={{ fontSize: 9.5, color: C.faint, numberOfLines: 1, flex: 1 }}>
                          {projectName(a().cwd)} · session {(a().sessionId || "local").slice(0, 14)}
                        </Text>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
                          <Text style={{ fontSize: 9.5, color: C.faint }}>Open</Text>
                          <Lucide icon={AppIcons.ArrowRight} size={10} color={C.faint} />
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          </If>
        </View>
      </If>
    </View>
  );
}
