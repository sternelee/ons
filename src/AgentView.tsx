import { Text, View, Scroll } from "nsh";
import { Input } from "nsh/base";
import { Avatar, Btn, C, Card, Dot, KeyCap, Label, Pill } from "./components";
import {
  cleanTail,
  threadTitle,
  defaultOptions,
  projectName,
  shortPath,
  STATUS_COLORS,
  STATUS_LABELS,
  type Agent,
  type ChatMessage,
} from "./model";
import type { OneStore } from "./store";

function MessageBubble(props: { message: ChatMessage }) {
  const m = () => props.message;
  const user = () => m().role === "user";
  return (
    <View style={{ alignItems: user() ? "flex-end" : "flex-start", gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ fontSize: 10, fontWeight: "700", color: user() ? C.accent : C.muted, letterSpacing: 0.4 }}>
          {user() ? "YOU" : "AGENT"}
        </Text>
        <If when={!!m().ts}>
          <Text style={{ fontSize: 9.5, color: C.faint }}>
            {(m().ts ?? "").replace("T", " ").slice(0, 19)}
          </Text>
        </If>
      </View>
      <View
        selectable
        style={{
          maxWidth: "84%",
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderRadius: 11,
          backgroundColor: user() ? "#1D2A41" : C.card,
          borderWidth: 1,
          borderColor: user() ? "#2B426A" : C.border,
        }}
      >
        <Text
          style={{ fontSize: 12.5, lineHeight: 19, color: user() ? "#D9E7FF" : C.text, userSelect: "text", cursor: "text" }}
        >
          {m().text}
        </Text>
      </View>
    </View>
  );
}

export function AgentView(props: { store: OneStore }) {
  const s = props.store;
  const agent = (): Agent | null => {
    const name = s.selected();
    if (!name) return null;
    return s.agents().find((a) => a.name === name) ?? s.allAgents().find((a) => a.name === name) ?? null;
  };
  const isBot = () => {
    const a = agent();
    return a ? s.bots().some((b) => b.name === a.name) : false;
  };
  const opts = () => {
    const parsed = s.options();
    return parsed.length > 0 ? parsed : defaultOptions();
  };
  const pendingForAgent = () => {
    const p = s.pending();
    const a = agent();
    return p && a && p.agent === a.name ? p : null;
  };

  return (
    <If when={agent() === null} else={<AgentBody store={s} />}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: C.text }}>Select an agent</Text>
        <Text style={{ fontSize: 12.5, color: C.muted }}>Pick one from the sidebar or the edge rail.</Text>
      </View>
    </If>
  );
}

