import { effect, Text, View } from "nsh";
import { currentWindow, displays, Window } from "nsh/desktop";
import { C, Dot } from "./components";
import { projectName, STATUS_COLORS, STATUS_LABELS } from "./model";
import type { OneStore } from "./store";

const EDGE_WIDTH = 54;
const EDGE_HEIGHT = 268;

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
    const x = area.origin.x + area.size.width - EDGE_WIDTH - 6;
    const y = area.origin.y + Math.max(64, area.size.height / 2 - EDGE_HEIGHT / 2);
    win.setBounds({
      origin: { x, y },
      size: { width: EDGE_WIDTH, height: EDGE_HEIGHT },
      animated: false,
    });
  });

  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "transparent" }}>
      <View
        style={{
          width: 40,
          paddingVertical: 8,
          alignItems: "center",
          gap: 7,
          borderRadius: 20,
          backgroundColor: "#0D1016F0",
          borderWidth: 1,
          borderColor: waiting() > 0 ? "#6B4D1B" : C.borderStrong,
          boxShadow: [{ x: 0, y: 8, blur: 24, color: "#00000088" }],
        }}
      >
        <View
          style={{
            width: 18,
            height: 18,
            borderRadius: 9,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: waiting() > 0 ? C.amber : C.accent,
            marginBottom: 2,
          }}
        >
          <Text style={{ fontSize: 10, fontWeight: "800", color: waiting() > 0 ? "#1A1205" : "#FFFFFF" }}>O</Text>
        </View>

        <Each of={agents()} key={(a) => a.name}>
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
              hoverStyle={{ backgroundColor: "#1E2738", scale: 1.12 }}
              style={{
                width: 26,
                height: 26,
                borderRadius: 13,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor:
                  s.selected() === agent().name && s.screen() === "agent" && s.view() !== "terminal"
                    ? "#22314A"
                    : "transparent",
              }}
            >
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: STATUS_COLORS[agent().status],
                  borderWidth: 1,
                  borderColor: "#FFFFFF22",
                }}
              />
            </View>
          )}
        </Each>

        <If when={agents().length === 0}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.faint, opacity: 0.6 }} />
        </If>
      </View>
    </View>
  );
}
