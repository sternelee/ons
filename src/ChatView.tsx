import { Clipboard, Image, Scroll, Text, View, effect, keymap, signal } from "nsh";
import { parseAnsi } from "./ansi";
import { Avatar, Btn, C, Card, Pill, RecapIcon, SuggestionRow } from "./components";
import { AppIcons, Lucide } from "./icons";
import {
  argMatches,
  clampComposerIndex,
  commandMatches,
  completeArg,
  completeCommand,
  completeMention,
  composerMode,
  fileMatches,
  suggestionWindow,
} from "./composer";
import {
  formatTokenCount,
  readScreen,
  threadTitle,
  type Agent,
  type ChatBlock,
  type ChatControlOption,
  type ChatFileCard,
  type ChatMessage,
  type ChatToolBlock,
  type MediaImage,
} from "./model";
import type { OneStore } from "./store";

interface InlinePart {
  text: string;
  bold?: boolean;
  code?: boolean;
}

function parseInline(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let i = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      parts.push({ text: buf });
      buf = "";
    }
  };
  while (i < text.length) {
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        parts.push({ text: text.slice(i + 2, end), bold: true });
        i = end + 2;
        continue;
      }
    }
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        parts.push({ text: text.slice(i + 1, end), code: true });
        i = end + 1;
        continue;
      }
    }
    buf += text[i];
    i += 1;
  }
  flush();
  return parts.length > 0 ? parts : [{ text: "" }];
}

function InlineLine(props: { text: string; style?: Record<string, unknown> }) {
  const parts = () => parseInline(props.text);
  return (
    <Text style={{ fontSize: 13.5, lineHeight: 21, color: "#E8E8EC", userSelect: "text", cursor: "text", ...(props.style ?? {}) }}>
      {parts().map((p) => {
        if (p.bold) return <Text style={{ fontWeight: "700", color: "#F4F4F6" }}>{p.text}</Text>;
        if (p.code) return <Text style={{ fontFamily: C.mono, fontSize: 12.5, color: "#DCDCE2" }}>{p.text}</Text>;
        return p.text;
      })}
    </Text>
  );
}

interface MdBlock {
  kind: "paragraph" | "heading" | "list" | "ordered" | "quote" | "code";
  text: string;
  level?: number;
  lang?: string;
  marker?: string;
}

function parseMarkdown(text: string): MdBlock[] {
  const lines = (text ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ kind: "code", text: body.join("\n"), lang });
      continue;
    }
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const h = /^(#{1,4})\s+(.+)$/.exec(line.trim());
    if (h) {
      blocks.push({ kind: "heading", level: h[1].length, text: h[2] });
      i += 1;
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      const body: string[] = [quote[1]];
      i += 1;
      while (i < lines.length && /^\s*>\s?(.*)$/.test(lines[i])) {
        body.push((/^\s*>\s?(.*)$/.exec(lines[i]) ?? ["", ""])[1]);
        i += 1;
      }
      blocks.push({ kind: "quote", text: body.join(" ") });
      continue;
    }
    const bullet = /^\s*[-*+•]\s+(.+)$/.exec(line);
    if (bullet) {
      blocks.push({ kind: "list", marker: "•", text: bullet[1] });
      i += 1;
      continue;
    }
    const ordered = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (ordered) {
      blocks.push({ kind: "ordered", marker: `${ordered[1]}.`, text: ordered[2] });
      i += 1;
      continue;
    }
    const para: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^\s*[-*+•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i])
    ) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push({ kind: "paragraph", text: para.join("\n") });
  }
  return blocks;
}

function CodeBlock(props: { text: string; lang?: string; error?: boolean; maxLines?: number }) {
  const full = () => splitLines(props.text, props.maxLines ?? 400);
  return (
    <View selectable style={{ backgroundColor: "#1D1D20", borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, gap: 4 }}>
      <If when={!!props.lang}>
        <Text style={{ fontSize: 9.5, color: C.faint, fontFamily: C.mono }}>{props.lang}</Text>
      </If>
      <Text
        style={{
          fontSize: 11.5,
          lineHeight: 17,
          color: props.error ? "#FFB3B3" : "#C9C9D0",
          fontFamily: C.mono,
          userSelect: "text",
          cursor: "text",
        }}
      >
        {full()}
      </Text>
    </View>
  );
}

export function TerminalText(props: { text: string }) {
  const spans = () => parseAnsi(props.text);
  return (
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
        <Each of={spans()} key="index">
          {(span) => {
            const st = () => span();
            const fg = () => (st().inverse ? (st().background ?? "#19191B") : (st().color ?? "#E4E4E8"));
            const bg = () => (st().inverse ? (st().color ?? "#E4E4E8") : st().background);
            return (
              <Text
                style={{
                  color: fg(),
                  fontWeight: st().bold ? "700" : undefined,
                  fontStyle: st().italic ? "italic" : undefined,
                  textDecorationLine: st().underline ? "underline" : st().strike ? "line-through" : undefined,
                  opacity: st().dim ? 0.62 : 1,
                  backgroundColor: bg(),
                }}
              >
                {st().text}
              </Text>
            );
          }}
        </Each>
      </Text>
    </View>
  );
}

function splitLines(text: string, maxLines: number): string {
  const rows = (text ?? "").split("\n");
  if (rows.length <= maxLines) return rows.join("\n");
  return rows.slice(0, maxLines).join("\n") + `\n… (${rows.length - maxLines} more lines)`;
}

