// Pure composer helpers shared by the slash/@ menu and Enter/Tab handling.
import type { ChatCommand, ChatControlOption, ChatControls } from "./model";

export type ComposerMode =
  | { kind: "commands"; query: string }
  | { kind: "files"; query: string }
  | { kind: "args"; command: "model" | "effort"; query: string };

export function composerMode(value: string): ComposerMode | null {
  const slash = /^\/(\S*)(?:\s+(.*))?$/.exec(value);
  if (slash) {
    const command = slash[1].toLowerCase();
    if (slash[2] !== undefined) {
      if (command === "model" || command === "effort") {
        return { kind: "args", command, query: slash[2].trim().toLowerCase() };
      }
      return null;
    }
    return { kind: "commands", query: command };
  }
  if (!value.startsWith("/")) {
    const at = /(?:^|\s)@([^\s]*)$/.exec(value);
    if (at) return { kind: "files", query: at[1].toLowerCase() };
  }
  return null;
}

const MAX_SUGGESTIONS = 40;

export function commandMatches(commands: ChatCommand[], query: string): ChatCommand[] {
  const q = query.toLowerCase();
  const last = (name: string) => (name.toLowerCase().split(":").pop() ?? "");
  const starts = commands.filter((c) => c.name.toLowerCase().startsWith(q) || last(c.name).startsWith(q));
  const rest = q
    ? commands.filter(
        (c) =>
          !starts.includes(c) &&
          (c.name.toLowerCase().includes(q) ||
            (c.description ?? "").toLowerCase().includes(q) ||
            (c.args ?? "").toLowerCase().includes(q)),
      )
    : [];
  return [...starts, ...rest].slice(0, MAX_SUGGESTIONS);
}

function fuzzyMatch(query: string, text: string): boolean {
  if (!query) return true;
  let i = 0;
  for (const ch of text) {
    if (ch === query[i]) i += 1;
    if (i === query.length) return true;
  }
  return false;
}

export function fileMatches(files: string[], query: string): string[] {
  const q = query.toLowerCase();
  if (!q) return files.slice(0, MAX_SUGGESTIONS);
  const base = (f: string) => f.slice(f.lastIndexOf("/") + 1).toLowerCase();
  const low = files.map((f) => [f, f.toLowerCase(), base(f)] as const);
  const a = low.filter(([, , b]) => b.startsWith(q));
  const b = low.filter(([f, l]) => !a.some((x) => x[0] === f) && l.includes(q));
  const c =
    q.length > 1
      ? low.filter(([f, l]) => !a.some((x) => x[0] === f) && !b.some((x) => x[0] === f) && fuzzyMatch(q, l))
      : [];
  return [...a, ...b, ...c].slice(0, MAX_SUGGESTIONS).map(([f]) => f);
}

export function argMatches(controls: ChatControls | null, command: "model" | "effort", query: string): ChatControlOption[] {
  const list = controls?.[command]?.options ?? [];
  const q = query.toLowerCase();
  if (!q) return list;
  const starts = list.filter((o) => o.value.toLowerCase().startsWith(q) || o.label.toLowerCase().startsWith(q));
  const rest = list.filter((o) => !starts.includes(o) && (o.value.toLowerCase().includes(q) || o.label.toLowerCase().includes(q) || (o.description ?? "").toLowerCase().includes(q)));
  return [...starts, ...rest];
}

export function completeCommand(name: string): string {
  return `/${name} `;
}

export function completeMention(value: string, path: string): string {
  const replaced = value.replace(/(^|\s)@([^\s]*)$/, (_m, lead: string) => `${lead}@${path} `);
  return replaced === value ? `${value}@${path} ` : replaced;
}

export function completeArg(command: "model" | "effort", value: string): string {
  return `/${command} ${value} `;
}

export function clampComposerIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return ((index % length) + length) % length;
}


export function suggestionWindow(total: number, selected: number, size = 10): { start: number; end: number } {
  if (total <= size) return { start: 0, end: total };
  const start = Math.max(0, Math.min(total - size, selected - Math.floor(size / 2)));
  return { start, end: start + size };
}


export function slashCommandName(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) return "";
  const token = trimmed.slice(1).split(/\s+/, 1)[0] ?? "";
  return token.toLowerCase().split(":").pop() ?? token.toLowerCase();
}

/** Commands whose argument hint is required (`<path>`) should not send bare. */
export function slashCommandRequiresArg(args?: string | null): boolean {
  return (args ?? "").trim().startsWith("<");
}

const INTERACTIVE_SLASH_COMMANDS = new Set([
  "agents",
  "config",
  "hooks",
  "login",
  "logout",
  "mcp",
  "memory",
  "permissions",
  "plugin",
  "resume",
  "rewind",
  "statusline",
  "theme",
  "vim",
]);

/** Commands that open an in-terminal TUI menu and need arrow/Enter keys. */
export function isInteractiveSlashCommand(text: string): boolean {
  return INTERACTIVE_SLASH_COMMANDS.has(slashCommandName(text));
}
