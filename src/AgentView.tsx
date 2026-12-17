import { Text, View, Scroll } from "nsh";
import { Input } from "nsh/base";
import { Avatar, Btn, C, Card, Dot, KeyCap, Label, Pill, RecapIcon, SuggestionRow } from "./components";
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
  const time = () => (m().ts ?? "").replace("T", " ").slice(11, 16);
  return (
    <View style={{ gap: 4 }}>
      <View
        selectable
        style={{
          alignSelf: "stretch",
          paddingHorizontal: 16,
          paddingVertical: 14,
          borderRadius: 16,
          backgroundColor: user() ? "#35353A" : "#2B2B2E",
          borderWidth: 1,
          borderColor: user() ? "#48484D" : "#3A3A3D",
        }}
      >
        <Text
          style={{
            fontSize: 13.5,
            lineHeight: 21.5,
            color: "#EDEDF0",
            fontFamily: C.mono,
            userSelect: "text",
            cursor: "text",
          }}
        >
          {m().text}
        </Text>
      </View>
      <If when={!!m().ts}>
        <Text style={{ fontSize: 10.5, color: C.faint }}>{time()}</Text>
      </If>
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
              <Pill label={a()?.name ?? ""} color={C.soft} bg="#38383D" />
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
            bg="#2F2F33"
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: "#232326", borderRadius: 8, padding: 2, borderWidth: 1, borderColor: C.border }}>
            <View
              role="button"
              accessibilityLabel="Chat view"
              onPress={() => s.setView("chat")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "chat" ? "#45454A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "chat" ? "#ECECEF" : C.muted }}>Chat</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="Terminal view"
              onPress={() => s.setView("terminal")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "terminal" ? "#45454A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "terminal" ? "#ECECEF" : C.muted }}>Terminal</Text>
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
        <Scroll style={{ flex: 1, backgroundColor: "#19191B" }} contentStyle={{ padding: 0 }}>
          <View selectable style={{ padding: 16 }}>
            <Text
              style={{
                fontSize: 11.5,
                lineHeight: 17.5,
                color: "#E4E4E8",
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
        <View style={{ paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: "#29251E", gap: 7 }}>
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
                    backgroundColor: i() === 0 ? C.amberSoft : "#2E2E31",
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

      <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, backgroundColor: C.bg, gap: 7 }}>
        <If when={pendingForAgent() !== null}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: "#5A4A2A" }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
            <Text style={{ fontSize: 11.5, color: "#FFD48A", fontWeight: "600", flex: 1 }}>
              Sending {pendingForAgent()?.label} to {pendingForAgent()?.agent} in 1.5s
            </Text>
            <Btn label="Esc · Take it back" tone="amber" small onPress={s.cancelPending} />
          </View>
        </If>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            minHeight: 46,
            paddingLeft: 8,
            paddingRight: 8,
            paddingVertical: 6,
            borderRadius: 18,
            backgroundColor: "#2A2A2D",
            borderWidth: 1,
            borderColor: C.border,
          }}
        >
          <View
            role="button"
            accessibilityLabel="Open Router"
            tooltip="New chat / Router · Point at it"
            onPress={s.openRouter}
            hoverStyle={{ backgroundColor: "#3A3A3F" }}
            activeStyle={{ opacity: 0.7 }}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Text style={{ fontSize: 16, color: C.soft, lineHeight: 20 }}>＋</Text>
          </View>
          <Input
            value={s.draft()}
            onChange={(e) => s.draft.set(e.value)}
            onSubmit={() => s.sendDraft()}
            placeholder={isBlocked() ? "Type a custom reply…" : `Message ${a() ? threadTitle(a()!, s.recap()) : "agent"}…`}
            returnKeyType="send"
            submitBehavior="submit"
            style={{
              flex: 1,
              minWidth: 0,
              height: 34,
              paddingHorizontal: 4,
              backgroundColor: "transparent",
              borderWidth: 0,
              fontSize: 13.5,
              color: C.text,
              placeholderColor: C.faint,
              caretColor: C.accent,
              selectionColor: "rgba(110,168,255,0.3)",
            }}
          />
          <View
            role="button"
            accessibilityLabel="Talk to One"
            tooltip="Voice · Point at it · Router (⌘D)"
            onPress={s.openRouter}
            hoverStyle={{ backgroundColor: "#3A3A3F" }}
            activeStyle={{ opacity: 0.7 }}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Text style={{ fontSize: 12, color: C.soft }}>🎙</Text>
          </View>
          <View
            role="button"
            accessibilityLabel="Send"
            disabled={s.draft().trim().length === 0}
            onPress={s.sendDraft}
            hoverStyle={{ opacity: 0.88 }}
            activeStyle={{ opacity: 0.7 }}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              backgroundColor: s.draft().trim().length > 0 ? "#EDEDF0" : "#3A3A3E",
            }}
          >
            <Text style={{ fontSize: 15, fontWeight: "800", color: s.draft().trim().length > 0 ? "#1B1B1D" : C.muted, lineHeight: 18 }}>↑</Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 4, flexWrap: "wrap" }}>
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>▸ {projectName(a()?.cwd ?? "")}</Text>
          <Text style={{ fontSize: 10, color: C.faint }}>|</Text>
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{a()?.kind}</Text>
          <Text style={{ fontSize: 10, color: C.faint }}>|</Text>
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
            {(a()?.paneId ?? "").startsWith("hc:") ? `Herdr app · ${(a()?.paneId ?? "").slice(3)}` : `herdr · ${a()?.paneId || "—"}`}
          </Text>
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
            {s.view() === "chat" ? "Chat reads local session" : "Terminal reads herdr/hc"}
          </Text>
        </View>
      </View>
    </View>
  );
}