export function MarkdownLite(props: { text: string; selectable?: boolean }) {
  const blocks = () => parseMarkdown(props.text);
  return (
    <View selectable style={{ gap: 7 }}>
      <Each of={blocks()} key="index">
        {(block) => {
          const b = () => block();
          return (
            <View>
              <If when={b().kind === "code"} else={<MarkdownNonCode block={b()} />}>
                <CodeBlock text={b().text} lang={b().lang} />
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function MarkdownNonCode(props: { block: MdBlock }) {
  const b = () => props.block;
  const fs = () => (b().kind === "heading" ? (b().level === 1 ? 17 : b().level === 2 ? 15.5 : 14.5) : 13.5);
  const weight = () => (b().kind === "heading" ? "700" : "400");
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 7 }}>
      <If when={!!b().marker}>
        <Text style={{ fontSize: 13.5, lineHeight: 21, color: C.faint }}>{b().marker}</Text>
      </If>
      <View style={{ flex: 1, minWidth: 0 }}>
        <If when={b().kind === "quote"} else={<InlineLine text={b().text} style={{ fontSize: fs(), lineHeight: 21, fontWeight: weight(), color: b().kind === "heading" ? "#F4F4F6" : "#E8E8EC" }} />}>
          <View style={{ borderLeftWidth: 2, borderLeftColor: C.border, paddingLeft: 9 }}>
            <InlineLine text={b().text} style={{ color: C.muted, fontSize: 12.5 }} />
          </View>
        </If>
      </View>
    </View>
  );
}

function MediaCard(props: { store: OneStore; image: MediaImage; caption?: string }) {
  const s = props.store;
  const failed = signal(false);
  const img = () => props.image;
  const src = () => s.mediaSrc(img().src, img().path);
  const unavailable = () => failed() || s.mediaFailed(img().src, img().path);
  const dims = () => {
    const w = img().w ?? 0;
    const h = img().h ?? 0;
    if (w > 0 && h > 0) {
      const k = Math.min(1, 420 / w, 300 / h);
      return { width: Math.max(120, Math.round(w * k)), height: Math.max(80, Math.round(h * k)) };
    }
    return { width: 340, height: 190 };
  };
  const caption = () => {
    if (props.caption) return props.caption;
    const name = img().name || (img().path ? img().path!.split("/").filter(Boolean).slice(-1)[0] : "");
    const size = img().w && img().h ? ` · ${img().w}×${img().h}` : "";
    return `${name || "image"}${size}`;
  };
  return (
    <View style={{ gap: 4, alignItems: "flex-start" }}>
      <View
        style={{
          width: dims().width,
          height: dims().height,
          borderRadius: 10,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: C.border,
          backgroundColor: "#1B1B1E",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <If when={!!src() && !unavailable()} else={
          <Text style={{ fontSize: 11, color: C.faint }}>
            {unavailable() ? "Image unavailable" : src() ? "" : "Loading image…"}
          </Text>
        }>
          <Image
            src={src()}
            style={{ width: dims().width, height: dims().height }}
            onError={() => failed.set(true)}
          />
        </If>
      </View>
      <If when={!!caption()}>
        <View selectable>
          <Text style={{ fontSize: 10.5, color: C.faint, maxWidth: dims().width }}>{caption()}</Text>
        </View>
      </If>
    </View>
  );
}

function MediaGrid(props: { store: OneStore; images: MediaImage[]; maxWidth?: string }) {
  if (props.images.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Each of={props.images} key="index">
        {(img) => <MediaCard store={props.store} image={img()} />}
      </Each>
    </View>
  );
}

function FileCard(props: { store: OneStore; file: ChatFileCard; defaultOpen?: boolean }) {
  const open = signal(props.defaultOpen === true);
  const f = () => props.file;
  const what = () => {
    const file = f();
    if (file.diff != null) return "Edited";
    if (file.text != null) return `${file.lines ?? 0} line${file.lines === 1 ? "" : "s"}`;
    if (file.kind === "image") return "Picture";
    return "";
  };
  const hasBody = () => f().diff != null || f().text != null || !!f().image;
  const diffLines = () => {
    const rows = (f().diff ?? "").split("\n");
    const shown = open() ? rows.slice(0, 260) : rows.slice(0, 10);
    const extra = rows.length > shown.length ? `\n… ${rows.length - shown.length} more lines` : "";
    return shown.join("\n") + extra;
  };
  const codeText = () => {
    const text = f().text ?? "";
    const rows = text.split("\n");
    if (open()) return splitLines(text, 400);
    const cut = rows.length > 12;
    return rows.slice(0, 12).join("\n") + (cut ? `\n… ${rows.length - 12} more lines` : "");
  };
  return (
    <View style={{ borderWidth: 1, borderColor: C.border, borderRadius: 10, backgroundColor: "#242427", overflow: "hidden" }}>
      <View
        role="button"
        accessibilityLabel={`File ${f().name}`}
        onPress={() => hasBody() && open.set(!open())}
        hoverStyle={{ backgroundColor: "#2D2D31" }}
        style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 8 }}
      >
        <View style={{ width: 26, height: 26, borderRadius: 7, backgroundColor: "#343439", alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 10, color: C.soft }}>{f().kind === "image" ? "IMG" : f().kind === "markdown" ? "MD" : "FILE"}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text, numberOfLines: 1 }}>{f().name}</Text>
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>
            {[what(), f().lang || f().kind || "", f().path].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <If when={hasBody()}>
          <Lucide icon={open() ? AppIcons.ChevronDown : AppIcons.ChevronRight} size={14} color={C.muted} />
        </If>
      </View>
      <If when={hasBody()}>
        <View style={{ borderTopWidth: 1, borderTopColor: C.border }}>
          <If when={!!f().image} else={
          <If when={f().diff != null} else={<If when={f().kind === "markdown" && f().text != null && (open() || (f().lines ?? 0) <= 24)} else={<CodeBlock text={codeText()} lang={f().lang} />}><View selectable style={{ padding: 12 }}><MarkdownLite text={f().text ?? ""} /></View></If>}>
            <View selectable style={{ backgroundColor: "#1B1B1E", paddingVertical: 6 }}>
              <Each of={diffLines().split("\n")} key="index">
                {(line) => {
                  const s = () => line();
                  const add = () => s().startsWith("+ ");
                  const del = () => s().startsWith("- ");
                  return (
                    <View style={{ paddingHorizontal: 10, backgroundColor: add() ? "#1E2E25" : del() ? "#332022" : "transparent" }}>
                      <Text
                        style={{
                          fontSize: 11.5,
                          lineHeight: 17,
                          color: add() ? "#9BE7B7" : del() ? "#F2A7A7" : C.faint,
                          fontFamily: C.mono,
                          userSelect: "text",
                          cursor: "text",
                        }}
                      >
                        {s() || " "}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
          }>
            <View style={{ padding: 10 }}>
              <MediaCard store={props.store} image={f().image!} caption={f().name} />
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

function LinkCard(props: { link: { url?: string | null; title?: string | null; about?: string | null } }) {
  const l = () => props.link;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: "#242427" }}>
      <View style={{ width: 26, height: 26, borderRadius: 7, backgroundColor: "#343439", alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 10, color: C.muted }}>WEB</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 12.5, fontWeight: "700", color: C.text, numberOfLines: 1 }}>{l().title || l().url || "Link"}</Text>
        <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{l().url || ""}</Text>
      </View>
    </View>
  );
}

function ThinkingBlock(props: { text: string }) {
  const open = signal(false);
  const t = () => props.text;
  return (
    <View style={{ gap: 4 }}>
      <View
        role="button"
        accessibilityLabel="Thought"
        onPress={() => open.set(!open())}
        style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Lucide icon={open() ? AppIcons.ChevronDown : AppIcons.ChevronRight} size={14} color={C.faint} />
        <Text style={{ fontSize: 12, color: C.faint }}>Thought</Text>
      </View>
      <If when={open()}>
        <View selectable style={{ paddingLeft: 17 }}>
          <Text style={{ fontSize: 12, lineHeight: 18, color: C.muted, userSelect: "text", cursor: "text" }}>{t()}</Text>
        </View>
      </If>
    </View>
  );
}

function ToolBody(props: { block: ChatToolBlock; store: OneStore }) {
  const b = () => props.block;
  const detailMulti = () => (b().detail ?? "").includes("\n") || (b().detail ?? "").length > 60;
  return (
    <View style={{ paddingLeft: 18, gap: 6 }}>
      <If when={detailMulti()}>
        <CodeBlock text={b().detail ?? ""} lang="text" />
      </If>
      <If when={!!b().body && b().file?.diff == null}>
        <CodeBlock text={b().body ?? ""} />
      </If>
      <If when={!!b().plan}>
        <View selectable style={{ borderWidth: 1, borderColor: "#55555E", borderRadius: 10, backgroundColor: "#242427", padding: 12, gap: 7 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: C.soft }}>Plan</Text>
          <MarkdownLite text={b().plan ?? ""} />
        </View>
      </If>
      <If when={!!b().result && b().name !== "Agent" && b().name !== "Task"}>
        <CodeBlock text={b().result ?? ""} error={b().error === true} />
      </If>
      <If when={!!b().result && (b().name === "Agent" || b().name === "Task") && b().error !== true}>
        <View selectable style={{ padding: 10, borderRadius: 8, backgroundColor: "#242427" }}>
          <MarkdownLite text={b().result ?? ""} />
        </View>
      </If>
      <If when={(b().images?.length ?? 0) > 0}>
        <MediaGrid store={props.store} images={b().images ?? []} />
      </If>
      <If when={!b().result && b().pending === true}>
        <Text style={{ fontSize: 11, color: C.faint }}>Running…</Text>
      </If>
    </View>
  );
}

function ToolBlock(props: { block: ChatToolBlock; store: OneStore }) {
  const open = signal(false);
  const b = () => props.block;
  const dot = () => (b().pending ? C.amber : b().error ? C.red : C.faint);
  return (
    <View style={{ gap: 4 }}>
      <View
        role="button"
        accessibilityLabel={`Tool ${b().title}`}
        onPress={() => open.set(!open())}
        hoverStyle={{ opacity: 0.85 }}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
      >
        <Lucide icon={open() ? AppIcons.ChevronDown : AppIcons.ChevronRight} size={14} color={C.faint} />
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot() }} />
        <Text style={{ fontSize: 12, color: C.muted, numberOfLines: 1, flexShrink: 1 }}>{b().title}</Text>
        <If when={!!b().detail && b().detail !== b().title}>
          <Text style={{ fontSize: 10.5, color: C.faint, fontFamily: C.mono, numberOfLines: 1, flex: 1, minWidth: 0 }}>
            {(b().detail ?? "").split("\n")[0]}
          </Text>
        </If>
      </View>
      <If when={open()}>
        <ToolBody block={b()} store={props.store} />
      </If>
    </View>
  );
}

