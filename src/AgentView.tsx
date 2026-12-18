import { Text, View, Scroll } from "nsh";
import { Input } from "nsh/base";
import { Avatar, Btn, C, Dot, KeyCap, Label, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
import {
  extractQuestion,
  threadTitle,
  defaultOptions,
  projectName,
  shortPath,
  STATUS_COLORS,
  STATUS_LABELS,
  type Agent,
} from "./model";
import { ChatPane, ComposerChips, ComposerMenu, TerminalText } from "./ChatView";
import { TimelinePanel } from "./TimelineView";
import type { OneStore } from "./store";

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
  const compact = () => s.platform().platform === "ios" || s.platform().platform === "android";

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View style={{ paddingHorizontal: 18, paddingTop: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: C.border, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
          <Btn label="Inbox" icon={AppIcons.ArrowLeft} tone="ghost" small onPress={s.backToInbox} />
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
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: C.subtleBg, borderRadius: 8, padding: 2, borderWidth: 1, borderColor: C.border }}>
            <View
              role="button"
              accessibilityLabel="Terminal view"
              onPress={() => s.setView("terminal")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "terminal" ? "#45454A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "terminal" ? "#ECECEF" : C.muted }}>CLI</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="Chat view"
              onPress={() => s.setView("chat")}
              style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: s.view() === "chat" ? "#45454A" : "transparent" }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: "600", color: s.view() === "chat" ? "#ECECEF" : C.muted }}>Chat</Text>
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
          <Btn
            label={s.stoppingAgent() === a()?.name ? "Stopping…" : "Stop"}
            small
            tone="amber"
            disabled={s.stoppingAgent() === a()?.name}
            onPress={() => a() && s.stopAgent(a()!)}
          />
          <Btn label="Kill" small tone="danger" onPress={() => a() && s.requestKillAgent(a()!)} />
          <Btn label={s.timelineOpen() ? "Hide timeline" : "Timeline"} small tone={s.timelineOpen() ? "accent" : "ghost"} onPress={s.toggleTimeline} />
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
            {s.view() === "chat" ? "Chat reads the local session file + tools" : "CLI reads herdr/hc pane output"}
          </Text>
        </View>
      </View>

      <View style={{ flex: 1, minHeight: 0, flexDirection: compact() ? "column" : "row" }}>
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
      <If when={s.view() === "terminal"} else={<ChatPane store={s} />}>
        <Scroll style={{ flex: 1, backgroundColor: C.terminalBg }} contentStyle={{ padding: 0 }}>
          <TerminalText text={s.terminalAnsi() || s.terminal() || "No CLI output yet. herdr pane.read returns the recent-unwrapped tail."} />
        </Scroll>
      </If>

      <If when={isBlocked()}>
        <View style={{ paddingHorizontal: 16, paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.amberSoft, gap: 7 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
            <Label style={{ color: C.amber }}>BLOCKED — QUICK REPLY</Label>
          </View>
          <View selectable><Text style={{ fontSize: 11.5, color: "#FFE1AD", lineHeight: 17 }}>{extractQuestion(s.terminal())}</Text></View>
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

      <View
        onFileDrop={(e) => {
          if (e.files.length > 0) s.addDraftFiles(e.files);
          if (e.uris.length > 0) s.addDraftUris(e.uris);
        }}
        style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10, backgroundColor: C.bg, gap: 7 }}
      >
        <If when={pendingForAgent() !== null}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: "#5A4A2A" }}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
            <Text style={{ fontSize: 11.5, color: "#FFD48A", fontWeight: "600", flex: 1 }}>
              Sending {pendingForAgent()?.label} to {pendingForAgent()?.agent} in 1.5s
            </Text>
            <Btn label="Esc · Take it back" tone="amber" small onPress={s.cancelPending} />
          </View>
        </If>

        <If when={s.draftAttachments().length > 0 || s.attachmentBusy()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Each of={s.draftAttachments()} key={(a) => a.id}>
              {(att) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 8,
                    paddingRight: 4,
                    paddingVertical: 4,
                    borderRadius: 9,
                    backgroundColor: C.card,
                    borderWidth: 1,
                    borderColor: C.border,
                    maxWidth: 240,
                  }}
                >
                  <Lucide icon={att().type.startsWith("image/") ? AppIcons.Image : AppIcons.Paperclip} size={12} color={C.accent} />
                  <Text style={{ fontSize: 11, color: C.soft, numberOfLines: 1, flexShrink: 1 }}>{att().name}</Text>
                  <Text style={{ fontSize: 9.5, color: C.faint }}>{att().size >= 1024 * 1024 ? `${(att().size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(att().size / 1024))} KB`}</Text>
                  <View
                    role="button"
                    accessibilityLabel={`Remove attachment ${att().name}`}
                    onPress={() => s.removeDraftAttachment(att().id)}
                    hoverStyle={{ backgroundColor: C.hoverBg }}
                    style={{ width: 20, height: 20, borderRadius: 6, alignItems: "center", justifyContent: "center" }}
                  >
                    <Lucide icon={AppIcons.X} size={11} color={C.muted} />
                  </View>
                </View>
              )}
            </Each>
            <If when={s.attachmentBusy()}>
              <Text style={{ fontSize: 10.5, color: C.faint }}>Reading attachment…</Text>
            </If>
          </View>
        </If>

        <ComposerMenu
          store={s}
          agent={a()}
          onPick={(text) => {
            s.setComposerInput(text);
            const cur = a();
            if (cur) s.ensureChatExtras(cur);
          }}
        />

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
            backgroundColor: C.card,
            backdropFilter: C.blur,
            glassEffect: C.glassCard,
            glassTintColor: C.glassTint,
            borderWidth: 1,
            borderColor: C.border,
          }}
        >
          <View
            role="button"
            accessibilityLabel="Open Router"
            tooltip="New chat / Router · Point at it"
            onPress={s.openRouter}
            hoverStyle={{ backgroundColor: C.hoverBg }}
            activeStyle={{ opacity: 0.7 }}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Lucide icon={AppIcons.Plus} size={17} color={C.soft} />
          </View>
          <View
            role="button"
            accessibilityLabel="Attach files"
            tooltip="Attach files (max 8 MB each)"
            onPress={() => s.pickAttachments()}
            hoverStyle={{ backgroundColor: C.hoverBg }}
            activeStyle={{ opacity: 0.7 }}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Lucide icon={AppIcons.Paperclip} size={15} color={s.draftAttachments().length > 0 ? C.accent : C.soft} />
          </View>
          <Input
            testID="composer-input"
            value={s.draft()}
            onPaste={(e) => {
              if (e.files.length > 0) {
                s.addDraftFiles(e.files.map((f) => ({ file: f, name: f.name || "pasted-file", type: f.type || "application/octet-stream", size: f.size })));
              }
              if (e.uris.length > 0) s.addDraftUris(e.uris);
              if (e.tooLarge.length > 0) s.showToast(`${e.tooLarge[0].name} is too large to attach`);
            }}
            onChange={(e) => {
              s.setComposerInput(e.value);
              const cur = a();
              if (cur && (e.value.startsWith("/") || /(?:^|\s)@/.test(e.value))) s.ensureChatExtras(cur);
            }}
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
            accessibilityLabel="Talk to Ons"
            tooltip="Voice · Point at it · Router (⌘D)"
            onPress={s.openRouter}
            hoverStyle={{ backgroundColor: C.hoverBg }}
            activeStyle={{ opacity: 0.7 }}
            style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Lucide icon={AppIcons.Mic} size={15} color={C.soft} />
          </View>
          <View
            role="button"
            accessibilityLabel="Send"
            disabled={s.draft().trim().length === 0 && s.draftAttachments().length === 0}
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
              backgroundColor: s.draft().trim().length > 0 || s.draftAttachments().length > 0 ? "#EDEDF0" : "#3A3A3E",
            }}
          >
            <Lucide icon={AppIcons.ArrowUp} size={17} color={s.draft().trim().length > 0 || s.draftAttachments().length > 0 ? "#1B1B1D" : C.muted} />
          </View>
        </View>

        <If when={s.view() === "chat"}>
          <ComposerChips store={s} agent={a()} />
        </If>
        <If when={s.view() === "terminal"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 4, flexWrap: "wrap" }}>
            <Text style={{ fontSize: 10, fontWeight: "700", color: C.muted, letterSpacing: 0.3 }}>TUI KEYS</Text>
            <Each of={[
              { key: "up", label: "↑", name: "Up" },
              { key: "down", label: "↓", name: "Down" },
              { key: "left", label: "←", name: "Left" },
              { key: "right", label: "→", name: "Right" },
              { key: "tab", label: "Tab", name: "Tab" },
              { key: "enter", label: "Enter", name: "Enter" },
              { key: "esc", label: "Esc", name: "Escape" },
            ]} key={(k) => k.key}>
              {(k) => (
                <Btn
                  label={k().label}
                  small
                  tone="ghost"
                  accessibilityLabel={`Send terminal key ${k().name}`}
                  onPress={() => s.sendTerminalKey(k().key)}
                />
              )}
            </Each>
            <View style={{ width: 1, height: 16, backgroundColor: C.border }} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
              <Lucide icon={AppIcons.Folder} size={11} color={C.faint} />
              <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{projectName(a()?.cwd ?? "")}</Text>
            </View>
            <Text style={{ fontSize: 10, color: C.faint }}>|</Text>
            <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{a()?.kind}</Text>
            <Text style={{ fontSize: 10, color: C.faint }}>|</Text>
            <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
              {(a()?.paneId ?? "").startsWith("hc:") ? `Herdr app · ${(a()?.paneId ?? "").slice(3)}` : `herdr · ${a()?.paneId || "—"}`}
            </Text>
            <View style={{ flex: 1 }} />
            <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>CLI reads herdr/hc</Text>
          </View>
        </If>
      </View>
      </View>
      <If when={s.timelineOpen()}>
        <TimelinePanel store={s} compact={compact()} />
      </If>
      </View>
    </View>
  );
}

