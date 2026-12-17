// One's client state: live herdr snapshot polling, inbox queue, 1.5s undo
// buffer, bots, local-session chat, terminal reads and recaps.
import { signal, type Signal } from "nsh";
import { One } from "ons-native";
import {
  asStatus,
  cleanTail,
  defaultOptions,
  inboxKey,
  isInboxStatus,
  normalizeAgents,
  parseJson,
  parseOptions,
  projectName,
  threadTitle,
  type Agent,
  type AppInfo,
  type Bot,
  type ChatMessage,
  type HistoryEntry,
  type LlmConfig,
  type PendingSend,
  type PlatformInfo,
  type RemoteInfo,
  type RemoteResult,
  type PersistedState,
  type QuickOption,
  type RawAgent,
  type Recap,
  type RouteDecision,
  type SnapshotEnvelope,
  type SpeechStatus,
} from "./model";

const DEMO_AGENTS: Agent[] = [
  {
    name: "demo-claude",
    kind: "claude",
    status: "blocked",
    paneId: "demo:p1",
    workspaceId: "demo",
    tabId: "demo:t1",
    cwd: "/Users/you/code/stripe-checkout",
    title: "Claude Code",
    focused: false,
    revision: 7,
    sessionKind: "claude",
    sessionId: "demo-claude-session",
  },
  {
    name: "demo-codex",
    kind: "codex",
    status: "done",
    paneId: "demo:p2",
    workspaceId: "demo",
    tabId: "demo:t2",
    cwd: "/Users/you/code/perf-refactor",
    title: "Codex",
    focused: false,
    revision: 4,
    sessionKind: "codex",
    sessionId: "demo-codex-session",
  },
  {
    name: "demo-opencode",
    kind: "opencode",
    status: "working",
    paneId: "demo:p3",
    workspaceId: "demo",
    tabId: "demo:t3",
    cwd: "/Users/you/code/api-gateway",
    title: "OpenCode",
    focused: false,
    revision: 2,
    sessionKind: "opencode",
    sessionId: "",
  },
];

const DEMO_TAIL: Record<string, string> = {
  "demo-claude": [
    "❯ Add Stripe checkout with the payment link flow",
    "",
    "⏺ I'll install the SDK and wire up the checkout route.",
    "",
    "╭──────────────────────────────────────────────╮",
    "│ Allow npm install stripe?                    │",
    "│ ❯ 1. Yes                                     │",
    "│   2. Always allow                            │",
    "│   3. No                                     │",
    "╰──────────────────────────────────────────────╯",
  ].join("\n"),
  "demo-codex": [
    "⏺ Refactored the list renderer and memoized rows.",
    "",
    "  Before: 2,400 ms    After: 310 ms    ↓87%",
    "  42 tests passed · 3 files changed (+218 −164)",
  ].join("\n"),
  "demo-opencode": [
    "⏺ Reading src/gateway/router.ts",
    "  Running targeted tests…",
  ].join("\n"),
};

const DEMO_CHAT: Record<string, ChatMessage[]> = {
  "demo-claude": [
    { role: "user", text: "Add Stripe checkout with the payment link flow." },
    {
      role: "assistant",
      text: "I'll add the stripe dependency and create a checkout route. I need approval to run npm install stripe first.",
    },
  ],
  "demo-codex": [
    { role: "user", text: "Make the list renderer faster." },
    {
      role: "assistant",
      text: "Done. Memoized the row component and flattened the nested lists. Latency dropped from 2,400 ms to 310 ms (−87%). All 42 tests pass.",
    },
  ],
  "demo-opencode": [
    { role: "user", text: "Audit the gateway router for missing auth checks." },
    { role: "assistant", text: "Reading the router and tracing middleware order…" },
  ],
};

const DEMO_RECAPS: Record<string, Recap> = {
  "demo-codex": {
    title: "List renderer performance",
    project: "perf-refactor",
    summary: "Refactored the list renderer and memoized rows. Latency dropped from 2,400 ms to 310 ms (−87%). All 42 tests pass.",
    metrics: ["2,400 ms", "310 ms", "↓87%", "42 tests"],
    nextSteps: ["Review the diff", "Run the test suite"],
    redacted: false,
    truncated: false,
    chars: 148,
    completionProbability: 0.94,
    items: [
      { kind: "done", text: "Memoized list rows and flattened nested render passes." },
      { kind: "info", text: "Latency dropped from 2,400 ms to 310 ms (−87%)." },
      { kind: "done", text: "All 42 tests pass; 3 files changed (+218 −164)." },
    ],
  },
  "demo-claude": {
    title: "Stripe checkout",
    project: "stripe-checkout",
    summary: "Waiting for approval to run npm install stripe before wiring the checkout route.",
    metrics: [],
    nextSteps: ["Approve the install", "Ask for a plan review"],
    redacted: false,
    truncated: false,
    chars: 92,
    completionProbability: 0.42,
    items: [
      { kind: "question", text: "Claude needs your permission to install the Stripe SDK." },
      { kind: "info", text: "Checkout route and payment-link flow are planned next." },
    ],
  },
};

function defaultState(): PersistedState {
  return {
    version: 1,
    bots: [],
    archived: [],
    recaps: {},
    history: [],
    settings: { routerModel: "", recapModel: "", soundEnabled: true },
  };
}

function normalizeState(raw: unknown): PersistedState {
  const base = defaultState();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Partial<PersistedState>;
  return {
    version: value.version ?? 1,
    bots: Array.isArray(value.bots) ? value.bots : [],
    archived: Array.isArray(value.archived) ? value.archived : [],
    recaps: value.recaps && typeof value.recaps === "object" ? value.recaps : {},
    history: Array.isArray(value.history) ? value.history : [],
    settings: {
      routerModel: value.settings?.routerModel ?? "",
      recapModel: value.settings?.recapModel ?? "",
      soundEnabled: value.settings?.soundEnabled !== false,
    },
  };
}