function ToolRun(props: { blocks: ChatToolBlock[]; messageKey: string; store: OneStore }) {
  const anyPending = () => props.blocks.some((b) => b.pending === true);
  const open = signal(false);
  const list = () => props.blocks;
  const errs = () => list().filter((b) => b.error === true).length;
  const latest = () => list()[list().length - 1];
  const made = () => list().filter((b) => b.file || b.link?.url);
  return (
    <View style={{ gap: 7 }}>
      <If when={list().length === 1} else={
        <View style={{ gap: 3 }}>
          <View
            role="button"
            accessibilityLabel={`${list().length} steps`}
            onPress={() => open.set(!open())}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 2 }}
          >
            <Lucide icon={open() ? AppIcons.ChevronDown : AppIcons.ChevronRight} size={14} color={C.faint} />
            <Text style={{ fontSize: 12, color: C.muted }}>{list().length} steps</Text>
            <Text style={{ fontSize: 11.5, color: C.faint, flex: 1, minWidth: 0, numberOfLines: 1 }}>
              · {latest().title}{errs() > 0 ? ` · ${errs()} failed` : ""}
            </Text>
          </View>
          <If when={open()}>
            <View style={{ marginLeft: 5, paddingLeft: 10, borderLeftWidth: 1, borderLeftColor: C.border, gap: 4 }}>
              <Each of={list()} key="index">
                {(b) => <View><ToolBlock block={b()} store={props.store} /></View>}
              </Each>
            </View>
          </If>
        </View>
      }>
        <ToolBlock block={list()[0]} store={props.store} />
      </If>
      <Each of={made()} key="index">
        {(b) => (
          <View>
            <If when={!!b().file} else={<If when={!!b().link?.url}><LinkCard link={b().link!} /></If>}>
              <FileCard store={props.store} file={b().file!} />
            </If>
          </View>
        )}
      </Each>
      <If when={anyPending() && list().length > 1 && !open()}>
        <Text style={{ fontSize: 10.5, color: C.faint }}>Running…</Text>
      </If>
    </View>
  );
}

