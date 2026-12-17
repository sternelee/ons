import { effect, Text, View } from "nsh";
import { currentWindow, displays, Window } from "nsh/desktop";
import { C } from "./components";
import { projectName, STATUS_COLORS, STATUS_LABELS } from "./model";
import type { OneStore } from "./store";

const EDGE_WIDTH = 232;
const EDGE_HEIGHT = 42;

/// Always-on-top floating edge HUD: one coloured dot per active agent.
/// Clicking a dot selects the agent in the main window.
export function EdgeBar(props: { store: OneStore }) {
  const s = props.store;
  const agents = () => s.allAgents();
  const waiting = () => s.blockedCount();

  let win: ReturnType<typeof currentWindow> | undefined;
  try {
    win = currentWindow();
  } catch {
    win = undefined;
  }

  effect(() => {
    const screenList = displays();
    if (!win || screenList.length === 0) return;
    // Prefer the display the main window is on, else the primary display.
    const main = Window.get("main");
    const mainDisplay = main?.state()?.display;
    const display = mainDisplay ?? screenList.find((d) => d.primary) ?? screenList[0];
    const area = display.visibleBounds;
    const x = area.origin.x + area.size.width - EDGE_WIDTH - 8;
    const y = area.origin.y + 8;
    win.setBounds({
      origin: { x, y },
      size: { width: EDGE_WIDTH, height: EDGE_HEIGHT },
      animated: false,
    });
  });

  const summary = () => {
    const list = agents();
    const blocked = list.filter((a) => a.status === "blocked").length;
    const working = list.filter((a) => a.status === "working").length;
    const done = list.filter((a) => a.status === "done").length;
    if (blocked > 0) return { text: `${blocked} needs you`, color: C.amber };
    if (working > 0) return { text: `${working} working`, color: C.accent };
    if (done > 0) return { text: `${done} done`, color: C.green };
    if (list.length > 0) return { text: `${list.length} idle`, color: C.muted };
    return { text: "Inbox zero", color: C.muted };
  };

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" }}>
      <View
        style={{
          height: 36,
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          borderRadius: 18,
          backgroundColor: "#0D1016F5",
          borderWidth: 1,
          borderColor: waiting() > 0 ? "#6B4D1B" : C.borderStrong,
        }}
      >
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 11,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: waiting() > 0 ? C.amber : C.accent,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "800", color: waiting() > 0 ? "#1A1205" : "#FFFFFF" }}>O</Text>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Each of={agents().slice(0, 4)} key={(a) => a.name}>
            {(agent) => (
              <View
                role="button"
                accessibilityLabel={`Edge HUD ${agent().name} ${STATUS_LABELS[agent().status]}`}
                tooltip={`${agent().name} · ${STATUS_LABELS[agent().status]} · ${projectName(agent().cwd)}`}
                onPress={() => {
                  s.selectAgent(agent().name);
                  const main = Window.get("main");
                  if (main) main.focus();
                }}
                hoverStyle={{ scale: 1.2 }}
                style={{ width: 12, height: 20, alignItems: "center", justifyContent: "center" }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: STATUS_COLORS[agent().status],
                    borderWidth: s.selected() === agent().name && s.screen() === "agent" ? 1 : 0,
                    borderColor: "#FFFFFF",
                  }}
                />
              </View>
            )}
          </Each>
        </View>

        <View style={{ width: 1, height: 16, backgroundColor: C.border }} />
        <Text
          style={{
            fontSize: 10.5,
            fontWeight: "700",
            color: summary().color,
            flex: 1,
            minWidth: 52,
            numberOfLines: 1,
            lineHeight: 14,
            letterSpacing: 0,
          }}
        >
          {summary().text}
        </Text>
        <View
          role="button"
          accessibilityLabel="Open Inbox from pill"
          tooltip="Bring the Inbox forward"
          onPress={() => {
            s.backToInbox();
            const main = Window.get("main");
            if (main) main.focus();
          }}
          hoverStyle={{ backgroundColor: "#2A3850" }}
          activeStyle={{ opacity: 0.75 }}
          style={{ paddingHorizontal: 6, paddingVertical: 3, borderRadius: 7, backgroundColor: "#1E2738", flexShrink: 0 }}
        >
          <Text style={{ fontSize: 10, color: C.soft, fontWeight: "600" }}>Inbox</Text>
        </View>
      </View>
    </View>
  );
}
