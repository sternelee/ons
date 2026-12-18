// Shared model types and pure helpers for One's inbox, recap and status UI.
import type { DisplayStyle } from "./theme";

export type AgentStatus = "working" | "blocked" | "done" | "idle" | "unknown";

export interface RawAgent {
  name?: string | null;
  agent?: string | null;
  agent_status?: string | null;
  pane_id?: string;
  workspace_id?: string;
  tab_id?: string;
  cwd?: string | null;
  foreground_cwd?: string | null;
  terminal_title_stripped?: string | null;
  focused?: boolean;
  revision?: number;
  state_change_seq?: number;
  completion_seq?: number;
  interactive_ready?: boolean;
  agent_session?: {
    agent?: string;
    kind?: string;
    source?: string;
    value?: string;
  } | null;
}

export interface Agent {
  name: string;
  kind: string;
  status: AgentStatus;
  paneId: string;
  workspaceId: string;
  tabId: string;
  cwd: string;
  title: string;
  focused: boolean;
  revision: number;
  sessionKind: string;
  sessionId: string;
}

export interface SnapshotEnvelope {
  ok: boolean;
  connected: boolean;
  version?: string | null;
  protocol?: number | null;
  events?: number;
  updatedAt?: number;
  snapshot?: {
    agents?: RawAgent[];
    panes?: unknown[];
    workspaces?: unknown[];
    tabs?: unknown[];
    version?: string;
    protocol?: number;
    focused_pane_id?: string;
  };
  error?: string | null;
}

export interface Bot {
  id: string;
  name: string;
  avatar: string;
  kind: string;
  cwd: string;
  pinned: boolean;
  createdAt: number;
}

export interface PersistedState {
  version: number;
  bots: Bot[];
  archived: string[];
  recaps: Record<string, Recap>;
  history: HistoryEntry[];
  settings: {
    routerModel: string;
    recapModel: string;
    soundEnabled: boolean;
    relayUrl?: string;
    relayToken?: string;
    relayHostId?: string;
    publishEnabled?: boolean;
    publishHostId?: string;
    publishName?: string;
    edgeX?: number;
    edgeY?: number;
    displayStyle?: DisplayStyle;
    notificationsEnabled?: boolean;
  };
}

export interface HistoryEntry {
  id: string;
  agent: string;
  kind: "keys" | "prompt" | "bot" | "archive";
  value: string;
  at: number;
}

export interface Recap {
  title: string;
  project?: string;
  summary: string;
  metrics: string[];
  nextSteps: string[];
  redacted: boolean;
  truncated: boolean;
  chars: number;
  provider?: string;
  model?: string;
  usedLlm?: boolean;
  fallback?: boolean;
  error?: string | null;
  aiAttempted?: boolean;
  completionProbability?: number | null;
  items?: Array<{ kind: string; text: string }>;
}

export interface LlmConfig {
  provider: string;
  model: string;
  baseUrl: string;
  hasKey: boolean;
  keySource?: string;
  configured: boolean;
  path?: string;
  providers?: string[];
}

export interface RouteDecision {
  ok: boolean;
  action: "send" | "new_agent" | "ignore";
  target: string;
  prompt: string;
  reason: string;
  confidence: number;
  suggestedKind?: string;
  provider?: string;
  model?: string;
  usedLlm?: boolean;
  fallback?: boolean;
  error?: string | null;
}

export interface MediaImage {
  src: string;
  path?: string;
  name?: string;
  mime?: string;
  bytes?: number;
  w?: number;
  h?: number;
}

export interface ChatFileCard {
  path: string;
  name: string;
  kind?: "markdown" | "html" | "image" | "code" | "text" | string;
  lang?: string;
  ext?: string;
  lines?: number | null;
  text?: string | null;
  diff?: string | null;
  image?: MediaImage | null;
}

export interface ChatLinkCard {
  url?: string | null;
  title?: string | null;
  about?: string | null;
}

export interface ChatTextBlock {
  kind: "text";
  text: string;
}