interface BlockGroup {
  kind: "text" | "note" | "thinking" | "tools";
  text?: string;
  blocks?: ChatToolBlock[];
}

function groupBlocks(blocks: ChatBlock[]): BlockGroup[] {
  const groups: BlockGroup[] = [];
  let run: ChatToolBlock[] = [];
  const flush = () => {
    if (run.length > 0) {
      groups.push({ kind: "tools", blocks: run });
      run = [];
    }
  };
  for (const b of blocks) {
    if (b.kind === "tool") {
      run.push(b);
      continue;
    }
    flush();
    if (b.kind === "text") groups.push({ kind: "text", text: b.text });
    else if (b.kind === "note") groups.push({ kind: "note", text: b.text });
    else groups.push({ kind: "thinking", text: b.text });
  }
  flush();
  return groups;
}

function blocksFor(m: ChatMessage): ChatBlock[] {
  if (m.blocks && m.blocks.length > 0) return m.blocks;
  if (m.text) return [{ kind: "text", text: m.text }];
  return [];
}

function formatClock(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function UserMessage(props: { message: ChatMessage; store: OneStore; copied: () => void }) {
  const m = () => props.message;
  const s = () => props.store;
  const pics = () => [...(m().images ?? []), ...(m().files ?? []).filter((f) => f.image).map((f) => f.image!)];
  const docs = () => (m().files ?? []).filter((f) => !f.image);
  return (
    <View style={{ alignItems: "flex-end", gap: 4 }}>
      <If when={pics().length > 0}>
        <View style={{ alignItems: "flex-end" }}>
          <MediaGrid store={s()} images={pics()} />
        </View>
      </If>
      <If when={docs().length > 0}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 6, maxWidth: "86%" }}>
          <Each of={docs()} key="index">
            {(f) => (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, height: 32, borderRadius: 9, borderWidth: 1, borderColor: C.border, backgroundColor: "#28282C" }}>
                <Text style={{ fontSize: 11.5, color: C.soft, numberOfLines: 1 }}>{f().name}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={!!(m().text ?? "").trim()}>
        <View
          selectable
          style={{
            maxWidth: "86%",
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: 16,
            backgroundColor: "#38383D",
            borderWidth: 1,
            borderColor: "#4A4A50",
          }}
        >
          <MarkdownLite text={m().text} />
        </View>
      </If>
      <If when={!!m().ts || !!m().at}>
        <Text style={{ fontSize: 10, color: C.faint, paddingRight: 4 }}>{formatClock(m().at ?? m().ts)}</Text>
      </If>
    </View>
  );
}

