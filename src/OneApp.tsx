import { effect, keymap, Text, View, windowSize } from "nsh";
import { TitleBar } from "nsh/base";
import { AgentView } from "./AgentView";
import { Btn, C, Dot, Pill } from "./components";
import { InboxView } from "./InboxView";
import { RouterPanel } from "./RouterPanel";
import { SettingsPanel } from "./SettingsPanel";
import { Sidebar } from "./Sidebar";
import { createStore } from "./store";
import { STATUS_COLORS } from "./model";

export const store = createStore();

export function OneApp() {
  const s = store;
  const compact = () => windowSize().width < 820;
  const env = () => s.snap();

  s.start();

  effect(() => {
    const offs = [
      keymap.bind(
        "j",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.moveInbox(1);
        },
        { when: "notEditing" },
      ),
      keymap.bind(
        "k",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.moveInbox(-1);
        },
        { when: "notEditing" },
      ),
      keymap.bind(
        "1",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.quickReply("1");
        },
        { when: "notEditing" },
      ),
      keymap.bind(
        "2",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.quickReply("2");
        },
        { when: "notEditing" },
      ),
      keymap.bind(
        "3",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.quickReply("3");
        },
        { when: "notEditing" },
      ),
      keymap.bind(
        "e",
        () => {
          if (s.screen() === "inbox" && !s.settingsOpen() && !s.routerOpen() && !s.shellConfirm()) s.archiveCurrent();
        },
        { when: "notEditing" },
      ),
      keymap.bind("mod+shift+r", () => s.openRouter()),
      keymap.bind("escape", () => {
        if (s.pending()) {
          s.cancelPending();
        } else if (s.shellConfirm()) {
          s.cancelShellSend();
        } else if (s.routerOpen()) {
          s.closeRouter();
        } else if (s.settingsOpen()) {
          s.closeSettings();
        } else if (s.screen() === "agent") {
          s.backToInbox();
        }
      }),
    ];
    return () => {
      offs.forEach((off) => off());
    };
  });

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

      {/* Pending send: 1.5s take-it-back buffer. */}
      <If when={s.pending() !== null}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 22, alignItems: "center", zIndex: 60, pointerEvents: "box-none" }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingHorizontal: 14,
              paddingVertical: 9,
              borderRadius: 11,
              backgroundColor: "#1B1A12F2",
              borderWidth: 1,
              borderColor: "#5A4218",
              boxShadow: [{ x: 0, y: 8, blur: 26, color: "#00000088" }],
            }}
          >
            <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.amber }} />
            <Text style={{ fontSize: 12.5, fontWeight: "600", color: "#FFE1AD" }}>
              Sending {s.pending()?.label} to {s.pending()?.agent} in 1.5s
            </Text>
            <Btn label="Esc · Take it back" tone="amber" small onPress={s.cancelPending} />
          </View>
        </View>
      </If>

      <If when={s.pending() === null && s.toast() !== null}>
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 22, alignItems: "center", zIndex: 60, pointerEvents: "none" }}>
          <View
            style={{
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: 10,
              backgroundColor: "#151A22F2",
              borderWidth: 1,
              borderColor: C.borderStrong,
            }}
          >
            <Text style={{ fontSize: 12, color: C.text, fontWeight: "500" }}>{s.toast()}</Text>
          </View>
        </View>
      </If>

      <If when={s.shellConfirm() !== null}>
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            backgroundColor: "#05070ACC",
            alignItems: "center",
            justifyContent: "center",
            padding: 28,
            zIndex: 110,
          }}
        >
          <View
            style={{
              width: 520,
              maxWidth: "100%",
              backgroundColor: C.panel,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: "#5A4218",
              padding: 18,
              gap: 12,
              boxShadow: [{ x: 0, y: 18, blur: 48, color: "#00000088" }],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: C.amber }} />
              <Text style={{ fontSize: 15, fontWeight: "800", color: C.text, flex: 1 }}>Run shell command?</Text>
              <Pill label="HIGH RISK · CONFIRM" color="#FFD48A" bg={C.amberSoft} />
            </View>
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>
              A message starting with <Text style={{ fontFamily: C.mono, color: "#FFD48A" }}>!</Text> is typed directly
              into the target terminal and executed as a shell command. Confirm the exact text:
            </Text>
            <View style={{ backgroundColor: "#0B0D12", borderRadius: 8, borderWidth: 1, borderColor: C.border, padding: 10 }}>
              <Text style={{ fontSize: 12.5, lineHeight: 18, color: "#FFE1AD", fontFamily: C.mono }}>
                {s.shellConfirm()?.text ?? ""}
              </Text>
            </View>
            <Text style={{ fontSize: 11, color: C.muted }}>
              Target: {s.shellConfirm()?.agent.name} · One still holds the reply in the 1.5s undo buffer after you confirm.
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1 }} />
              <Btn label="Cancel" onPress={s.cancelShellSend} />
              <Btn label="Run command" tone="danger" onPress={s.confirmShellSend} />
            </View>
          </View>
        </View>
      </If>

      <If when={s.routerOpen()}>
        <RouterPanel store={s} />
      </If>

      <If when={s.settingsOpen()}>
        <SettingsPanel store={s} />
      </If>
    </View>
  );
}