export interface ChatNoteBlock {
  kind: "note";
  text: string;
}

export interface ChatThinkingBlock {
  kind: "thinking";
  text: string;
}

export interface ChatToolBlock {
  kind: "tool";
  id?: string;
  name: string;
  title: string;
  detail?: string;
  body?: string;
  result?: string;
  error?: boolean;
  pending?: boolean;
  file?: ChatFileCard | null;
  link?: ChatLinkCard | null;
  plan?: string | null;
  images?: MediaImage[];
}

export type ChatBlock = ChatTextBlock | ChatNoteBlock | ChatThinkingBlock | ChatToolBlock;

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  text: string;
  ts?: string | null;
  at?: string | null;
  done?: string | null;
  blocks?: ChatBlock[];
  files?: ChatFileCard[];
  images?: MediaImage[];
  pending?: boolean;
  queued?: boolean;
}

export interface ChatMeta {
  model?: string | null;
  model_id?: string | null;
  effort?: string | null;
  mode?: string | null;
  branch?: string | null;
  cwd?: string | null;
  version?: string | null;
  title?: string | null;
  cache_at?: string | null;
  cache_ttl_secs?: number | null;
  context?: number;
}

export interface ChatControlOption {
  value: string;
  label: string;
  description?: string;
  more?: boolean;
}

export interface ChatControl {
  send?: string;
  keys?: string[];
  options?: ChatControlOption[];
  default?: boolean;
}

export interface ChatControls {
  model?: ChatControl;
  effort?: ChatControl;
  mode?: ChatControl;
}

export interface ChatCommand {
  name: string;
  description: string;
  args?: string;
  source: string;
  kind?: "builtin" | "command" | "skill" | "plugin" | string;
}

export interface ScreenChoice {
  key?: string | null;
  label: string;
  picked: boolean;
}

export interface ScreenAsk {
  question: string[];
  choices: ScreenChoice[];
  picked: number;
}

export interface ScreenState {
  live: string;
  ask: ScreenAsk | null;
  mode: string | null;
  tip: string | null;
  draft: string | null;
  model: string | null;
  effort: string | null;
  ultracode: boolean | null;
  hint: string | null;
  lines: string[];
}

export interface QuickOption {
  key: string;
  label: string;
}

export interface OutgoingAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  dataBase64: string;
}

export interface PendingSend {
  id: number;
  agent: string;
  target: string;
  kind: "keys" | "prompt";
  value: string;
  label: string;
  inboxKey?: string;
  attachments?: OutgoingAttachment[];
  deadline: number;
}

export interface AppInfo {
  socket: string;
  socketExists: boolean;
  statePath: string;
  configDir: string;
  home: string;
  platform: string;
  arch: string;
}

export const STATUS_COLORS: Record<AgentStatus, string> = {
  working: "#5B9DFF",
  blocked: "#F5A524",
  done: "#22C55E",
  idle: "#6B7485",
  unknown: "#4B5262",
};

export const STATUS_LABELS: Record<AgentStatus, string> = {
  working: "Working",
  blocked: "Needs you",
  done: "Finished",
  idle: "Idle",
  unknown: "Unknown",
};

export function asStatus(raw: string | null | undefined): AgentStatus {
  if (raw === "working" || raw === "blocked" || raw === "done" || raw === "idle" || raw === "unknown") {
    return raw;
  }
  return "unknown";
}

export function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function normalizeAgents(envelope: SnapshotEnvelope | null): Agent[] {
  const raw = envelope?.snapshot?.agents ?? [];
  const agents: Agent[] = [];
  for (const item of raw) {
    if (!item || !item.name) continue;
    const kind = item.agent ?? item.agent_session?.agent ?? "terminal";
    const session = item.agent_session;
    agents.push({
      name: item.name,
      kind,
      status: asStatus(item.agent_status),
      paneId: item.pane_id ?? "",
      workspaceId: item.workspace_id ?? "",
      tabId: item.tab_id ?? "",
      cwd: item.foreground_cwd ?? item.cwd ?? "",
      title: item.terminal_title_stripped ?? item.name,
      focused: item.focused === true,
      revision: item.revision ?? item.state_change_seq ?? 0,
      sessionKind: session?.agent ?? session?.source?.replace("herdr:", "") ?? kind,
      sessionId: session?.value ?? "",
    });
  }
  return agents;
}