function AssistantMessage(props: { message: ChatMessage; store: OneStore; isLast: boolean }) {
  const m = () => props.message;
  const s = () => props.store;
  const groups = () => groupBlocks(blocksFor(m()));
  const said = () => blocksFor(m()).filter((b) => b.kind === "text").map((b) => (b as { text: string }).text).join("\n\n");
  return (
    <View selectable style={{ gap: 9 }}>
      <Each of={groups()} key="index">
        {(g) => {
          const grp = () => g();
          return (
            <View>
              <If when={grp().kind === "tools"} else={
                <If when={grp().kind === "text"} else={
                  <If when={grp().kind === "thinking"} else={<Text style={{ fontSize: 11.5, color: C.faint }}>{grp().text ?? ""}</Text>}>
                    <ThinkingBlock text={grp().text ?? ""} />
                  </If>
                }>
                  <MarkdownLite text={grp().text ?? ""} />
                </If>
              }>
                <ToolRun blocks={grp().blocks ?? []} messageKey="m" store={s()} />
              </If>
            </View>
          );
        }}
      </Each>
      <If when={!!said()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            role="button"
            accessibilityLabel="Copy reply"
            onPress={() => {
              Clipboard.writeText(said());
              s().showToast("Copied reply");
            }}
            hoverStyle={{ backgroundColor: "#343439" }}
            style={{ paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6 }}
          >
            <Text style={{ fontSize: 10.5, color: C.faint }}>Copy</Text>
          </View>
          <Text style={{ fontSize: 10, color: C.faint }}>{formatClock(m().done ?? m().at ?? m().ts)}</Text>
        </View>
      </If>
    </View>
  );
}

export function WorkingRow(props: { store: OneStore }) {
  const s = props.store;
  const screen = () => readScreen(s.terminal());
  const parsed = () => {
    const live = (screen().live ?? "").replace(/\s*\((?:[^()]*\besc to interrupt\b[^()]*)\)\s*$/, "");
    const m = /^(.*?)\s*\((.*)\)\s*$/.exec(live);
    const what = (m ? m[1] : live) || "Thinking…";
    const facts = m ? m[2].split(/\s*[·•]\s*/).filter((x) => !/esc to interrupt/.test(x)).join(" · ") : "";
    return { what, facts, tip: screen().tip };
  };
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 9 }}>
        <Lucide icon={AppIcons.LoaderCircle} size={15} color="#D97757" />
        <Text style={{ fontSize: 13, fontWeight: "600", color: "#E8B49E", flexShrink: 1 }}>{parsed().what}</Text>
        <If when={!!parsed().facts}>
          <Text style={{ fontSize: 11.5, color: C.faint, flex: 1, minWidth: 0, numberOfLines: 1 }}>{parsed().facts}</Text>
        </If>
      </View>
      <If when={!!parsed().tip}>
        <Text style={{ fontSize: 11.5, color: C.faint, paddingLeft: 27 }}>Tip: {parsed().tip}</Text>
      </If>
    </View>
  );
}

export function ChatPane(props: { store: OneStore }) {
  const s = props.store;
  const r = () => s.recap();
  const a = (): Agent | null => s.agents().find((x) => x.name === s.selected()) ?? s.allAgents().find((x) => x.name === s.selected()) ?? null;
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
  const working = () => a()?.status === "working" || !!readScreen(s.terminal()).live;
  return (
    <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 22, paddingTop: 18, gap: 16, paddingBottom: 28 }}>
      <View style={{ width: "100%", maxWidth: 760, alignSelf: "center", gap: 16 }}>
        <If when={s.chatTotal() > 0 && !s.loadingChat()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Text style={{ fontSize: 10.5, color: C.faint, flex: 1, numberOfLines: 1 }}>
              {s.chatFull()
                ? `Full session · ${s.chatTotal()} message${s.chatTotal() === 1 ? "" : "s"}`
                : `${s.messages().length} of ${s.chatTotal()} messages · ${Math.max(0, s.chatTotal() - s.messages().length)} earlier hidden`}
              {s.chatCache() ? ` · cache ${s.chatCache()}` : ""}
            </Text>
            <If when={!s.chatFull()}>
              <Btn label={`Show full session · ${s.chatTotal()}`} small onPress={s.loadFullSession} />
            </If>
            <If when={s.chatFull() && s.chatTotal() > 120}>
              <Btn label="Collapse to latest" tone="ghost" small onPress={s.collapseSession} />
            </If>
          </View>
        </If>
        <Each of={s.messages()} key="index">
          {(m) => (
            <View>
              <If when={m().role === "user"} else={<AssistantMessage message={m()} store={s} isLast={false} />}>
                <UserMessage message={m()} store={s} copied={() => s.showToast("Copied reply")} />
              </If>
            </View>
          )}
        </Each>

        <If when={working()}>
          <WorkingRow store={s} />
        </If>

        <If when={s.messages().length === 0 && !s.loadingChat() && r() === null}>
          <View style={{ alignItems: "center", padding: 28, gap: 8 }}>
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: C.soft }}>No local conversation yet</Text>
            <Text style={{ fontSize: 12, color: C.muted, textAlign: "center", lineHeight: 18, maxWidth: 440 }}>
              Ons reads Claude Code, Codex and Pi session files directly instead of scraping terminal text. The first turn
              will appear here in real time; the CLI tab still shows the herdr/hc terminal with colors.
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

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" }}>
              <If when={r()?.redacted}>
                <Pill label="REDACTED" color="#9BE7B7" bg={C.greenSoft} />
              </If>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1, flexShrink: 1 }}>
                  Recap from {(() => {
                    const src = s.chatSource() || "local session file";
                    if (src.includes("/")) return src.split("/").filter(Boolean).pop() || src;
                    return src;
                  })()} · secrets redacted locally
                </Text>
              </View>
            </View>
          </Card>
        </If>
      </View>
    </Scroll>
  );
}

