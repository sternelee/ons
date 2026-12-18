import { Scroll, Text, View, signal } from "nsh";
import { C, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
import { MarkdownLite } from "./ChatView";
import {
  formatTokenCount,
  parseLiveStats,
  shortPath,
  type Agent,
  type TimelinePrompt,
} from "./model";
import type { OneStore } from "./store";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function hhmm(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getHours()}:${pad(d.getMinutes())}`;
}

function whenLabel(iso?: string | null): string {
  if (!iso) return "queued";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  const hm = hhmm(iso);
  if (diff === 0) return hm;
  if (diff === 1) return `yesterday ${hm}`;
  if (diff > 1 && diff < 7) return `${["sun", "mon", "tue", "wed", "thu", "fri", "sat"][d.getDay()]} ${hm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function tookSecs(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m${secs % 60 ? ` ${secs % 60}s` : ""}`;
  return `${Math.floor(secs / 3600)}h${Math.floor(secs / 60) % 60 ? ` ${Math.floor(secs / 60) % 60}m` : ""}`;
}

function took(a?: string | null, b?: string | null): string {
  if (!a || !b) return "";
  const ms = new Date(b).getTime() - new Date(a).getTime();
  if (Number.isNaN(ms) || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ""}`;
  return `${Math.floor(s / 3600)}h${Math.floor(s / 60) % 60 ? ` ${Math.floor(s / 60) % 60}m` : ""}`;
}

function plain(s?: string): string {
  return (s ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\*\*|__|`|^#+\s*|^>\s*/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function summary(reply?: string): string {
  const text = plain(reply);
  if (!text) return "";
  const parts = text.split(/(?<=[.!?])\s/);
  const first = parts[0]?.length < 25 && parts[1] ? `${parts[0]} ${parts[1]}` : (parts[0] ?? "");
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}

export function TimelinePanel(props: { store: OneStore; compact?: boolean }) {
  const s = props.store;
  const open = signal<number | null>(null);
  const rows = () => [...s.timeline()].reverse();
  const agent = (): Agent | null => s.agents().find((a) => a.name === s.selected()) ?? s.allAgents().find((a) => a.name === s.selected()) ?? null;
  const working = () => agent()?.status === "working";
  const live = () => {
    const p = parseLiveStats(s.terminal()) ?? parseLiveStats(s.tail());
    return p;
  };
  const totalTokens = () => {
    const list = s.timeline();
    let sum = 0;
    list.forEach((p, i) => {
      const newestLive = i === list.length - 1 && working() ? live() : null;
      sum += newestLive ? newestLive.tokens : (p.tokens ?? 0);
    });
    return sum;
  };
  const facts = (p: TimelinePrompt, i: number) => {
    const liveHere = i === 0 && working() ? live() : null;
    const workingNow = i === 0 && working();
    const parts: string[] = [];
    if (workingNow) parts.push("working");
    else if (p.done) parts.push(`done ${hhmm(p.done)}`);
    else parts.push("queued");
    if (workingNow && liveHere) parts.push(tookSecs(liveHere.secs));
    else if (p.at && p.done) parts.push(took(p.at, p.done));
    if (workingNow && liveHere) parts.push(`↓ ${formatTokenCount(liveHere.tokens)} tokens`);
    else if (p.tokens) parts.push(`↓ ${formatTokenCount(p.tokens)} tokens`);
    if ((p.edits?.length ?? 0) > 0) parts.push(`${p.edits!.length} file${p.edits!.length === 1 ? "" : "s"}`);
    if (p.cmds) parts.push(`${p.cmds} command${p.cmds === 1 ? "" : "s"}`);
    return parts.filter(Boolean).join(" · ");
  };

  const card = (p: TimelinePrompt, i: number, count: number) => {
    const isOpen = () => open() === i;
    const isLive = () => i === 0 && working();
    const num = () => count - i;
    const also = () => p.also ?? [];
    const edits = () => p.edits ?? [];
    return (
      <View style={{ flexDirection: "row", alignItems: "stretch", gap: 7 }}>
        <View style={{ width: 16, alignItems: "center" }}>
          <View style={{ width: 2, height: 12, backgroundColor: i === 0 ? "transparent" : C.border }} />
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 5,
              borderWidth: 2,
              borderColor: isLive() ? C.amber : isOpen() ? "#B8B8C0" : C.border,
              backgroundColor: isLive() ? C.amber : "#1D1D20",
            }}
          />
          <View style={{ width: 2, flex: 1, backgroundColor: i === count - 1 ? "transparent" : C.border }} />
        </View>
        <View
          role="button"
          accessibilityLabel={`Prompt #${num()}`}
          onPress={() => open.set(isOpen() ? null : i)}
          hoverStyle={{ backgroundColor: C.hoverBg }}
          style={{
            flex: 1,
            minWidth: 0,
            marginVertical: 4,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: isOpen() ? "#36363B" : i === 0 ? "#2B2B2F" : "#252528",
            borderWidth: 1,
            borderColor: isOpen() ? "#55555E" : i === 0 ? "#424248" : "#323236",
            gap: 4,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ fontSize: 10.5, color: C.faint, fontFamily: C.mono }}>#{num()}</Text>
            <Text style={{ fontSize: 10.5, color: C.faint }}>{whenLabel(p.at)}</Text>
            <View style={{ flex: 1 }} />
            <If when={isLive()}>
              <Text style={{ fontSize: 10, color: C.amber }}>working</Text>
            </If>
          </View>

          <If when={isOpen()} else={
            <Text style={{ fontSize: 12.5, lineHeight: 17.5, color: C.text, numberOfLines: 1 }}>{plain(p.text)}</Text>
          }>
            <Text style={{ fontSize: 12.5, lineHeight: 17.5, color: C.text }}>{p.text}</Text>
          </If>

          <If when={also().length > 0 && !isOpen()}>
            <Text style={{ fontSize: 11, color: C.faint, numberOfLines: 1 }}>
              + {also().length} more message{also().length > 1 ? "s" : ""}: {also().map((m) => plain(m.text)).join(" · ")}
            </Text>
          </If>
          <If when={also().length > 0 && isOpen()}>
            <View style={{ gap: 4, paddingLeft: 8, borderLeftWidth: 2, borderLeftColor: C.border }}>
              <Each of={also()} key="index">
                {(m) => (
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
                    <Text style={{ fontSize: 10.5, color: C.faint, width: 34 }}>{hhmm(m().at)}</Text>
                    <Text style={{ fontSize: 12, lineHeight: 17, color: C.soft, flex: 1 }}>{m().text}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <Text style={{ fontSize: 11, color: C.faint, numberOfLines: 2 }}>{facts(p, i)}</Text>

          <If when={!isOpen() && !!p.reply}>
            <Text style={{ fontSize: 11.5, lineHeight: 16, color: C.muted, numberOfLines: 2 }}>{summary(p.reply)}</Text>
          </If>

          <If when={isOpen()}>
            <View style={{ marginTop: 4, paddingTop: 7, borderTopWidth: 1, borderTopColor: C.border, gap: 7 }}>
              <If when={!!p.reply} else={
                <Text style={{ fontSize: 12, color: C.faint }}>{isLive() ? "Working…" : "(no reply text)"}</Text>
              }>
                <MarkdownLite text={p.reply ?? ""} />
              </If>
              <If when={edits().length > 0}>
                <View style={{ gap: 2 }}>
                  <Text style={{ fontSize: 10.5, color: C.faint, fontWeight: "600" }}>Changed</Text>
                  <Each of={edits()} key="index">
                    {(e) => (
                      <View selectable>
                        <Text style={{ fontSize: 11, color: C.soft, fontFamily: C.mono, numberOfLines: 1 }}>{shortPath(e())}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </View>
      </View>
    );
  };

  const widthStyle = () => (props.compact ? { width: "100%" as const, maxHeight: 340, borderTopWidth: 1, borderTopColor: C.border } : { width: 332, borderLeftWidth: 1, borderLeftColor: C.border });
  return (
    <View style={{ flexShrink: 0, minHeight: 0, backgroundColor: C.codeBg, backdropFilter: C.blur, glassEffect: C.glassCard, glassTintColor: C.glassTint, ...widthStyle() }}>
      <View style={{ height: 42, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: C.border }}>
        <Text style={{ fontSize: 13, fontWeight: "700", color: C.text }}>Timeline</Text>
        <If when={rows().length > 0}>
          <Pill label={`${rows().length} prompt${rows().length === 1 ? "" : "s"}`} />
        </If>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 11.5, color: C.faint, textAlign: "right", numberOfLines: 1 }}>
            {[totalTokens() > 0 ? `↓ ${formatTokenCount(totalTokens())}` : "", s.timelineContext() > 0 ? `context ${formatTokenCount(s.timelineContext())}` : ""].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Close timeline"
          onPress={s.closeTimeline}
          hoverStyle={{ backgroundColor: C.hoverBg }}
          style={{ width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center" }}
        >
          <Lucide icon={AppIcons.X} size={14} color={C.muted} />
        </View>
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 8, paddingTop: 6, paddingBottom: 10 }}>
        <If when={s.timelineLoading() && rows().length === 0}>
          <Text style={{ fontSize: 12, color: C.faint, padding: 10 }}>Reading session timeline…</Text>
        </If>
        <If when={!!s.timelineError()}>
          <Text style={{ fontSize: 12, color: "#FFD48A", padding: 10 }}>{s.timelineError()}</Text>
        </If>
        <If when={!s.timelineLoading() && !s.timelineError() && rows().length === 0}>
          <Text style={{ fontSize: 12, color: C.faint, padding: 10 }}>No prompts yet. Send a message to start the timeline.</Text>
        </If>
        <Each of={rows()} key="index">
          {(p, i) => card(p(), i(), rows().length)}
        </Each>
      </Scroll>
    </View>
  );
}