export function projectName(cwd: string): string {
  if (!cwd) return "no workspace";
  const parts = cwd.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || cwd;
}

export function shortPath(cwd: string): string {
  if (!cwd) return "";
  const home = "/Users/";
  if (cwd.startsWith(home)) {
    const idx = cwd.indexOf("/", home.length);
    if (idx > 0 && cwd.indexOf("/", idx + 1) > 0) {
      return "~" + cwd.slice(cwd.indexOf("/", idx + 1));
    }
  }
  return cwd;
}

export function inboxKey(agent: Agent): string {
  return `${agent.name}:${agent.status}:${agent.revision}`;
}

export function isInboxStatus(status: AgentStatus): boolean {
  return status === "blocked" || status === "done";
}

/** Extracts numbered approval options from a terminal tail. */
export function parseOptions(text: string): QuickOption[] {
  const options: QuickOption[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine
      .replace(/[─━│┃╭╮╰╯▔▁▏▕]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!line) continue;
    // "❯ 1. Yes" / "1 Yes" / "1) Always" / "[1] No"
    const match = line.match(/^[❯>•*]?\s*[\[(]?\s*([1-9])\s*[\])\.:\-]?\s+(.{1,60})$/);
    if (!match) continue;
    const key = match[1];
    let label = match[2].replace(/\s+/g, " ").trim();
    if (!label || label.length > 60) continue;
    // Filter out plain numbers and status timers.
    if (/^\d+[%.ms]?$/i.test(label)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({ key, label });
    if (options.length >= 4) break;
  }
  if (options.length === 0) {
    return [];
  }
  return options;
}

export function defaultOptions(): QuickOption[] {
  return [
    { key: "1", label: "Yes" },
    { key: "2", label: "Always" },
    { key: "3", label: "No" },
  ];
}

export function cleanTail(text: string, lines = 8): string {
  const rows = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.trim().length > 0 && !/^[─━═\-_]{8,}$/.test(line.trim()));
  return rows.slice(Math.max(0, rows.length - lines)).join("\n");
}