function CommandPanel(props: {
  items: ReturnType<typeof commandMatches>;
  selected: number;
  loading: boolean;
  query: string;
  onPick: (name: string) => void;
}) {
  const win = () => suggestionWindow(props.items.length, props.selected);
  const shown = () => props.items.slice(win().start, win().end);
  return (
    <View>
      <If when={win().start > 0}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingTop: 5 }}>↑ {win().start} more</Text>
      </If>
      <If when={props.items.length > 0} else={
        <View style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: C.muted }}>
            {props.loading ? "Loading slash commands…" : props.query ? `No slash commands match “/${props.query}”` : "No slash commands available for this agent"}
          </Text>
        </View>
      }>
        <Scroll style={{ maxHeight: 282 }} contentStyle={{ padding: 4, gap: 1 }}>
          <Each of={shown()} key="index">
            {(c, i) => (
              <View
                role="button"
                accessibilityLabel={`Command ${c().name}`}
                onPress={() => props.onPick(c().name)}
                hoverStyle={{ backgroundColor: "#35353A" }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: win().start + i() === props.selected ? "#3A3A40" : "transparent",
                }}
              >
                <View style={{ width: 196, flexDirection: "row", alignItems: "baseline", gap: 5, overflow: "hidden", flexShrink: 0 }}>
                  <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text, fontFamily: C.mono, numberOfLines: 1 }}>/{c().name}</Text>
                  <If when={!!c().args}>
                    <Text style={{ fontSize: 10.5, color: C.faint, fontFamily: C.mono, numberOfLines: 1, flexShrink: 1 }}>{c().args}</Text>
                  </If>
                </View>
                <Text style={{ fontSize: 11.5, color: win().start + i() === props.selected ? C.soft : C.muted, flex: 1, minWidth: 0, numberOfLines: 1 }}>
                  {c().description}
                </Text>
                <Text style={{ fontSize: 10, color: C.faint, flexShrink: 0 }}>{c().source}</Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <If when={win().end < props.items.length}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingBottom: 6 }}>↓ {props.items.length - win().end} more</Text>
      </If>
    </View>
  );
}

function FilePanel(props: {
  items: string[];
  selected: number;
  loading: boolean;
  query: string;
  onPick: (path: string) => void;
}) {
  const base = (f: string) => f.slice(f.lastIndexOf("/") + 1);
  const dir = (f: string) => {
    const i = f.lastIndexOf("/");
    return i > 0 ? f.slice(0, i) : "";
  };
  const win = () => suggestionWindow(props.items.length, props.selected);
  const shown = () => props.items.slice(win().start, win().end);
  return (
    <View>
      <If when={win().start > 0}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingTop: 5 }}>↑ {win().start} more</Text>
      </If>
      <If when={props.items.length > 0} else={
        <View style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: C.muted }}>
            {props.loading ? "Loading project files…" : props.query ? `No files match “@${props.query}”` : "No project files available here"}
          </Text>
        </View>
      }>
        <Scroll style={{ maxHeight: 282 }} contentStyle={{ padding: 4, gap: 1 }}>
          <Each of={shown()} key="index">
            {(f, i) => (
              <View
                role="button"
                accessibilityLabel={`Mention ${f()}`}
                onPress={() => props.onPick(f())}
                hoverStyle={{ backgroundColor: "#35353A" }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 9,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  backgroundColor: win().start + i() === props.selected ? "#3A3A40" : "transparent",
                }}
              >
                <Text style={{ fontSize: 11.5, color: C.faint, fontFamily: C.mono, width: 12 }}>@</Text>
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text, fontFamily: C.mono, numberOfLines: 1, flexShrink: 0, maxWidth: 240 }}>{base(f())}</Text>
                <Text style={{ fontSize: 11, color: C.faint, fontFamily: C.mono, flex: 1, minWidth: 0, numberOfLines: 1 }}>{dir(f())}</Text>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <If when={win().end < props.items.length}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingBottom: 6 }}>↓ {props.items.length - win().end} more</Text>
      </If>
    </View>
  );
}

function ArgPanel(props: {
  command: "model" | "effort";
  items: ChatControlOption[];
  selected: number;
  query: string;
  current: string;
  onPick: (value: string) => void;
}) {
  const win = () => suggestionWindow(props.items.length, props.selected);
  const shown = () => props.items.slice(win().start, win().end);
  return (
    <View>
      <If when={win().start > 0}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingTop: 5 }}>↑ {win().start} more</Text>
      </If>
      <If when={props.items.length > 0} else={
        <View style={{ paddingHorizontal: 12, paddingVertical: 12 }}>
          <Text style={{ fontSize: 12, color: C.muted }}>No {props.command} options match “{props.query}”</Text>
        </View>
      }>
        <Scroll style={{ maxHeight: 282 }} contentStyle={{ padding: 4, gap: 1 }}>
          <Each of={shown()} key="index">
            {(o, i) => (
              <View
                role="button"
                accessibilityLabel={`Arg ${o().value}`}
                onPress={() => props.onPick(o().value)}
                hoverStyle={{ backgroundColor: "#35353A" }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 7,
                  backgroundColor: win().start + i() === props.selected ? "#3A3A40" : "transparent",
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={{ flexDirection: "row", alignItems: "baseline", gap: 7 }}>
                    <Text style={{ fontSize: 12.5, fontWeight: "600", color: C.text, numberOfLines: 1 }}>{o().label}</Text>
                    <Text style={{ fontSize: 10.5, color: C.faint, fontFamily: C.mono }}>{o().value}</Text>
                  </View>
                  <If when={!!o().description}>
                    <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{o().description}</Text>
                  </If>
                </View>
                <If when={o().value.toLowerCase() === props.current.toLowerCase() || o().label.toLowerCase() === props.current.toLowerCase()}>
                  <Lucide icon={AppIcons.Check} size={14} color={C.soft} />
                </If>
              </View>
            )}
          </Each>
        </Scroll>
      </If>
      <If when={win().end < props.items.length}>
        <Text style={{ fontSize: 10, color: C.faint, paddingHorizontal: 12, paddingBottom: 6 }}>↓ {props.items.length - win().end} more</Text>
      </If>
    </View>
  );
}