function ChatPane(props: { store: OneStore }) {
  const s = props.store;
  const r = () => s.recap();
  const a = () => s.agents().find((x) => x.name === s.selected()) ?? s.allAgents().find((x) => x.name === s.selected()) ?? null;
  const lastUserPrompt = () => {
    const list = s.messages();
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].role === "user" && list[i].text.trim()) {
        const text = list[i].text.trim().replace(/\s+/g, " ");
        return text.length > 42 ? text.slice(0, 40) + "…" : text;
      }
    }
    return r()?.title ?? "Recap";
  };
  const items = () => {
    if (!r()) return [];
    if (r()!.items && r()!.items!.length > 0) return r()!.items!;
    return [{ kind: "done", text: r()!.summary }];
  };
  const pct = () => (r()?.completionProbability != null ? `${Math.round((r()!.completionProbability ?? 0) * 100)}%` : "");
  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ padding: 20, gap: 14, paddingBottom: 28 }}>
      <Each of={s.messages()} key="index">
        {(m) => (
          <View>
            <MessageBubble message={m()} />
          </View>
        )}
      </Each>

      <If when={s.messages().length === 0 && !s.loadingChat() && r() === null}>
        <View style={{ alignItems: "center", padding: 28, gap: 8 }}>
          <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.soft }}>No local conversation yet</Text>
          <Text style={{ fontSize: 12, color: C.muted, textAlign: "center", lineHeight: 18, maxWidth: 440 }}>
            One reads Claude Code and Codex session files directly instead of scraping terminal ANSI. The first turn
            will appear here; the Terminal tab still shows the raw herdr/hc pane.
          </Text>
        </View>
      </If>
      <If when={s.loadingChat()}>
        <Text style={{ fontSize: 12, color: C.muted }}>Reading local session file…</Text>
      </If>

      <If when={r() !== null}>
        <Card selectable style={{ backgroundColor: "#2A2A2D", borderColor: "#3D3D42", borderRadius: 16, padding: 14, gap: 11 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: "#3A3A3E", maxWidth: "72%" }}>
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: "#D6D6DA", numberOfLines: 1 }}>{lastUserPrompt()}</Text>
            </View>
            <View style={{ flex: 1 }} />
            <If when={s.aiBusy() === s.selected()}>
              <Pill label="AI RECAP…" color="#ECECEF" bg={C.accentSoft} />
            </If>
            <If when={r()?.usedLlm}>
              <Pill label={`AI · ${r()?.provider}/${r()?.model}`} color="#ECECEF" bg={C.accentSoft} />
            </If>
            <If when={r()?.fallback}>
              <Pill label="LOCAL FALLBACK" color="#FFD48A" bg={C.amberSoft} />
            </If>
            <If when={!!pct()}>
              <Text style={{ fontSize: 11, color: C.muted, fontFamily: C.mono }}>{pct()}</Text>
            </If>
          </View>

          <View style={{ gap: 7 }}>
            <Each of={items()} key="index">
              {(item) => (
                <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
                  <RecapIcon kind={item().kind} />
                  <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: "#E4E4E8", userSelect: "text", cursor: "text" }}>
                    {item().text}
                  </Text>
                </View>
              )}
            </Each>
          </View>

          <If when={!!r()?.error}>
            <Text style={{ fontSize: 10.5, color: "#FFD48A" }}>AI provider fallback: {r()?.error}</Text>
          </If>
          <If when={(r()?.metrics?.length ?? 0) > 0}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Each of={r()?.metrics ?? []} key="index">
                {(m) => (
                  <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: "#27362D", borderWidth: 1, borderColor: "#355143" }}>
                    <Text style={{ fontSize: 11, fontWeight: "700", color: "#8CE5B0", fontFamily: C.mono }}>{m()}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View style={{ gap: 7 }}>
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.soft }}>Next steps</Text>
            <Each of={r()?.nextSteps ?? []} key="index">
              {(step, i) => (
                <View>
                  <SuggestionRow badge={String(i() + 1)} label={step()} onPress={() => s.nextStep(step())} />
                </View>
              )}
            </Each>
            <SuggestionRow
              badge="F"
              label="Focus terminal"
              onPress={() => {
                const cur = a();
                if (cur) s.focusAgent(cur);
              }}
            />
            <SuggestionRow badge="Esc" label="Back to Inbox" onPress={s.backToInbox} />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <If when={r()?.redacted}>
              <Pill label="REDACTED" color="#9BE7B7" bg={C.greenSoft} />
            </If>
            <Text style={{ fontSize: 10.5, color: C.faint }}>
              Recap from {s.chatSource() || "local session file"} · secrets redacted locally
            </Text>
          </View>
        </Card>
      </If>
    </Scroll>
  );
}