export function initials(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9]/g, " ").trim();
  if (!clean) return "?";
  const parts = clean.split(/\s+/);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function timeAgo(ts: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 5) return "now";
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h`;
}

export interface SpeechStatus {
  ok?: boolean;
  microphone?: string;
  speech?: string;
  error?: string | null;
  helper?: string;
  compiled?: boolean;
}

export interface PlatformInfo {
  ok?: boolean;
  platform: string;
  isMacos: boolean;
  accessibility: boolean;
  screenRecording: boolean;
  hotkeyRunning: boolean;
  hotkeyError?: string | null;
  sttCompiled: boolean;
  sttHelper?: string;
  stt?: SpeechStatus | null;
  capturesDir?: string;
}

export interface RemoteDevice {
  deviceId: string;
  name: string;
  signPublicKey: string;
  wrapPublicKey: string;
  approvedAt: number;
  code: string;
  keyId: string;
  keyVersion: number;
  demo?: boolean;
}

export interface RemoteInfo {
  ok: boolean;
  device?: {
    deviceId: string;
    signPublicKey: string;
    wrapPublicKey: string;
    createdAt: number;
    backend: string;
    secureEnclave: boolean;
  };
  host?: {
    keyId: string;
    keyVersion: number;
    approvedCount: number;
    approvedDevices: RemoteDevice[];
  };
  devicePath?: string;
  remotePath?: string;
  error?: string;
}

export interface RemoteResult {
  ok: boolean;
  title: string;
  detail: string;
}

const AVATAR_COLORS = ["#3B6EA8", "#7C5CBF", "#2F8F70", "#B7791F", "#B45B5B", "#4C6B8A", "#8A5A9E", "#2D7F99"];

export function agentColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

/** The thread title One shows in agent lists (from a Recap), else the name. */
export function threadTitle(agent: Agent, recap: Recap | null): string {
  const raw = recap?.title?.trim();
  if (raw) {
    const cut = raw.indexOf(" · ");
    return cut >= 0 ? raw.slice(cut + 3).trim() || agent.name : raw;
  }
  return agent.name;
}

/** Extracts the agent's pending question from a terminal tail. */
export function extractQuestion(text: string): string {
  const lines = text.split(/\r?\n/);
  const candidates: string[] = [];
  for (const raw of lines) {
    const line = raw
      .replace(/[─━│┃╭╮╰╯▔▁▏▕]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!line || line.length < 6) continue;
    if (/^[❯>•*]?\s*[\[(]?\s*[1-9]\s*[\]).:\-]?\s+/.test(line)) continue;
    if (/^(allow|approve|trust|permission|run|execute|continue|proceed|do you|shall|would|should|which|choose|select|confirm|reject|deny)/i.test(line) || line.endsWith("?")) {
      candidates.push(line);
    }
  }
  if (candidates.length > 0) {
    const pick = candidates[candidates.length - 1];
    return pick.length > 180 ? pick.slice(0, 177) + "…" : pick;
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].replace(/[─━│┃╭╮╰╯]/g, " ").replace(/\s+/g, " ").trim();
    if (line.length >= 12 && !/^[❯>•*]?\s*[\[(]?\s*[1-9]/.test(line) && !/^[a-z-]+$/.test(line)) {
      return line.length > 180 ? line.slice(0, 177) + "…" : line;
    }
  }
  return "Waiting for your approval";
}

export interface RelayHost {
  hostId: string;
  name: string;
  online: boolean;
  lastSeen?: number;
  snapshot?: unknown;
}


const SCREEN_RULE = /^[\s─━═—-]{12,}$/;

/** Reads the live bottom of a terminal (working line, question, mode, hint). */
export function readScreen(text: string): ScreenState {
  const raw = (text ?? "").replace(/\s+$/, "");
  const lines = raw.split("\n").map((l) => l.replace(/\s+$/, "").replace(/^\s*[│┃]\s?|\s?[│┃]\s*$/g, ""));
  let live = "";
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const l = lines[i];
    if (/\(\s*(?:\d+h\s*)?(?:\d+m\s*)?\d+s\s*[·•)]/.test(l)) {
      live = l.trim().replace(/^\s*\S\s+/, "");
      break;
    }
  }
  if (!live) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const l = lines[i];
      if (/esc to interrupt/.test(l) && !/mode|⏵|▸▸|shift\+tab/i.test(l)) {
        live = l.trim().replace(/^\s*\S\s+/, "");
        break;
      }
    }
  }
  if (!live) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const l = lines[i];
      if (/^\s*[·✢✳✶✻✽*]\s+\S.*(…|\.\.\.|finish)/.test(l)) {
        live = l.trim().replace(/^\s*\S\s+/, "");
        break;
      }
    }
  }

  const tail = lines.slice(-40);
  let ask: ScreenAsk | null = null;
  let at = -1;
  for (let i = 0; i < tail.length; i += 1) {
    if (/^\s*[❯›>]\s+\S/.test(tail[i])) at = i;
  }
  if (at >= 0) {
    let a = at;
    let b = at;
    while (a > 0 && !SCREEN_RULE.test(tail[a - 1])) a -= 1;
    while (b < tail.length - 1 && !SCREEN_RULE.test(tail[b + 1])) b += 1;
    const block = tail.slice(a, b + 1);
    const picked = at - a;
    const numbered = block.some((l) => /^\s*[❯›>]?\s*\d+[.)]\s+\S/.test(l));
    const col = block[picked].search(/[❯›>]/) + 2;
    const lined = (l: string) => l.search(/\S/) === col || /^\s*[❯›>]\s/.test(l);
    let lo = picked;
    let hi = picked;
    if (!numbered) {
      while (lo > 0 && lined(block[lo - 1])) lo -= 1;
      while (hi < block.length - 1 && lined(block[hi + 1])) hi += 1;
    }
    const choices: ScreenChoice[] = [];
    const choiceIndexes = new Set<number>();
    block.forEach((l, i) => {
      const m = /^\s*([❯›>])?\s*(?:(\d+)[.)]\s+)?(.*\S)/.exec(l);
      const isChoice = m && (numbered ? Boolean(m[2]) : i >= lo && i <= hi);
      if (isChoice && m) {
        choices.push({ line: i, key: m[2] ?? null, label: m[3], picked: Boolean(m[1]) } as ScreenChoice & { line: number });
        choiceIndexes.add(i);
      }
    });
    const question = block.filter((_, i) => !choiceIndexes.has(i)).map((l) => l.trim()).filter(Boolean);
    ask = { question, choices, picked: choices.findIndex((c) => c.picked) };
  }

  let mode: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = /^\s*[^\w\s]{1,2}\s+([a-z][a-z ]*?)\s+on\b/i.exec(lines[i]);
    if (m) {
      mode = m[1].replace(/\s+mode$/i, "").replace(/^./, (c) => c.toUpperCase());
      break;
    }
  }

  let tip: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/^\s*(?:[⎿└※]\s*)?Tip:\s/.test(lines[i])) {
      const parts = [lines[i].replace(/^\s*(?:[⎿└※]\s*)?Tip:\s*/, "")];
      const pad = lines[i].search(/Tip:/);
      for (let k = i + 1; k < lines.length && lines[k].trim() && !SCREEN_RULE.test(lines[k]) && lines[k].search(/\S/) >= pad; k += 1) {
        parts.push(lines[k].trim());
      }
      tip = parts.join(" ").trim();
      break;
    }
  }

  let model: string | null = null;
  let effort: string | null = null;
  let ultracode: boolean | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const eff = /\b(low|medium|high|xhigh|max|auto)\s+·\s+(?:(ultracode)\s+·\s+)?\/effort\b/.exec(lines[i]);
    if (eff) {
      if (!effort) effort = eff[1];
      if (ultracode === null) ultracode = Boolean(eff[2]);
      break;
    }
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const status = /^\s*([A-Z][A-Za-z]+ \d+(?:\.\d+)?(?: \(1M\))?)\s+·\s+(low|medium|high|xhigh|max)\b/.exec(lines[i]);
    if (status) {
      model = status[1];
      if (!effort) effort = status[2];
      break;
    }
  }

  let draft: string | null = null;
  const rules = lines.map((l, i) => (SCREEN_RULE.test(l) ? i : -1)).filter((i) => i >= 0);
  if (rules.length >= 2) {
    const box = lines.slice(rules[rules.length - 2] + 1, rules[rules.length - 1]);
    if (box.length && /^\s*[❯>]\s?/.test(box[0])) {
      const text = [box[0].replace(/^\s*[❯>]\s?/, ""), ...box.slice(1).map((l) => l.replace(/^ {2}/, ""))].join("\n").replace(/\s+$/, "");
      draft = /^Try "|^Press up to edit queued messages/.test(text) ? "" : text;
    }
  }
  let hint: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = /^\s*[❯>]\s+Try\s+"(.+)"\s*$/.exec(lines[i]);
    if (m) {
      hint = m[1];
      break;
    }
  }
  return {
    live,
    ask,
    mode,
    tip,
    draft,
    model,
    effort,
    ultracode,
    hint,
    lines: lines.slice(-60),
  };
}

export function formatTokenCount(n: number): string {
  if (!n || n <= 0) return "";
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
  return `${(n / 1000000).toFixed(1)}M`;
}


export interface TimelineAlso {
  at?: string | null;
  text: string;
}

export interface TimelinePrompt {
  at?: string | null;
  done?: string | null;
  text: string;
  also?: TimelineAlso[];
  reply?: string;
  edits?: string[];
  cmds?: number;
  tools?: number;
  tokens?: number;
}

export interface LiveStats {
  secs: number;
  tokens: number;
}

/** Reads live duration/tokens from a Claude Code/Codex spinner line. */
export function parseLiveStats(text: string): LiveStats | null {
  const lines = (text ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = /\(\s*(?:(\d+)h\s*)?(?:(\d+)m\s*)?(\d+)s\s*[·•]\s*↓\s*([\d.]+)(k?)\s*tokens/.exec(lines[i]);
    if (m) {
      return {
        secs: Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]),
        tokens: Math.round(parseFloat(m[4]) * (m[5] ? 1000 : 1)),
      };
    }
  }
  return null;
}


/** Human-readable coding-agent kind for the edge preview panel. */
export function codingAgentKindLabel(kind: string): string {
  const k = (kind ?? "").toLowerCase();
  if (k.includes("claude")) return "Claude Code";
  if (k.includes("codex") || k === "omp" || k === "omp-agent") return "Codex";
  if (k.includes("opencode")) return "OpenCode";
  if (k === "pi" || k.includes("pi-")) return "Pi";
  if (k.includes("gemini") || k.includes("antigravity") || k === "agy") return "Antigravity";
  if (k.includes("cursor")) return "Cursor";
  if (k.includes("kimi")) return "Kimi Code";
  if (!k || k === "terminal") return "Terminal";
  return k.charAt(0).toUpperCase() + k.slice(1);
}

const EDGE_STATUS_RANK: Record<AgentStatus, number> = { blocked: 0, working: 1, done: 2, idle: 3, unknown: 4 };

export function edgeStatusCounts(agents: Agent[]): Record<AgentStatus, number> {
  const counts: Record<AgentStatus, number> = { blocked: 0, working: 0, done: 0, idle: 0, unknown: 0 };
  for (const a of agents) counts[a.status] = (counts[a.status] ?? 0) + 1;
  return counts;
}

/** Agents of one status for the edge panel, most urgent/focused first. */
export function edgeAgentsForStatus(agents: Agent[], status: AgentStatus): Agent[] {
  return agents
    .filter((a) => a.status === status)
    .sort((a, b) => {
      if (a.focused !== b.focused) return a.focused ? -1 : 1;
      const rank = (EDGE_STATUS_RANK[a.status] ?? 9) - (EDGE_STATUS_RANK[b.status] ?? 9);
      if (rank !== 0) return rank;
      return a.name.localeCompare(b.name);
    });
}

/** The latest-session line shown under an agent in the edge panel. */
/** Puts the newly alerted agent first in the preview list so the card is visible. */
export function prioritizeEdgeAgent(list: Agent[], target: string | null | undefined): Agent[] {
  const name = (target ?? "").trim();
  if (!name) return list;
  const index = list.findIndex((a) => a.name === name);
  if (index <= 0) return list;
  return [list[index], ...list.slice(0, index), ...list.slice(index + 1)];
}

export function latestSessionInfo(agent: Agent, recap: Recap | null): { title: string; summary: string } {
  const title = recap?.title?.trim() || agent.title?.trim() || agent.name;
  const summary = recap?.summary?.trim()
    || (agent.status === "working"
      ? "Working on the current turn…"
      : agent.status === "blocked"
        ? "Waiting for your reply."
        : "No recap yet for the latest session.");
  return { title, summary };
}


/** Whether an edge preview panel fits below the bar, else flips above when there is room. */
export function edgePanelFitsAbove(
  barY: number,
  barHeight: number,
  panelHeight: number,
  areaTop: number,
  areaBottom: number,
  margin = 8,
): boolean {
  const overflowBelow = barY + barHeight + panelHeight + margin > areaBottom;
  const fitsAbove = barY - panelHeight >= areaTop + margin;
  return overflowBelow && fitsAbove;
}