export function ComposerMenu(props: { store: OneStore; agent: Agent | null; onPick: (text: string) => void }) {
  const s = props.store;
  const draft = () => s.draft();
  const mode = () => (s.composerDismissed() ? null : composerMode(draft()));
  const commands = () => {
    const m = mode();
    return m?.kind === "commands" ? commandMatches(s.chatCommands(), m.query) : [];
  };
  const files = () => {
    const m = mode();
    return m?.kind === "files" ? fileMatches(s.chatFiles(), m.query) : [];
  };
  const args = () => {
    const m = mode();
    return m?.kind === "args" ? argMatches(s.chatControls(), m.command, m.query) : [];
  };
  const count = () => {
    const m = mode();
    if (!m) return 0;
    return m.kind === "commands" ? commands().length : m.kind === "files" ? files().length : args().length;
  };
  const selected = () => clampComposerIndex(s.composerIndex(), count());
  const loading = () => (mode()?.kind === "files" ? s.chatFilesLoading() : s.chatCommandsLoading());
  const currentArg = () => {
    const screen = readScreen(s.terminal());
    const meta = s.chatMeta();
    const m = mode();
    if (m?.kind !== "args") return "";
    return m.command === "model" ? (screen.model || meta?.model || "") : (screen.effort || meta?.effort || "");
  };

  effect(() => {
    const m = mode();
    if (!m) return;
    const n = count();
    const move = (delta: number) => {
      if (n > 0) s.setComposerIndex(clampComposerIndex(s.composerIndex() + delta, n));
    };
    const offs = [
      keymap.bind("down", () => move(1), { when: "always" }),
      keymap.bind("up", () => move(-1), { when: "always" }),
      keymap.bind("tab", () => {
        if (s.acceptComposer()) return;
        if (m.kind === "commands") {
          const list = commands();
          if (list.length > 0) props.onPick(completeCommand(list[selected()].name));
        } else if (m.kind === "args") {
          const list = args();
          if (list.length > 0) {
            props.onPick(completeArg(m.command, list[selected()].value));
            s.dismissComposer();
          }
        }
      }, { when: "always" }),
      keymap.bind("escape", () => {
        s.dismissComposer();
      }, { when: "always" }),
    ];
    return () => offs.forEach((off) => off());
  });

  const pickCommand = (name: string) => {
    props.onPick(completeCommand(name));
  };
  const pickFile = (path: string) => {
    props.onPick(completeMention(draft(), path));
  };
  const pickArg = (value: string) => {
    const m = mode();
    if (m?.kind !== "args") return;
    props.onPick(completeArg(m.command, value));
    s.dismissComposer();
  };

  const title = () => {
    const m = mode();
    if (!m) return "";
    if (m.kind === "commands") return m.query ? `Slash commands · matches for “/${m.query}”` : `Slash commands · ${s.chatCommands().length}`;
    if (m.kind === "files") return m.query ? `Files · matches for “@${m.query}”` : `Files · ${s.chatFiles().length}`;
    return `${m.command === "model" ? "Model" : "Effort"} argument · /${m.command}${m.query ? ` ${m.query}` : ""}`;
  };

  return (
    <If when={mode() !== null}>
      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: C.border,
          backgroundColor: "#28282C",
          overflow: "hidden",
          maxWidth: 520,
          width: "100%",
          alignSelf: "flex-start",
          marginBottom: 2,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: "#35353A" }}>
          <Text style={{ fontSize: 10.5, fontWeight: "600", color: C.muted, flex: 1, numberOfLines: 1 }}>{title()}</Text>
          <Text style={{ fontSize: 10, color: C.faint }}>↑↓ move · Tab/Enter insert · Esc close</Text>
        </View>
        <If when={mode()?.kind === "commands"} else={
          <If when={mode()?.kind === "files"} else={
            <ArgPanel command={(mode() as { command: "model" | "effort" }).command} items={args()} selected={selected()} query={(mode() as { query: string }).query} current={currentArg()} onPick={pickArg} />
          }>
            <FilePanel items={files()} selected={selected()} loading={loading()} query={(mode() as { query: string }).query} onPick={pickFile} />
          </If>
        }>
          <CommandPanel items={commands()} selected={selected()} loading={loading()} query={(mode() as { query: string }).query} onPick={pickCommand} />
        </If>
      </View>
    </If>
  );
}