export interface OneStore {
  snap: Signal<SnapshotEnvelope | null>;
  state: Signal<PersistedState>;
  info: Signal<AppInfo>;
  screen: Signal<"inbox" | "agent" | "agents" | "machines" | "memory">;
  selected: Signal<string | null>;
  view: Signal<"chat" | "terminal">;
  inboxIndex: Signal<number>;
  messages: Signal<ChatMessage[]>;
  terminal: Signal<string>;
  tail: Signal<string>;
  options: Signal<QuickOption[]>;
  recap: Signal<Recap | null>;
  draft: Signal<string>;
  pending: Signal<PendingSend | null>;
  shellConfirm: Signal<{ agent: Agent; text: string; inboxKey?: string } | null>;
  toast: Signal<string | null>;
  settingsOpen: Signal<boolean>;
  demo: Signal<boolean>;
  loadingChat: Signal<boolean>;
  chatSource: Signal<string>;
  sidebarOpen: Signal<boolean>;
  memoryText: Signal<string>;
  memoryPath: Signal<string>;
  memoryDirty: Signal<boolean>;
  llmConfig: Signal<LlmConfig>;
  aiBusy: Signal<string | null>;
  routerOpen: Signal<boolean>;
  routerDraft: Signal<string>;
  routerResult: Signal<RouteDecision | null>;
  routerBusy: Signal<boolean>;
  routerError: Signal<string | null>;
  platform: Signal<PlatformInfo>;
  pointPath: Signal<string | null>;
  captureBusy: Signal<boolean>;
  speechBusy: Signal<boolean>;
  voiceError: Signal<string | null>;
  remote: Signal<RemoteInfo>;
  remoteBusy: Signal<boolean>;
  remoteResult: Signal<RemoteResult | null>;
  agents: () => Agent[];
  allAgents: () => Agent[];
  queue: () => Agent[];
  bots: () => Bot[];
  recapFor: (agent: Agent | null) => Recap | null;
  blockedCount: () => number;
  start: () => void;
  stop: () => void;
  refresh: (force?: boolean) => void;
  selectAgent: (name: string) => void;
  backToInbox: () => void;
  setView: (view: "chat" | "terminal") => void;
  queueSend: (agent: Agent | null, kind: "keys" | "prompt", value: string, label: string, inboxKey?: string) => void;
  flushPending: () => void;
  cancelPending: () => void;
  quickReply: (key: string) => void;
  sendDraft: () => void;
  confirmShellSend: () => void;
  cancelShellSend: () => void;
  focusAgent: (agent: Agent) => void;
  nextStep: (text: string) => void;
  archiveCurrent: () => void;
  moveInbox: (delta: number) => void;
  makeBot: (agent: Agent) => void;
  removeBot: (id: string) => void;
  togglePin: (id: string) => void;
  acceptRecapStep: () => void;
  showToast: (text: string) => void;
  toggleDemo: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  clearHistory: () => void;
  saveState: () => void;
  saveLlmConfig: (provider: string, model: string, apiKey: string, baseUrl: string) => void;
  regenerateRecaps: () => void;
  openRouter: () => void;
  closeRouter: () => void;
  runRoute: () => void;
  dispatchRoute: () => void;
  platformRefresh: (startHotkey?: boolean) => void;
  openPermission: (kind: string) => void;
  captureRegion: () => void;
  speechListen: () => void;
  prepareSpeech: () => void;
  clearPoint: () => void;
  loadRemote: () => void;
  pairDemoDevice: (name: string) => void;
  removeRemoteDevice: (deviceId: string) => void;
  demoE2ee: (deviceId: string) => void;
  testRemoteCommand: (deviceId: string) => void;
  openAgents: () => void;
  openMachines: () => void;
  openMemory: () => void;
  toggleSidebar: () => void;
  loadMemory: () => void;
  saveMemory: () => void;
  syncMemoryAgents: () => void;
  toggleSound: () => void;
}