function AgentBody(props: { store: OneStore }) {
  const s = props.store;
  const a = () => {
    const name = s.selected();
    return s.agents().find((x) => x.name === name) ?? s.allAgents().find((x) => x.name === name) ?? null;
  };
  const isBot = () => {
    const cur = a();
    return cur ? s.bots().some((b) => b.name === cur.name) : false;
  };
  const opts = () => {
    const parsed = s.options();
    return parsed.length > 0 ? parsed : defaultOptions();
  };
  const pendingForAgent = () => {
    const p = s.pending();
    const cur = a();
    return p && cur && p.agent === cur.name ? p : null;
  };
  const r = () => s.recap();
  const isBlocked = () => a()?.status === "blocked";

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: C.border, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Btn label="← Inbox" tone="ghost" small onPress={s.backToInbox} />
          <Avatar label={a()?.kind.slice(0, 2).toUpperCase() ?? "AI"} size={30} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Dot status={a()?.status ?? "unknown"} size={8} />
              <Text style={{ fontSize: 16, fontWeight: "800", color: C.text, letterSpacing: -0.2, numberOfLines: 1, flexShrink: 1 }}>
                {a() ? threadTitle(a()!, s.recap()) : ""}
              </Text>
              <Pill label={a()?.name ?? ""} color={C.soft} bg="#1D2330" />
              <Pill label={a()?.kind ?? ""} />
              <If when={isBot()}>
                <Pill label="BOT · permanent" color="#FFD48A" bg={C.amberSoft} />
              </If>
            </View>
            <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
              {shortPath(a()?.cwd ?? "")} · {(a()?.paneId ?? "").startsWith("hc:") ? `Herdr app · ${(a()?.paneId ?? "").slice(3)}` : `herdr · ${a()?.paneId || "—"}`} · session {a()?.sessionId || "local"}
            </Text>
          </View>
          <Pill
            label={STATUS_LABELS[a()?.status ?? "unknown"]}
            color={STATUS_COLORS[a()?.status ?? "unknown"]}
            bg="#161B25"
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: "#0F1218", borderRadius: 8, padding: 2, borderWidth: 1, borderColor: C.border }}>
            <View
              role="button"
              accessibilityLabel="Chat view"
              onPress={() => s.setView("chat")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "chat" ? "#24314A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "chat" ? "#BFD7FF" : C.muted }}>Chat</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="Terminal view"
              onPress={() => s.setView("terminal")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "terminal" ? "#24314A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "terminal" ? "#BFD7FF" : C.muted }}>Terminal</Text>
            </View>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          <If when={!isBot()}>
            <Btn label="Make permanent" tone="amber" small onPress={() => a() && s.makeBot(a()!)} />
          </If>
          <If when={isBot()}>
            <Btn
              label="Back to ordinary agent"
              tone="ghost"
              small
              onPress={() => {
                const cur = a();
                const bot = cur ? s.bots().find((b) => b.name === cur.name) : null;
                if (bot) s.removeBot(bot.id);
              }}
            />
          </If>
          <Btn label="Focus" small onPress={() => a() && s.focusAgent(a()!)} />
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
            {s.view() === "chat" ? "Chat reads the local session file" : "Terminal reads herdr/hc pane output"}
          </Text>
        </View>
      </View>

      <If when={s.view() === "terminal"} else={<ChatPane store={s} />}>
        <Scroll style={{ flex: 1, backgroundColor: "#0A0C10" }} contentStyle={{ padding: 0 }}>
          <View selectable style={{ padding: 16 }}>
            <Text
              style={{
                fontSize: 11.5,
                lineHeight: 17.5,
                color: "#D3DAE7",
                fontFamily: C.mono,
                userSelect: "text",
                cursor: "text",
              }}
            >
              {s.terminal() || "No terminal output yet. herdr pane.read returns the recent-unwrapped tail."}
            </Text>
          </View>
        </Scroll>
      </If>

      <If when={isBlocked()}>
        <View style={{ paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: "#17130B", gap: 7 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
            <Label style={{ color: C.amber }}>BLOCKED — QUICK REPLY</Label>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Each of={opts()} key={(o) => o.key}>
              {(opt, i) => (
                <View
                  role="button"
                  accessibilityLabel={`Reply ${opt().key} ${opt().label}`}
                  onPress={() => s.quickReply(opt().key)}
                  hoverStyle={{ opacity: 0.9 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                    paddingHorizontal: 9,
                    paddingVertical: 6,
                    borderRadius: 8,
                    backgroundColor: i() === 0 ? C.amberSoft : "#141821",
                    borderWidth: 1,
                    borderColor: i() === 0 ? "#6B4D1B" : C.border,
                  }}
                >
                  <KeyCap label={opt().key} active={i() === 0} />
                  <Text style={{ fontSize: 12, fontWeight: i() === 0 ? "700" : "500", color: i() === 0 ? "#FFE1AD" : C.soft }}>
                    {opt().label}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.panel, gap: 7 }}>
        <If when={pendingForAgent() !== null}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: "#5A4218" }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
            <Text style={{ fontSize: 11.5, color: "#FFD48A", fontWeight: "600", flex: 1 }}>
              Sending {pendingForAgent()?.label} to {pendingForAgent()?.agent} in 1.5s
            </Text>
            <Btn label="Esc · Take it back" tone="amber" small onPress={s.cancelPending} />
          </View>
        </If>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Input
            value={s.draft()}
            onChange={(e) => s.draft.set(e.value)}
            onSubmit={() => s.sendDraft()}
            placeholder={isBlocked() ? "Or type a custom reply…" : "Reply to this agent…  Prefix ! to run a shell command"}
            returnKeyType="send"
            submitBehavior="submit"
            focusStyle={{ borderColor: "#35507C" }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 38,
              paddingHorizontal: 11,
              paddingVertical: 8,
              borderRadius: 9,
              backgroundColor: "#0D1015",
              borderWidth: 1,
              borderColor: C.border,
              fontSize: 13,
              color: C.text,
              placeholderColor: C.faint,
              caretColor: C.accent,
              selectionColor: "rgba(91,157,255,0.3)",
            }}
          />
          <Btn label="Send" primary disabled={s.draft().trim().length === 0} onPress={s.sendDraft} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <KeyCap label="Enter" />
          <Text style={{ fontSize: 10.5, color: C.faint }}>send</Text>
          <KeyCap label="Esc" />
          <Text style={{ fontSize: 10.5, color: C.faint }}>undo (1.5s)</Text>
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10.5, color: C.faint }}>
            {s.view() === "chat" ? `Chat from ${s.chatSource() || "local session file"}` : "Terminal from herdr pane.read"}
          </Text>
        </View>
      </View>
    </View>
  );
}