export function ComposerChips(props: { store: OneStore; agent: Agent | null }) {
  const s = props.store;
  const menu = signal<"model" | "effort" | "mode" | null>(null);
  const optionIndex = signal(0);
  const toggleMenu = (field: "model" | "effort" | "mode") => {
    if (menu() === field) {
      menu.set(null);
    } else {
      optionIndex.set(0);
      menu.set(field);
    }
  };
  const screen = () => readScreen(s.terminal());
  const meta = () => s.chatMeta();
  const controls = () => s.chatControls();
  const model = () => screen().model || meta()?.model || "";
  const effort = () => screen().effort || meta()?.effort || "";
  const effortLabel = () => {
    if (!effort()) return "";
    const found = (controls()?.effort?.options ?? []).find((o) => o.value === effort());
    return `${found?.label ?? effort()}${screen().ultracode ? " · Ultracode" : ""}`;
  };
  const mode = () => screen().mode || meta()?.mode || "";
  const opts = (field: "model" | "effort" | "mode"): ChatControlOption[] => controls()?.[field]?.options ?? [];
  const chip = (label: string, active: boolean, onPress?: () => void, testID?: string, accessibility?: string) => (
    <View
      testID={testID}
      role={onPress ? "button" : undefined}
      accessibilityLabel={accessibility ?? label}
      onPress={onPress}
      hoverStyle={onPress ? { backgroundColor: "#35353A" } : undefined}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 7, height: 24, borderRadius: 6, backgroundColor: active ? "#35353A" : "transparent" }}
    >
      <Text style={{ fontSize: 11.5, color: active ? C.text : C.muted, numberOfLines: 1 }}>{label}</Text>
    </View>
  );
  const pick = (field: "model" | "effort" | "mode", value: string, label: string) => {
    menu.set(null);
    if (field === "mode") {
      s.cycleChatMode(label);
      return;
    }
    const control = controls()?.[field];
    const send = control?.send ?? `/${field} {}`;
    s.sendChatControl(send.replace("{}", value));
  };
  const optionsMenu = () => {
    const field = menu();
    if (!field) return null;
    const list = opts(field);
    if (list.length === 0) return null;
    const current = field === "model" ? model().toLowerCase() : field === "effort" ? effort().toLowerCase() : mode().toLowerCase();
    const isCurrent = (o: ChatControlOption) => {
      if (field === "model") return o.label.toLowerCase() === current || (o.value === "default" && meta()?.model_id != null && current === "");
      return o.label.toLowerCase() === current || o.value.toLowerCase() === current;
    };
    return (
      <View style={{ marginBottom: 6, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: "#28282C", padding: 4, gap: 1, maxWidth: 340 }}>
        <Text style={{ fontSize: 10.5, color: C.faint, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 2 }}>
          {field === "model" ? "Model · also new sessions' default" : field === "effort" ? "Effort" : "Mode · new sessions start in the one you pick"}
        </Text>
        <Each of={list} key="index">
          {(o, i) => (
            <View
              role="button"
              accessibilityLabel={`${field} ${o().label}`}
              onPress={() => pick(field, o().value, o().label)}
              hoverStyle={{ backgroundColor: "#35353A" }}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, backgroundColor: i() === clampComposerIndex(optionIndex(), list.length) ? "#3A3A40" : "transparent" }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 12.5, color: C.text, numberOfLines: 1 }}>{o().label}</Text>
                <If when={!!o().description}>
                  <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{o().description}</Text>
                </If>
              </View>
              <If when={isCurrent(o())}>
                <Lucide icon={AppIcons.Check} size={14} color={C.soft} />
              </If>
            </View>
          )}
        </Each>
      </View>
    );
  };
  effect(() => {
    const field = menu();
    if (!field) return;
    const list = opts(field);
    if (list.length === 0) return;
    const move = (delta: number) => optionIndex.set(clampComposerIndex(optionIndex() + delta, list.length));
    const offs = [
      keymap.bind("down", () => move(1), { when: "always" }),
      keymap.bind("up", () => move(-1), { when: "always" }),
      keymap.bind("enter", () => {
        const o = list[clampComposerIndex(optionIndex(), list.length)];
        pick(field, o.value, o.label);
      }, { when: "always" }),
      keymap.bind("escape", () => menu.set(null), { when: "always" }),
    ];
    return () => offs.forEach((off) => off());
  });
  const cacheLeft = () => {
    const at = meta()?.cache_at;
    if (!at) return "";
    const t = new Date(at).getTime();
    if (Number.isNaN(t)) return "";
    const ttl = (meta()?.cache_ttl_secs ?? 300) * 1000;
    const left = t + ttl - Date.now();
    if (left <= 0) return "cache expired";
    const mins = Math.max(1, Math.floor(left / 60000));
    return `cache ${mins}m`;
  };
  return (
    <View style={{ gap: 0 }}>
      <If when={menu() !== null}>
        {optionsMenu()}
      </If>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 4, flexWrap: "wrap" }}>
        <If when={!!mode()}>
          {chip(mode(), menu() === "mode", controls()?.mode?.options ? () => toggleMenu("mode") : undefined, "chat-mode-chip", `Mode ${mode()}`)}
        </If>
        <View style={{ flex: 1 }} />
        <If when={!!model()}>
          {chip(model(), menu() === "model", controls()?.model?.options ? () => toggleMenu("model") : undefined, "chat-model-chip", `Model ${model()}`)}
        </If>
        <If when={!!effortLabel()}>
          {chip(effortLabel(), menu() === "effort", controls()?.effort?.options ? () => toggleMenu("effort") : undefined, "chat-effort-chip", `Effort ${effortLabel()}`)}
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 4, flexWrap: "wrap" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
                  <Lucide icon={AppIcons.Folder} size={11} color={C.faint} />
                  <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{meta()?.cwd ? meta()!.cwd!.split("/").filter(Boolean).slice(-1)[0] : (props.agent?.cwd ?? "").split("/").filter(Boolean).slice(-1)[0] || "workspace"}</Text>
                </View>
        <If when={!!meta()?.branch && meta()?.branch !== "HEAD"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
                  <Lucide icon={AppIcons.GitBranch} size={11} color={C.faint} />
                  <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>{meta()?.branch}</Text>
                </View>
        </If>
        <View style={{ flex: 1 }} />
        <If when={s.chatContext() > 0}>
          <Text style={{ fontSize: 10.5, color: C.faint, numberOfLines: 1 }}>context {formatTokenCount(s.chatContext())}</Text>
        </If>
        <If when={!!cacheLeft()}>
          <Text style={{ fontSize: 10.5, color: cacheLeft() === "cache expired" ? "#F2A7A7" : C.faint, numberOfLines: 1 }}>{cacheLeft()}</Text>
        </If>
      </View>
    </View>
  );
}