export function createStore(): OneStore {
  const snap = signal<SnapshotEnvelope | null>(null);
  const state = signal<PersistedState>(defaultState());
  const info = signal<AppInfo>({
    socket: "",
    socketExists: false,
    statePath: "",
    configDir: "",
    home: "",
    platform: "",
    arch: "",
  });
  const screen = signal<"inbox" | "agent" | "agents" | "machines" | "memory">("inbox");
  const selected = signal<string | null>(null);
  const view = signal<"chat" | "terminal">("chat");
  const inboxIndex = signal(0);
  const messages = signal<ChatMessage[]>([]);
  const terminal = signal<string>("");
  const tail = signal<string>("");
  const options = signal<QuickOption[]>([]);
  const recap = signal<Recap | null>(null);
  const draft = signal<string>("");
  const pending = signal<PendingSend | null>(null);
  const shellConfirm = signal<{ agent: Agent; text: string; inboxKey?: string } | null>(null);
  const toast = signal<string | null>(null);
  const settingsOpen = signal(false);
  const demo = signal(false);
  const loadingChat = signal(false);
  const chatSource = signal("");
  const sidebarOpen = signal(true);
  const memoryText = signal("");
  const memoryPath = signal("");
  const memoryDirty = signal(false);
  const llmConfig = signal<LlmConfig>({
    provider: "heuristic",
    model: "local-rules",
    baseUrl: "",
    hasKey: false,
    keySource: "none",
    configured: false,
  });
  const aiBusy = signal<string | null>(null);
  const routerOpen = signal(false);
  const routerDraft = signal("");
  const routerResult = signal<RouteDecision | null>(null);
  const routerBusy = signal(false);
  const routerError = signal<string | null>(null);
  const platform = signal<PlatformInfo>({
    platform: "",
    isMacos: false,
    accessibility: false,
    screenRecording: false,
    hotkeyRunning: false,
    hotkeyError: null,
    sttCompiled: false,
    stt: null,
  });
  const pointPath = signal<string | null>(null);
  const captureBusy = signal(false);
  const speechBusy = signal(false);
  const voiceError = signal<string | null>(null);
  const remote = signal<RemoteInfo>({ ok: false });
  const remoteBusy = signal(false);
  const remoteResult = signal<RemoteResult | null>(null);

  let interval: number | undefined;
  let platformInterval: number | undefined;
  let platformTick = 0;
  let toastTimer: number | undefined;
  let pendingTimer: number | undefined;
  let pendingId = 0;
  let started = false;
  let lastInboxKey = "";

  const showToast = (text: string) => {
    toast.set(text);
    if (toastTimer !== undefined) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (pending() === null) toast.set(null);
    }, 2600);
  };

  const persist = () => {
    One.saveState(JSON.stringify(state()));
  };

  const agents = (): Agent[] => {
    const live = normalizeAgents(snap());
    if (!demo()) return live;
    const names = new Set(live.map((a) => a.name));
    return [...live, ...DEMO_AGENTS.filter((a) => !names.has(a.name))];
  };

  const allAgents = (): Agent[] => {
    const list = agents();
    const pinned = state().bots;
    return [...list].sort((a, b) => {
      const ap = pinned.some((bot) => bot.name === a.name) ? 0 : 1;
      const bp = pinned.some((bot) => bot.name === b.name) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const rank: Record<string, number> = { blocked: 0, working: 1, done: 2, idle: 3, unknown: 4 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return a.name.localeCompare(b.name);
    });
  };

  const groupRecap = (agent: Agent): Recap | null => state().recaps[agent.name] ?? (agent.name.startsWith("demo-") ? DEMO_RECAPS[agent.name] ?? null : null);

  const queue = (): Agent[] => {
    const archived = new Set(state().archived);
    const list = agents().filter((a) => {
      if (!isInboxStatus(a.status)) return false;
      if (a.name.startsWith("demo-") && !demo()) return false;
      return !archived.has(inboxKey(a));
    });
    const rank: Record<string, number> = { blocked: 0, done: 1 };
    return list.sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return b.revision - a.revision;
    });
  };

  const bots = (): Bot[] => {
    return [...state().bots].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  };

  const recapFor = (agent: Agent | null): Recap | null => {
    if (!agent) return null;
    const saved = state().recaps[agent.name];
    if (saved) return saved;
    if (agent.name.startsWith("demo-")) return DEMO_RECAPS[agent.name] ?? null;
    const list = queue();
    const top = list[Math.min(inboxIndex(), Math.max(0, list.length - 1))];
    if (top && top.name === agent.name) return recap();
    return null;
  };

  const blockedCount = (): number => queue().filter((a) => a.status === "blocked").length;

  const applyEnvelope = (text: string) => {
    const parsed = parseJson<SnapshotEnvelope>(text, { ok: false, connected: false, error: "bad snapshot" });
    snap.set(parsed);
    const current = queue();
    if (inboxIndex() >= current.length) inboxIndex.set(current.length === 0 ? 0 : current.length - 1);
    if (screen() === "agent") {
      const name = selected();
      if (name && !agents().some((a) => a.name === name)) {
        selected.set(null);
        screen.set("inbox");
      }
    }
  };

  const refresh = (force = false) => {
    const text = force ? One.refresh() : One.snapshot();
    applyEnvelope(text);
    const name = selected();
    if (screen() === "agent" && name) {
      refreshDetail(name, false);
    } else if (screen() === "inbox") {
      refreshInboxTail();
    }
  };

  const refreshInboxTail = () => {
    const current = queue();
    const idx = Math.min(inboxIndex(), Math.max(0, current.length - 1));
    const top = current[idx];
    if (!top) {
      tail.set("");
      options.set([]);
      return;
    }
    if (top.name.startsWith("demo-")) {
      tail.set(DEMO_TAIL[top.name] ?? "");
      options.set(top.status === "blocked" ? parseOptions(DEMO_TAIL[top.name] ?? "") : []);
      const cached = state().recaps[top.name] ?? DEMO_RECAPS[top.name] ?? null;
      recap.set(cached);
      return;
    }
    if (lastInboxKey === inboxKey(top) && tail()) return;
    lastInboxKey = inboxKey(top);
    const read = parseJson<{ ok: boolean; text?: string }>(One.readPane(top.paneId, 100), { ok: false });
    const text = read.ok ? read.text ?? "" : "";
    tail.set(text);
    options.set(top.status === "blocked" ? parseOptions(text) : []);
    if (top.status === "done") {
      const saved = state().recaps[top.name];
      if (saved) recap.set(saved);
      else buildRecap(top, text);
    } else if (top.status === "blocked") {
      const saved = state().recaps[top.name];
      recap.set(saved ?? null);
    }
  };

  const llmReady = () => {
    const cfg = llmConfig();
    return cfg.configured && cfg.provider !== "heuristic";
  };

  const storeRecap = (name: string, value: Recap) => {
    const prev = state();
    state.set({ ...prev, recaps: { ...prev.recaps, [name]: value } });
    persist();
    const top = queue()[Math.min(inboxIndex(), Math.max(0, queue().length - 1))];
    if ((screen() === "agent" && selected() === name) || (screen() === "inbox" && top?.name === name)) {
      recap.set(value);
    }
  };

  const runAiRecap = (agent: Agent, text: string) => {
    if (agent.name.startsWith("demo-")) return;
    if (aiBusy() === agent.name) return;
    aiBusy.set(agent.name);
    One.aiRecap(agent.kind, agent.cwd, text)
      .then((raw) => {
        const res = parseJson<{
          ok: boolean;
          usedLlm?: boolean;
          fallback?: boolean;
          provider?: string;
          model?: string;
          error?: string | null;
          recap?: Recap;
        }>(raw, { ok: false });
        const existing = state().recaps[agent.name];
        if (res.ok && res.recap) {
          const merged: Recap = {
            ...res.recap,
            provider: res.provider ?? llmConfig().provider,
            model: res.model ?? llmConfig().model,
            usedLlm: res.usedLlm === true,
            fallback: res.fallback === true,
            error: res.error ?? null,
            aiAttempted: true,
          };
          storeRecap(agent.name, merged);
        } else if (existing) {
          storeRecap(agent.name, {
            ...existing,
            usedLlm: false,
            fallback: true,
            error: res.error ?? "AI recap failed",
            aiAttempted: true,
          });
        }
        if (aiBusy() === agent.name) aiBusy.set(null);
      })
      .catch((error: unknown) => {
        const existing = state().recaps[agent.name];
        if (existing) {
          storeRecap(agent.name, {
            ...existing,
            usedLlm: false,
            fallback: true,
            error: String(error),
            aiAttempted: true,
          });
        }
        if (aiBusy() === agent.name) aiBusy.set(null);
      });
  };

  const buildRecap = (agent: Agent, text: string) => {
    const result = parseJson<Recap>(
      One.recap(agent.kind, agent.cwd, text),
      {
        title: `${agent.kind} · ${agent.name}`,
        summary: "No recap available yet.",
        metrics: [],
        nextSteps: [],
        redacted: false,
        truncated: false,
        chars: 0,
      },
    );
    const useAi = !agent.name.startsWith("demo-") && llmReady();
    if (useAi) {
      result.aiAttempted = true;
      result.provider = llmConfig().provider;
      result.model = llmConfig().model;
      result.usedLlm = false;
      result.fallback = false;
    }
    recap.set(result);
    const next = { ...state(), recaps: { ...state().recaps, [agent.name]: result } };
    state.set(next);
    persist();
    if (useAi && !result.usedLlm && !result.fallback) {
      runAiRecap(agent, text);
    }
  };

  const loadDemoDetail = (agent: Agent) => {
    messages.set(DEMO_CHAT[agent.name] ?? []);
    terminal.set(DEMO_TAIL[agent.name] ?? "");
    tail.set(DEMO_TAIL[agent.name] ?? "");
    options.set(agent.status === "blocked" ? parseOptions(DEMO_TAIL[agent.name] ?? "") : []);
    recap.set(state().recaps[agent.name] ?? DEMO_RECAPS[agent.name] ?? null);
    chatSource.set("demo session file");
  };

  const refreshDetail = (name: string, includeMessages: boolean) => {
    const agent = agents().find((a) => a.name === name);
    if (!agent) return;
    if (agent.name.startsWith("demo-")) {
      if (includeMessages) loadDemoDetail(agent);
      return;
    }
    if (includeMessages) {
      loadingChat.set(true);
      const session = parseJson<{ ok: boolean; source?: string; path?: string; messages?: ChatMessage[] }>(
        One.session(agent.sessionKind, agent.sessionId, agent.cwd, 120),
        { ok: false, messages: [] },
      );
      messages.set(session.messages ?? []);
      chatSource.set(session.path ?? session.source ?? "");
      loadingChat.set(false);
    }
    const pane = parseJson<{ ok: boolean; text?: string }>(One.readPane(agent.paneId, 180), { ok: false });
    const text = pane.ok ? pane.text ?? "" : "";
    terminal.set(text);
    tail.set(text);
    options.set(agent.status === "blocked" ? parseOptions(text) : []);
    if (agent.status === "blocked" || agent.status === "done") {
      const saved = state().recaps[agent.name];
      if (saved) {
        recap.set(saved);
      } else if (text) {
        buildRecap(agent, text);
      }
    } else {
      recap.set(state().recaps[agent.name] ?? null);
    }
  };

  const selectAgent = (name: string) => {
    selected.set(name);
    screen.set("agent");
    view.set("chat");
    refreshDetail(name, true);
  };

  const backToInbox = () => {
    screen.set("inbox");
    lastInboxKey = "";
    refreshInboxTail();
  };

  const setView = (next: "chat" | "terminal") => {
    view.set(next);
    const name = selected();
    if (name) refreshDetail(name, next === "chat");
  };

  const flushPending = () => {
    const item = pending();
    if (!item) return;
    if (pendingTimer !== undefined) clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending.set(null);
    if (toast()?.startsWith("Sending") || toast()?.includes("take it back")) toast.set(null);

    let message = "";
    if (item.agent.startsWith("demo-")) {
      if (item.kind === "keys") message = `Sent ${item.label} to ${item.agent}`;
      else message = `Sent to ${item.agent}`;
    } else if (item.kind === "keys") {
      const res = parseJson<{ ok: boolean; error?: string }>(One.sendKeys(item.target, JSON.stringify([item.value])), { ok: false, error: "bad response" });
      if (!res.ok) {
        showToast(`Could not send: ${res.error ?? "unknown error"}`);
        return;
      }
      message = `Sent ${item.label} to ${item.agent}`;
    } else {
      const res = parseJson<{ ok: boolean; error?: string }>(One.sendPrompt(item.target, item.value), { ok: false, error: "bad response" });
      if (!res.ok) {
        showToast(`Could not send: ${res.error ?? "unknown error"}`);
        return;
      }
      message = `Sent to ${item.agent}`;
    }

    const entry: HistoryEntry = {
      id: `h-${Date.now()}-${pendingId}`,
      agent: item.agent,
      kind: item.kind,
      value: item.value,
      at: Date.now(),
    };
    const prev = state();
    let archived = prev.archived;
    if (item.inboxKey) {
      archived = [...prev.archived.filter((k) => k !== item.inboxKey), item.inboxKey].slice(-80);
    }
    state.set({
      ...prev,
      archived,
      history: [...prev.history, entry].slice(-500),
    });
    persist();
    showToast(message);
    if (selected() === item.agent) {
      refreshDetail(item.agent, item.kind === "prompt");
    }
    inboxIndex.set(Math.max(0, inboxIndex() - (screen() === "inbox" ? 0 : 0)));
    refresh(true);
  };

  const cancelPending = () => {
    if (!pending()) return;
    if (pendingTimer !== undefined) clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending.set(null);
    showToast("Taken back — nothing was sent");
  };

  const queueSend = (
    agent: Agent | null,
    kind: "keys" | "prompt",
    value: string,
    label: string,
    archiveKey?: string,
  ) => {
    if (!agent) return;
    if (!value.trim() && kind === "prompt") return;
    if (pending()) {
      // Flush the previous one immediately so no reply is silently replaced.
      if (pendingTimer !== undefined) clearTimeout(pendingTimer);
      pendingTimer = undefined;
      const previous = pending();
      pending.set(null);
      if (previous) {
        if (previous.kind === "keys" && !previous.agent.startsWith("demo-")) {
          One.sendKeys(previous.target, JSON.stringify([previous.value]));
        } else if (previous.kind === "prompt" && !previous.agent.startsWith("demo-")) {
          One.sendPrompt(previous.target, previous.value);
        }
      }
    }
    pendingId += 1;
    const id = pendingId;
    const item: PendingSend = {
      id,
      agent: agent.name,
      target: agent.name,
      kind,
      value,
      label,
      inboxKey: archiveKey,
      deadline: Date.now() + 1500,
    };
    pending.set(item);
    toast.set(`Sending ${label || "reply"} to ${agent.name} · Esc to take it back`);
    pendingTimer = setTimeout(() => {
      if (pending()?.id === id) flushPending();
    }, 1500);
  };

  const quickReply = (key: string) => {
    const list = queue();
    const idx = Math.min(inboxIndex(), Math.max(0, list.length - 1));
    const agent = list[idx];
    if (!agent) return;
    queueSend(agent, "keys", key, `“${key}”`, inboxKey(agent));
  };

  const currentTarget = (): { agent: Agent | null; archiveKey?: string } => {
    if (screen() === "agent" && selected()) {
      return { agent: agents().find((a) => a.name === selected()) ?? null };
    }
    const list = queue();
    const agent = list[Math.min(inboxIndex(), Math.max(0, list.length - 1))] ?? null;
    return { agent, archiveKey: agent ? inboxKey(agent) : undefined };
  };

  const sendDraft = () => {
    const text = draft();
    if (!text.trim()) return;
    const { agent, archiveKey } = currentTarget();
    if (!agent) {
      showToast("No agent selected");
      return;
    }
    if (text.startsWith("!")) {
      shellConfirm.set({ agent, text, inboxKey: archiveKey });
      return;
    }
    queueSend(agent, "prompt", text, "reply", archiveKey);
    draft.set("");
  };

  const confirmShellSend = () => {
    const item = shellConfirm();
    if (!item) return;
    shellConfirm.set(null);
    queueSend(item.agent, "prompt", item.text, `shell ${item.text}`, item.inboxKey);
    draft.set("");
  };

  const cancelShellSend = () => {
    shellConfirm.set(null);
    showToast("Shell command cancelled");
  };

  const focusAgent = (agent: Agent) => {
    if (agent.name.startsWith("demo-")) {
      showToast(`Demo agent ${agent.name} is not attached to herdr`);
      return;
    }
    const res = parseJson<{ ok: boolean; error?: string }>(One.focusAgent(agent.name), { ok: false, error: "bad response" });
    showToast(res.ok ? `Focused ${agent.name} in herdr` : `Focus failed: ${res.error ?? "unknown error"}`);
  };

  const nextStep = (text: string) => {
    let agent: Agent | null = null;
    let archiveKey: string | undefined;
    if (screen() === "agent" && selected()) {
      agent = agents().find((a) => a.name === selected()) ?? null;
    } else {
      const list = queue();
      agent = list[Math.min(inboxIndex(), Math.max(0, list.length - 1))] ?? null;
      archiveKey = agent ? inboxKey(agent) : undefined;
    }
    queueSend(agent, "prompt", text, `next step “${text}”`, archiveKey);
  };

  const archiveCurrent = () => {
    const list = queue();
    if (list.length === 0) return;
    const idx = Math.min(inboxIndex(), list.length - 1);
    const agent = list[idx];
    const prev = state();
    state.set({ ...prev, archived: [...prev.archived.filter((k) => k !== inboxKey(agent)), inboxKey(agent)].slice(-80) });
    persist();
    const next = queue();
    if (inboxIndex() >= next.length) inboxIndex.set(Math.max(0, next.length - 1));
    lastInboxKey = "";
    showToast(`Archived ${agent.name}`);
  };

  const moveInbox = (delta: number) => {
    const len = queue().length;
    if (len === 0) return;
    inboxIndex.set((inboxIndex() + delta + len) % len);
    lastInboxKey = "";
    refreshInboxTail();
  };

  const makeBot = (agent: Agent) => {
    const prev = state();
    if (prev.bots.some((b) => b.name === agent.name)) {
      showToast(`${agent.name} is already a Bot`);
      return;
    }
    const bot: Bot = {
      id: `bot-${agent.name}`,
      name: agent.name,
      avatar: agent.kind.slice(0, 2).toUpperCase(),
      kind: agent.kind,
      cwd: agent.cwd,
      pinned: true,
      createdAt: Date.now(),
    };
    state.set({ ...prev, bots: [...prev.bots, bot] });
    persist();
    showToast(`${agent.name} is now a permanent Bot`);
  };

  const removeBot = (id: string) => {
    const prev = state();
    state.set({ ...prev, bots: prev.bots.filter((b) => b.id !== id) });
    persist();
    showToast("Back to an ordinary agent. It keeps running.");
  };

  const togglePin = (id: string) => {
    const prev = state();
    state.set({
      ...prev,
      bots: prev.bots.map((b) => (b.id === id ? { ...b, pinned: !b.pinned } : b)),
    });
    persist();
  };

  const acceptRecapStep = () => {
    const r = recap();
    if (r && r.nextSteps.length > 0) nextStep(r.nextSteps[0]);
  };

  const toggleDemo = () => {
    demo.update((v) => !v);
    lastInboxKey = "";
    if (screen() === "inbox") refreshInboxTail();
  };

  const openSettings = () => settingsOpen.set(true);
  const closeSettings = () => settingsOpen.set(false);

  const clearHistory = () => {
    const prev = state();
    state.set({ ...prev, history: [], archived: [], recaps: {} });
    persist();
    lastInboxKey = "";
    showToast("History cleared");
  };

  const saveState = () => persist();

  const reloadLlmConfig = () => {
    llmConfig.set(
      parseJson<LlmConfig>(One.llmConfig(), {
        provider: "heuristic",
        model: "local-rules",
        baseUrl: "",
        hasKey: false,
        keySource: "none",
        configured: false,
      }),
    );
  };

  const saveLlmConfig = (provider: string, model: string, apiKey: string, baseUrl: string) => {
    const res = parseJson<{ ok: boolean; config?: LlmConfig; error?: string }>(
      One.setLlmConfig(provider, model, apiKey, baseUrl),
      { ok: false, error: "bad response" },
    );
    if (!res.ok || !res.config) {
      showToast(`Could not save AI settings: ${res.error ?? "unknown error"}`);
      return;
    }
    llmConfig.set(res.config);
    showToast(
      res.config.configured
        ? `AI provider saved: ${res.config.provider} · ${res.config.model}`
        : "AI provider saved: local heuristic",
    );
  };

  const regenerateRecaps = () => {
    const prev = state();
    state.set({ ...prev, recaps: {} });
    persist();
    lastInboxKey = "";
    recap.set(null);
    if (screen() === "inbox") refreshInboxTail();
    else if (selected()) refreshDetail(selected()!, false);
    showToast("Recaps cleared — rebuilding on next update");
  };

  const routerContext = (): string => {
    const list = allAgents().slice(0, 8);
    const agentsPayload: Array<{ name: string; kind: string; status: string; cwd: string; tail: string }> = [];
    for (const agent of list) {
      let text = "";
      if (agent.name.startsWith("demo-")) {
        text = DEMO_TAIL[agent.name] ?? "";
      } else {
        const read = parseJson<{ ok: boolean; text?: string }>(One.readPane(agent.paneId, 50), { ok: false });
        text = read.ok ? read.text ?? "" : "";
      }
      agentsPayload.push({
        name: agent.name,
        kind: agent.kind,
        status: agent.status,
        cwd: agent.cwd,
        tail: cleanTail(text, 7).slice(0, 900),
      });
    }
    return JSON.stringify({ agents: agentsPayload, pointAt: pointPath() ?? "" });
  };

  const openRouter = () => {
    routerError.set(null);
    routerResult.set(null);
    routerOpen.set(true);
  };

  const closeRouter = () => {
    routerOpen.set(false);
  };

  const runRoute = () => {
    const text = routerDraft().trim();
    if (!text) {
      routerError.set("Describe what you want to do first.");
      return;
    }
    if (routerBusy()) return;
    routerBusy.set(true);
    routerError.set(null);
    routerResult.set(null);
    const context = routerContext();
    One.routeIntent(text, context)
      .then((raw) => {
        const res = parseJson<RouteDecision>(raw, {
          ok: false,
          action: "ignore",
          target: "",
          prompt: "",
          reason: "",
          confidence: 0,
        });
        if (!res.ok || !res.action) {
          routerError.set("Router failed to return a decision");
          routerBusy.set(false);
          return;
        }
        routerResult.set(res);
        routerBusy.set(false);
      })
      .catch((error: unknown) => {
        routerError.set(String(error));
        routerBusy.set(false);
      });
  };

  const dispatchRoute = () => {
    const decision = routerResult();
    if (!decision) return;
    const prompt = (decision.prompt || routerDraft()).trim();
    if (decision.action === "ignore") {
      closeRouter();
      showToast(`Ignored: ${decision.reason || "not actionable"}`);
      return;
    }
    if (decision.action === "send") {
      const agent = agents().find((a) => a.name === decision.target);
      if (!agent) {
        routerError.set(`Target agent "${decision.target}" is no longer available`);
        return;
      }
      closeRouter();
      const archiveKey = screen() === "inbox" ? inboxKey(agent) : undefined;
      queueSend(agent, "prompt", prompt, "routed request", archiveKey);
      return;
    }
    if (decision.action === "new_agent") {
      const free = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.freePane(), { ok: false });
      if (!free.ok || !free.paneId) {
        routerError.set(free.error ?? "No free herdr pane is available");
        return;
      }
      const kind = decision.suggestedKind || "claude";
      const name = `one-${Date.now().toString(36).slice(-4)}`;
      const started = parseJson<{ ok: boolean; error?: string }>(
        One.startAgent(name, kind, free.paneId, "[]"),
        { ok: false },
      );
      if (!started.ok) {
        routerError.set(started.error ?? "Could not start agent");
        return;
      }
      closeRouter();
      refresh(true);
      const agent = agents().find((a) => a.name === name);
      showToast(`Started ${name} (${kind})`);
      if (agent && prompt) {
        queueSend(agent, "prompt", prompt, "routed request", screen() === "inbox" ? inboxKey(agent) : undefined);
      } else {
        draft.set(prompt);
      }
    }
  };

  const platformRefresh = (startHotkey = false) => {
    const raw = startHotkey ? One.startHotkey() : One.platformStatus();
    platform.set(
      parseJson<PlatformInfo>(raw, {
        platform: "",
        isMacos: false,
        accessibility: false,
        screenRecording: false,
        hotkeyRunning: false,
        hotkeyError: null,
        sttCompiled: false,
        stt: null,
      }),
    );
  };

  const openPermission = (kind: string) => {
    const res = parseJson<{ ok: boolean; error?: string }>(One.openPermissionSettings(kind), { ok: false });
    if (!res.ok) showToast(res.error ?? "Could not open System Settings");
  };

  const prepareSpeech = () => {
    voiceError.set(null);
    One.sttPrepare()
      .then((raw) => {
        const res = parseJson<SpeechStatus & { ok?: boolean; error?: string }>(raw, { ok: false });
        if (!res.ok) {
          voiceError.set(res.error ?? "Could not prepare local STT helper");
          return;
        }
        platform.update((p) => ({
          ...p,
          sttCompiled: true,
          sttHelper: res.helper ?? p.sttHelper,
          stt: res,
        }));
        showToast(`STT helper ready · mic ${res.microphone ?? "?"} · speech ${res.speech ?? "?"}`);
      })
      .catch((error: unknown) => voiceError.set(String(error)));
  };

  const captureRegion = () => {
    if (captureBusy()) return;
    voiceError.set(null);
    captureBusy.set(true);
    One.captureRegion()
      .then((raw) => {
        const res = parseJson<{ ok: boolean; path?: string; error?: string; code?: string }>(raw, { ok: false });
        captureBusy.set(false);
        if (!res.ok || !res.path) {
          voiceError.set(res.error ?? "Point at it capture failed");
          platformRefresh(false);
          return;
        }
        pointPath.set(res.path);
        if (!routerDraft().trim()) routerDraft.set("Look at the attached screenshot and fix it");
        openRouter();
        showToast("Point at it captured — type or speak your intent");
      })
      .catch((error: unknown) => {
        captureBusy.set(false);
        voiceError.set(String(error));
      });
  };

  const speechListen = () => {
    if (speechBusy()) return;
    voiceError.set(null);
    speechBusy.set(true);
    One.speechListen(5)
      .then((raw) => {
        const res = parseJson<{ ok: boolean; text?: string; error?: string; microphone?: string; speech?: string }>(raw, { ok: false });
        speechBusy.set(false);
        if (res.microphone || res.speech) {
          platform.update((p) => ({
            ...p,
            stt: { ...(p.stt ?? {}), ok: res.ok, microphone: res.microphone, speech: res.speech, error: res.error ?? null },
          }));
        }
        if (res.ok && (res.text ?? "").trim()) {
          const text = (res.text ?? "").trim();
          routerDraft.update((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
          openRouter();
          showToast(`Voice transcribed locally: “${text}”`);
        } else {
          voiceError.set(res.error ?? "No speech was recognized");
        }
      })
      .catch((error: unknown) => {
        speechBusy.set(false);
        voiceError.set(String(error));
      });
  };

  const clearPoint = () => pointPath.set(null);

  const loadRemote = () => {
    remote.set(
      parseJson<RemoteInfo>(One.remoteInfo(), {
        ok: false,
        error: "bad remote response",
      }),
    );
  };

  const pairDemoDevice = (name: string) => {
    if (remoteBusy()) return;
    remoteBusy.set(true);
    const res = parseJson<{ ok: boolean; name?: string; code?: string; deviceId?: string; error?: string }>(
      One.remotePairDemo(name),
      { ok: false },
    );
    remoteBusy.set(false);
    if (!res.ok) {
      remoteResult.set({ ok: false, title: "Pairing failed", detail: res.error ?? "unknown error" });
      return;
    }
    remoteResult.set({
      ok: true,
      title: `Paired ${res.name ?? name}`,
      detail: `16-digit code ${res.code ?? ""} · device ${res.deviceId ?? ""} · content key wrapped & trust certificate signed`,
    });
    showToast(`${res.name ?? name} paired · code ${res.code ?? ""}`);
    loadRemote();
  };

  const removeRemoteDevice = (deviceId: string) => {
    if (remoteBusy()) return;
    remoteBusy.set(true);
    const res = parseJson<{
      ok: boolean;
      keyId?: string;
      keyVersion?: number;
      approvedCount?: number;
      rotated?: boolean;
      error?: string;
    }>(One.remoteRemoveDevice(deviceId), { ok: false });
    remoteBusy.set(false);
    if (!res.ok) {
      remoteResult.set({ ok: false, title: "Remove failed", detail: res.error ?? "unknown error" });
      return;
    }
    remoteResult.set({
      ok: true,
      title: "Device removed · content key rotated",
      detail: `New ${res.keyId ?? ""} · version ${res.keyVersion ?? "?"} · ${res.approvedCount ?? 0} approved device(s) re-wrapped`,
    });
    showToast("Device removed · AES-256-GCM content key rotated");
    loadRemote();
  };

  const demoE2ee = (deviceId: string) => {
    const res = parseJson<{
      ok: boolean;
      roundTrip?: boolean;
      keyId?: string;
      keyVersion?: number;
      ciphertextBytes?: number;
      cipherPreview?: string;
      error?: string;
    }>(One.remoteDemoE2ee(deviceId, "Allow npm install stripe? 1 Yes"), { ok: false });
    if (!res.ok) {
      remoteResult.set({ ok: false, title: "E2EE roundtrip failed", detail: res.error ?? "unknown error" });
      return;
    }
    remoteResult.set({
      ok: res.roundTrip === true,
      title: `E2EE roundtrip · ${res.roundTrip ? "passed" : "mismatch"}`,
      detail: `${res.keyId ?? ""} v${res.keyVersion ?? "?"} · AES-256-GCM both ways · ${res.ciphertextBytes ?? 0} ciphertext bytes · preview ${res.cipherPreview ?? ""}`,
    });
  };

  const testRemoteCommand = (deviceId: string) => {
    const res = parseJson<{
      ok: boolean;
      commandId?: string;
      verified?: boolean;
      signatureVerified?: boolean;
      replayRejected?: boolean;
      payload?: string;
      error?: string;
    }>(One.remoteTestCommand(deviceId, JSON.stringify({ action: "echo", payload: "remote ping from One" })), { ok: false });
    if (!res.ok) {
      remoteResult.set({ ok: false, title: "Command verification failed", detail: res.error ?? "unknown error" });
      return;
    }
    remoteResult.set({
      ok: res.verified === true && res.signatureVerified === true && res.replayRejected === true,
      title: "Signed command verified",
      detail: `${res.commandId ?? ""} · Ed25519 signature ok · timestamp ok · replay rejected · decrypted payload ${res.payload ?? ""}`,
    });
  };

  const openAgents = () => {
    screen.set("agents");
  };

  const openMachines = () => {
    screen.set("machines");
  };

  const openMemory = () => {
    loadMemory();
    screen.set("memory");
  };

  const toggleSidebar = () => sidebarOpen.update((v) => !v);

  const loadMemory = () => {
    const res = parseJson<{ ok: boolean; path?: string; text?: string; error?: string }>(
      One.memoryLoad(),
      { ok: false },
    );
    if (res.ok) {
      memoryPath.set(res.path ?? "");
      memoryText.set(res.text ?? "");
      memoryDirty.set(false);
    } else {
      showToast(res.error ?? "Could not load One Memory");
    }
  };

  const saveMemory = () => {
    const res = parseJson<{ ok: boolean; path?: string; bytes?: number; error?: string }>(
      One.memorySave(memoryText()),
      { ok: false },
    );
    if (!res.ok) {
      showToast(`Could not save memory: ${res.error ?? "unknown error"}`);
      return;
    }
    memoryDirty.set(false);
    showToast(`One Memory saved · ${res.bytes ?? 0} bytes`);
  };

  const syncMemoryAgents = () => {
    const list = allAgents();
    const groups = new Map<string, Agent[]>();
    for (const agent of list) {
      const key = `${projectName(agent.cwd)}|${agent.cwd}`;
      const rows = groups.get(key) ?? [];
      rows.push(agent);
      groups.set(key, rows);
    }
    const lines: string[] = [
      "## Agent map",
      "_Auto-generated from live agents; do not edit._",
      "",
      `_Updated ${new Date().toISOString().slice(0, 16).replace("T", " ")}; projects and agents newest first._`,
      "",
    ];
    for (const [key, rows] of Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
      const [project, cwd] = key.split("|");
      lines.push(`### ${project}: ${cwd}`);
      for (const agent of rows) {
        const recap = groupRecap(agent);
        const title = threadTitle(agent, recap);
        const detail = recap?.summary ? `: ${recap.summary}` : "";
        lines.push(`- \`${agent.name}\` (${agent.kind}): ${title}${detail} · ${agent.status}`);
      }
      lines.push("");
    }
    if (list.length === 0) lines.push("_No agents synced yet._", "");
    const current = memoryText();
    const idx = current.indexOf("## Agent map");
    const next = idx >= 0 ? current.slice(0, idx) + lines.join("\n") : `${current.trimEnd()}\n\n${lines.join("\n")}`;
    memoryText.set(next);
    memoryDirty.set(true);
    showToast(`Agent map synced · ${list.length} agent${list.length === 1 ? "" : "s"}`);
  };

  const toggleSound = () => {
    const prev = state();
    const next = { ...prev, settings: { ...prev.settings, soundEnabled: !prev.settings.soundEnabled } };
    state.set(next);
    persist();
  };

  const start = () => {
    if (started) return;
    started = true;
    const loaded = parseJson<unknown>(One.loadState(), defaultState());
    state.set(normalizeState(loaded));
    reloadLlmConfig();
    info.set(
      parseJson<AppInfo>(One.info(), {
        socket: "",
        socketExists: false,
        statePath: "",
        configDir: "",
        home: "",
        platform: "",
        arch: "",
      }),
    );
    platformRefresh(true);
    loadRemote();
    loadMemory();
    refresh(true);
    if (screen() === "inbox") refreshInboxTail();
    interval = setInterval(() => refresh(false), 1400);
    platformInterval = setInterval(() => {
      const raw = One.pollPlatformEvents();
      const res = parseJson<{ ok: boolean; events?: string[] }>(raw, { ok: false });
      const events = res.events ?? [];
      for (const event of events) {
        if (event === "hotkey_double_option") {
          openRouter();
          showToast("Router opened by double ⌥");
        }
      }
      platformTick += 1;
      if (platformTick % 6 === 0) platformRefresh(false);
    }, 500);
  };

  const stop = () => {
    if (interval !== undefined) clearInterval(interval);
    if (platformInterval !== undefined) clearInterval(platformInterval);
    interval = undefined;
    platformInterval = undefined;
    started = false;
  };

  return {
    snap,
    state,
    info,
    screen,
    selected,
    view,
    inboxIndex,
    messages,
    terminal,
    tail,
    options,
    recap,
    draft,
    pending,
    shellConfirm,
    toast,
    settingsOpen,
    demo,
    loadingChat,
    chatSource,
    sidebarOpen,
    memoryText,
    memoryPath,
    memoryDirty,
    llmConfig,
    aiBusy,
    routerOpen,
    routerDraft,
    routerResult,
    routerBusy,
    routerError,
    platform,
    remote,
    remoteBusy,
    remoteResult,
    pointPath,
    captureBusy,
    speechBusy,
    voiceError,
    agents,
    allAgents,
    queue,
    bots,
    recapFor,
    blockedCount,
    start,
    stop,
    refresh,
    selectAgent,
    backToInbox,
    setView,
    queueSend,
    flushPending,
    cancelPending,
    quickReply,
    sendDraft,
    confirmShellSend,
    cancelShellSend,
    focusAgent,
    nextStep,
    archiveCurrent,
    moveInbox,
    makeBot,
    removeBot,
    togglePin,
    acceptRecapStep,
    showToast,
    toggleDemo,
    openSettings,
    closeSettings,
    clearHistory,
    saveState,
    saveLlmConfig,
    regenerateRecaps,
    openRouter,
    closeRouter,
    runRoute,
    dispatchRoute,
    platformRefresh,
    openPermission,
    captureRegion,
    speechListen,
    prepareSpeech,
    clearPoint,
    loadRemote,
    pairDemoDevice,
    removeRemoteDevice,
    demoE2ee,
    testRemoteCommand,
    openAgents,
    openMachines,
    openMemory,
    toggleSidebar,
    loadMemory,
    saveMemory,
    syncMemoryAgents,
    toggleSound,
  };
}