function ChatPane(props: { store: OneStore }) {
  const s = props.store;
  const r = () => s.recap();
  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 18, gap: 12, paddingBottom: 24 }}>
      <If when={r() !== null}>
        <Card selectable style={{ backgroundColor: "#121823", borderColor: "#23324A", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pill label="VISUAL RECAP" color="#A9CBFF" bg="#1E2E4A" />
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.text, flex: 1 }}>
              {r()?.title ?? ""}
            </Text>
            <If when={s.aiBusy() === s.selected()}>
              <Pill label="AI RECAP…" color="#A9CBFF" bg={C.accentSoft} />
            </If>
            <If when={r()?.usedLlm}>
              <Pill label={`AI · ${r()?.provider}/${r()?.model}`} color="#A9CBFF" bg={C.accentSoft} />
            </If>
            <If when={r()?.fallback}>
              <Pill label="LOCAL FALLBACK" color="#FFD48A" bg={C.amberSoft} />
            </If>
            <If when={r()?.redacted}>
              <Pill label="REDACTED" color="#9BE7B7" bg={C.greenSoft} />
            </If>
          </View>
          <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft, userSelect: "text", cursor: "text" }}>{r()?.summary ?? ""}</Text>
          <If when={!!r()?.error}>
            <Text style={{ fontSize: 10.5, color: "#FFD48A" }}>AI provider fallback: {r()?.error}</Text>
          </If>
          <If when={(r()?.metrics?.length ?? 0) > 0}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={r()?.metrics ?? []} key="index">
                {(m) => (
                  <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: "#1B2A22", borderWidth: 1, borderColor: "#244434" }}>
                    <Text style={{ fontSize: 11, fontWeight: "700", color: "#8CE5B0", fontFamily: C.mono }}>{m()}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={(r()?.nextSteps?.length ?? 0) > 0}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <Label>NEXT STEPS</Label>
              <Each of={r()?.nextSteps ?? []} key="index">
                {(step) => <Btn label={`→ ${step()}`} tone="accent" small onPress={() => s.nextStep(step())} />}
              </Each>
            </View>
          </If>
        </Card>
      </If>

      <If when={s.messages().length === 0 && !s.loadingChat()}>
        <View style={{ alignItems: "center", padding: 28, gap: 8 }}>
          <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.soft }}>No local conversation yet</Text>
          <Text style={{ fontSize: 12, color: C.muted, textAlign: "center", lineHeight: 18, maxWidth: 440 }}>
            One reads Claude Code and Codex session files directly instead of scraping terminal ANSI. The first turn
            will appear here; the Terminal tab still shows the raw herdr pane.
          </Text>
        </View>
      </If>
      <If when={s.loadingChat()}>
        <Text style={{ fontSize: 12, color: C.muted }}>Reading local session file…</Text>
      </If>
      <Each of={s.messages()} key="index">
        {(m) => (
          <View>
            <MessageBubble message={m()} />
          </View>
        )}
      </Each>
    </Scroll>
  );
}
