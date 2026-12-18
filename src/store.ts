// One's client state: live herdr snapshot polling, inbox queue, 1.5s undo
// buffer, bots, local-session chat, terminal reads and recaps.
import { Notifications, Picker, signal, type Signal } from "nsh";
import { asDisplayStyle, setDisplayStyle, type DisplayStyle } from "./theme";
import { One } from "ons-native";
import {
  argMatches,
  clampComposerIndex,
  commandMatches,
  completeArg,
  completeCommand,
  completeMention,
  composerMode,
  fileMatches,
  isInteractiveSlashCommand,
  slashCommandName,
  slashCommandRequiresArg,
} from "./composer";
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
  readScreen,
  threadTitle,
  type Agent,
  type AgentStatus,
  type AppInfo,
  type Bot,
  type ChatCommand,
  type ChatControls,
  type ChatMessage,
  type ChatMeta,
  type HistoryEntry,
  type LlmConfig,
  type MediaImage,
  type OutgoingAttachment,
  type PendingSend,
  type PlatformInfo,
  type RemoteInfo,
  type RemoteResult,
  type PersistedState,
  type QuickOption,
  type RawAgent,
  type RelayHost,
  type Recap,
  type RouteDecision,
  type SnapshotEnvelope,
  type SpeechStatus,
  type TimelinePrompt,
} from "./model";

const LOCAL_RELAY_SOURCE = "__local__";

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
    {
      role: "user",
      text: "Add Stripe checkout with the payment link flow.",
      images: [
        {
          src: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPSczMjAnIGhlaWdodD0nMTgwJz48cmVjdCB3aWR0aD0nMzIwJyBoZWlnaHQ9JzE4MCcgcng9JzEyJyBmaWxsPScjMjMyMzI2Jy8+PHJlY3QgeD0nMjQnIHk9JzI0JyB3aWR0aD0nMjcyJyBoZWlnaHQ9JzEzMicgcng9JzgnIGZpbGw9JyMyRTJFMzMnIHN0cm9rZT0nIzU1NTU1RScvPjx0ZXh0IHg9JzE2MCcgeT0nOTYnIGZvbnQtZmFtaWx5PSdBcmlhbCcgZm9udC1zaXplPScxOCcgZmlsbD0nI0VERURGMCcgdGV4dC1hbmNob3I9J21pZGRsZSc+U3RyaXBlIENoZWNrb3V0PC90ZXh0Pjwvc3ZnPg==",
          name: "checkout-preview.svg",
          mime: "image/svg+xml",
          w: 320,
          h: 180,
        },
      ],
    },
    {
      role: "assistant",
      text: "I'll add the stripe dependency and create a checkout route. I need approval to run npm install stripe first.",
      blocks: [
        { kind: "thinking", text: "Check package.json first, then add the dependency and wire the checkout route." },
        { kind: "text", text: "I'll add the stripe dependency and create a checkout route. I need approval to run npm install stripe first." },
        {
          kind: "tool",
          name: "Read",
          title: "Read package.json",
          detail: "/Users/you/code/stripe-checkout/package.json",
          result: "{\n  \"dependencies\": {\n    \"next\": \"15.0.0\"\n  }\n}",
          pending: false,
        },
        {
          kind: "tool",
          name: "Edit",
          title: "Edited package.json",
          detail: "/Users/you/code/stripe-checkout/package.json",
          body: "- \"next\": \"15.0.0\"\n+ \"next\": \"15.0.0\",\n+ \"stripe\": \"^18.0.0\"",
          result: "Applied 1 edit",
          pending: false,
          file: {
            path: "/Users/you/code/stripe-checkout/package.json",
            name: "package.json",
            kind: "code",
            lang: "json",
            lines: 4,
            diff: "- \"next\": \"15.0.0\"\n+ \"next\": \"15.0.0\",\n+ \"stripe\": \"^18.0.0\"",
          },
        },
      ],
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

const DEMO_COMMANDS: ChatCommand[] = [
  { name: "model", description: "Choose the model", args: "[model]", source: "built-in", kind: "builtin" },
  { name: "effort", description: "Set the reasoning effort", args: "[low|medium|high|xhigh|max|auto]", source: "built-in", kind: "builtin" },
  { name: "compact", description: "Summarise the conversation to free context", args: "[instructions]", source: "built-in", kind: "builtin" },
  { name: "clear", description: "Start a new conversation", args: "", source: "built-in", kind: "builtin" },
  { name: "context", description: "Show what fills the context", args: "", source: "built-in", kind: "builtin" },
  { name: "cost", description: "Show this session's cost", args: "", source: "built-in", kind: "builtin" },
  { name: "status", description: "Show version, model and account", args: "", source: "built-in", kind: "builtin" },
  { name: "review", description: "Review a pull request", args: "[PR]", source: "built-in", kind: "builtin" },
  { name: "add-dir", description: "Add a working directory", args: "<path>", source: "built-in", kind: "builtin" },
  { name: "deploy", description: "Deploy the current checkout to staging", args: "[environment]", source: "project", kind: "command" },
];

const DEMO_FILES = [
  "src/App.tsx",
  "src/components/CheckoutButton.tsx",
  "src/routes/checkout.ts",
  "src/lib/stripe.ts",
  "package.json",
  "README.md",
];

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
    settings: {
      routerModel: "",
      recapModel: "",
      soundEnabled: true,
      relayUrl: "",
      relayToken: "",
      relayHostId: "",
      publishEnabled: false,
      publishHostId: "",
      publishName: "",
      edgeX: undefined,
      edgeY: undefined,
      displayStyle: "default",
      notificationsEnabled: true,
    },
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
      relayUrl: value.settings?.relayUrl ?? "",
      relayToken: value.settings?.relayToken ?? "",
      relayHostId: value.settings?.relayHostId ?? "",
      publishEnabled: value.settings?.publishEnabled === true,
      publishHostId: value.settings?.publishHostId ?? "",
      publishName: value.settings?.publishName ?? "",
      edgeX: typeof value.settings?.edgeX === "number" ? value.settings.edgeX : undefined,
      edgeY: typeof value.settings?.edgeY === "number" ? value.settings.edgeY : undefined,
      displayStyle: asDisplayStyle(value.settings?.displayStyle),
      notificationsEnabled: value.settings?.notificationsEnabled !== false,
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
  terminalAnsi: Signal<string>;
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
  chatMeta: Signal<ChatMeta | null>;
  chatContext: Signal<number>;
  chatControls: Signal<ChatControls | null>;
  chatCommands: Signal<ChatCommand[]>;
  chatFiles: Signal<string[]>;
  chatCommandsLoading: Signal<boolean>;
  chatFilesLoading: Signal<boolean>;
  chatTotal: Signal<number>;
  chatCache: Signal<string>;
  chatFull: Signal<boolean>;
  mediaUrls: Signal<Record<string, string>>;
  mediaErrors: Signal<Record<string, boolean>>;
  timelineOpen: Signal<boolean>;
  timeline: Signal<TimelinePrompt[]>;
  timelineContext: Signal<number>;
  timelineLoading: Signal<boolean>;
  timelineError: Signal<string | null>;
  timelineCache: Signal<string>;
  composerIndex: Signal<number>;
  composerDismissed: Signal<boolean>;
  setComposerInput: (value: string) => void;
  setComposerIndex: (index: number) => void;
  dismissComposer: () => void;
  acceptComposer: () => boolean;
  loadFullSession: () => void;
  collapseSession: () => void;
  mediaSrc: (src: string, path?: string) => string;
  mediaFailed: (src: string, path?: string) => boolean;
  resolveMediaPaths: (paths: string[]) => void;
  openTimeline: () => void;
  closeTimeline: () => void;
  toggleTimeline: () => void;
  refreshTimeline: () => void;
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
  routerFolder: Signal<string>;
  routerFolderPath: Signal<string>;
  routerFolderParent: Signal<string | null>;
  routerFolders: Signal<Array<{ name: string; path: string }>>;
  routerFolderLoading: Signal<boolean>;
  browseRouterFolder: (path?: string) => void;
  platform: Signal<PlatformInfo>;
  pointPath: Signal<string | null>;
  captureBusy: Signal<boolean>;
  speechBusy: Signal<boolean>;
  voiceError: Signal<string | null>;
  remote: Signal<RemoteInfo>;
  remoteBusy: Signal<boolean>;
  remoteResult: Signal<RemoteResult | null>;
  relayUrl: Signal<string>;
  relayToken: Signal<string>;
  relayHosts: Signal<RelayHost[]>;
  relayHostId: Signal<string | null>;
  relayState: Signal<"off" | "connecting" | "on" | "error">;
  relayError: Signal<string | null>;
  publishState: Signal<"off" | "connecting" | "on" | "error">;
  publishError: Signal<string | null>;
  publishHostId: Signal<string>;
  publishName: Signal<string>;
  edgeAlert: Signal<{ id: number; agent: string; status: AgentStatus; at: number } | null>;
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
  queueSend: (agent: Agent | null, kind: "keys" | "prompt", value: string, label: string, inboxKey?: string, attachments?: OutgoingAttachment[]) => void;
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
  wakeBot: (bot: Bot) => void;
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
  draftAttachments: Signal<OutgoingAttachment[]>;
  attachmentBusy: Signal<boolean>;
  addDraftFiles: (items: Array<{ file: File | null; name: string; type: string; size: number; status?: string }>) => void;
  addDraftUris: (uris: string[]) => void;
  pickAttachments: () => void;
  removeDraftAttachment: (id: string) => void;
  clearDraftAttachments: () => void;
  notificationPermission: Signal<string>;
  refreshNotificationPermission: () => void;
  requestNotificationPermission: () => void;
  toggleNotifications: () => void;
  killConfirm: Signal<Agent | null>;
  stoppingAgent: Signal<string | null>;
  stopAgent: (agent: Agent) => void;
  requestKillAgent: (agent: Agent) => void;
  cancelKillAgent: () => void;
  confirmKillAgent: () => void;
  connectRelay: (url?: string, token?: string) => void;
  disconnectRelay: () => void;
  selectRelayHost: (hostId: string) => void;
  startPublish: () => void;
  stopPublish: () => void;
  togglePublish: () => void;
  setEdgePosition: (x: number, y: number) => void;
  setDisplayStyle: (style: DisplayStyle) => void;
  ensureChatExtras: (agent: Agent) => void;
  sendChatControl: (command: string) => void;
  sendTerminalKey: (key: string) => void;
  cycleChatMode: (label: string) => void;
}

function collectMediaPaths(messages: ChatMessage[]): string[] {
  const paths: string[] = [];
  const add = (img?: MediaImage | null) => {
    if (!img) return;
    const p = img.path || (img.src.startsWith("file://") ? img.src.slice(7) : "");
    if (p && !p.startsWith("data:") && !p.startsWith("http")) paths.push(p);
  };
  for (const m of messages) {
    for (const img of m.images ?? []) add(img);
    for (const f of m.files ?? []) add(f.image);
    for (const b of m.blocks ?? []) {
      if (b.kind !== "tool") continue;
      add(b.file?.image);
      for (const img of b.images ?? []) add(img);
    }
  }
  return [...new Set(paths)];
}

const DEMO_TIMELINE: Record<string, TimelinePrompt[]> = {
  "demo-claude": [
    {
      at: "2026-12-17T10:12:00Z",
      done: "2026-12-17T10:14:20Z",
      text: "Add Stripe checkout with the payment link flow.",
      reply: "I'll add the stripe dependency and create a checkout route. I need approval to run npm install stripe first.",
      edits: ["/Users/you/code/stripe-checkout/package.json"],
      cmds: 1,
      tools: 2,
      tokens: 1280,
    },
  ],
  "demo-codex": [
    {
      at: "2026-12-17T09:40:00Z",
      done: "2026-12-17T09:44:05Z",
      text: "Make the list renderer faster.",
      reply: "Done. Memoized the row component and flattened the nested lists. Latency dropped from 2,400 ms to 310 ms (−87%). All 42 tests pass.",
      edits: ["/Users/you/code/perf-refactor/src/ListView.tsx", "/Users/you/code/perf-refactor/src/rows.ts"],
      cmds: 2,
      tools: 5,
      tokens: 4210,
    },
  ],
  "demo-opencode": [
    {
      at: "2026-12-17T10:30:00Z",
      done: null,
      text: "Audit the gateway router for missing auth checks.",
      reply: "Reading the router and tracing middleware order…",
      edits: [],
      cmds: 0,
      tools: 1,
      tokens: 380,
    },
  ],
};

export function createStore(): OneStore {
  const snap = signal<SnapshotEnvelope | null>(null);
  const localSnap = signal<SnapshotEnvelope | null>(null);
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
  const terminalAnsi = signal<string>("");
  const tail = signal<string>("");
  const options = signal<QuickOption[]>([]);
  const recap = signal<Recap | null>(null);
  const draft = signal<string>("");
  const draftAttachments = signal<OutgoingAttachment[]>([]);
  const attachmentBusy = signal(false);
  const notificationPermission = signal<string>("default");
  const killConfirm = signal<Agent | null>(null);
  const stoppingAgent = signal<string | null>(null);
  const pending = signal<PendingSend | null>(null);
  const shellConfirm = signal<{ agent: Agent; text: string; inboxKey?: string } | null>(null);
  const toast = signal<string | null>(null);
  const settingsOpen = signal(false);
  const demo = signal(false);
  const loadingChat = signal(false);
  const chatSource = signal("");
  const chatMeta = signal<ChatMeta | null>(null);
  const chatContext = signal(0);
  const chatControls = signal<ChatControls | null>(null);
  const chatCommands = signal<ChatCommand[]>([]);
  const chatFiles = signal<string[]>([]);
  const chatCommandsLoading = signal(false);
  const chatFilesLoading = signal(false);
  const chatTotal = signal(0);
  const chatCache = signal("");
  const chatFull = signal(false);
  const mediaUrls = signal<Record<string, string>>({});
  const mediaErrors = signal<Record<string, boolean>>({});
  const timelineOpen = signal(false);
  const timeline = signal<TimelinePrompt[]>([]);
  const timelineContext = signal(0);
  const timelineLoading = signal(false);
  const timelineError = signal<string | null>(null);
  const timelineCache = signal("");
  const composerIndex = signal(0);
  const composerDismissed = signal(false);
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
  const routerFolder = signal<string>("");
  const routerFolderPath = signal<string>("");
  const routerFolderParent = signal<string | null>(null);
  const routerFolders = signal<Array<{ name: string; path: string }>>([]);
  const routerFolderLoading = signal(false);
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
  const relayUrl = signal("");
  const relayToken = signal("");
  const relayHosts = signal<RelayHost[]>([]);
  const relayHostId = signal<string | null>(null);
  const relayState = signal<"off" | "connecting" | "on" | "error">("off");
  const relayError = signal<string | null>(null);
  const publishState = signal<"off" | "connecting" | "on" | "error">("off");
  const publishError = signal<string | null>(null);
  const publishHostId = signal("this-device");
  const publishName = signal("This Device");
  const edgeAlert = signal<{ id: number; agent: string; status: AgentStatus; at: number } | null>(null);
  let edgeAlertSeq = 0;

  let interval: number | undefined;
  let platformInterval: number | undefined;
  let relaySocket: WebSocket | null = null;
  let relayAutoReconnect = false;
  let relayReconnectTimer: number | undefined;
  let relaySeq = 0;
  let publishSocket: WebSocket | null = null;
  let publishAutoReconnect = false;
  let publishReconnectTimer: number | undefined;
  let publishStatusTimer: number | undefined;
  const relayPending = new Map<string, (msg: any) => void>();
  const relayActive = () => relayState() === "on";
  let platformTick = 0;
  let toastTimer: number | undefined;
  let pendingTimer: number | undefined;
  let pendingId = 0;
  let started = false;
  let lastInboxKey = "";
  let chatExtrasKey = "";
  let chatTick = 0;
  let timelineTick = 0;
  let timelineKey = "";
  const inflightMedia = new Set<string>();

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

  const readLocalEnvelope = (force = false): SnapshotEnvelope => {
    const text = force ? One.refresh() : One.snapshot();
    return parseJson<SnapshotEnvelope>(text, { ok: false, connected: false, error: "bad snapshot" });
  };

  const localEnvelope = (force = false): SnapshotEnvelope => {
    const parsed = readLocalEnvelope(force);
    localSnap.set(parsed);
    return parsed;
  };

  const localSnapshot = (force = false): any => {
    const env = localEnvelope(force) as any;
    return env?.snapshot ?? env ?? null;
  };

  const localAgents = (force = false): Agent[] => normalizeAgents(localEnvelope(force));

  const showLocalSource = (): boolean => {
    if (!relayActive()) return true;
    const id = relayHostId();
    if (!id || id === LOCAL_RELAY_SOURCE) return true;
    return !relayHosts().some((h) => h.hostId === id);
  };

  const remoteMode = (): boolean => relayActive() && !showLocalSource();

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

  const recapNeedsRefresh = (value: Recap | null | undefined): boolean => {
    if (!value) return false;
    const raw = [
      value.title ?? "",
      value.summary ?? "",
      ...(value.items ?? []).map((item) => item.text ?? ""),
    ].join(" ");
    return /[▐▛█▜▌▝▘▖▗▚▞▙▟]|Claude Code v\d|API Usage Billing|routing group/.test(raw);
  };

  const groupRecap = (agent: Agent): Recap | null => {
    const saved = state().recaps[agent.name];
    if (saved && !recapNeedsRefresh(saved)) return saved;
    return agent.name.startsWith("demo-") ? DEMO_RECAPS[agent.name] ?? null : null;
  };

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
    if (saved && !recapNeedsRefresh(saved)) return saved;
    if (agent.name.startsWith("demo-")) return DEMO_RECAPS[agent.name] ?? null;
    const list = queue();
    const top = list[Math.min(inboxIndex(), Math.max(0, list.length - 1))];
    if (top && top.name === agent.name) return recap();
    return null;
  };

  const blockedCount = (): number => queue().filter((a) => a.status === "blocked").length;

  const applyEnvelope = (text: string) => {
    const parsed = parseJson<SnapshotEnvelope>(text, { ok: false, connected: false, error: "bad snapshot" });
    localSnap.set(parsed);
    if (!showLocalSource()) return;
    snap.set(parsed);
    observeAgentStatus(normalizeAgents(parsed), "local");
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
    const local = localEnvelope(force);
    if (relayActive() && remoteMode()) {
      if (screen() === "agent" && selected()) {
        if (timelineOpen()) {
          timelineTick += 1;
          if (timelineTick % 4 === 0) refreshTimeline();
        }
        if (view() === "chat" && !loadingChat()) {
          chatTick += 1;
          if (chatTick % 2 === 0) refreshDetail(selected()!, true);
        }
      }
      return;
    }
    if (showLocalSource()) snap.set(local);
    const name = selected();
    if (screen() === "agent" && name) {
      chatTick += 1;
      const includeMessages = view() === "chat" && !loadingChat();
      refreshDetail(name, includeMessages);
      if (timelineOpen()) {
        timelineTick += 1;
        if (timelineTick % 2 === 0) refreshTimeline();
      }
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
    if (remoteMode()) {
      if (lastInboxKey === inboxKey(top) && tail()) return;
      lastInboxKey = inboxKey(top);
      sendRelayCommand({ action: "read", agent: top.name, lines: 120 }, (msg) => {
        if (!msg.ok) return;
        const text = msg.result?.text ?? "";
        tail.set(text);
        options.set(top.status === "blocked" ? parseOptions(text) : []);
        if (top.status === "done") {
          const saved = state().recaps[top.name];
          if (saved && !recapNeedsRefresh(saved)) recap.set(saved);
          else if (text) buildRecap(top, text);
        } else if (top.status === "blocked") {
          const saved = state().recaps[top.name];
          recap.set(saved && !recapNeedsRefresh(saved) ? saved : null);
        }
      });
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
      if (saved && !recapNeedsRefresh(saved)) recap.set(saved);
      else buildRecap(top, text);
    } else if (top.status === "blocked") {
      const saved = state().recaps[top.name];
      recap.set(saved && !recapNeedsRefresh(saved) ? saved : null);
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
    // Prefer the last assistant reply from the session file over raw terminal
    // output, which can include welcome banners, ASCII logos and status chrome.
    let sourceText = text;
    if (!remoteMode() && !agent.name.startsWith("demo-")) {
      const session = parseJson<{ ok: boolean; messages?: ChatMessage[] }>(
        One.session(agent.kind, agent.sessionId, agent.cwd, 20),
        { ok: false, messages: [] },
      );
      if (session.ok) {
        const list = session.messages ?? [];
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].role === "assistant" && (list[i].text ?? "").trim()) {
            sourceText = list[i].text.trim();
            break;
          }
        }
      }
    }
    const result = parseJson<Recap>(
      One.recap(agent.kind, agent.cwd, sourceText),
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
    terminalAnsi.set(DEMO_TAIL[agent.name] ?? "");
    tail.set(DEMO_TAIL[agent.name] ?? "");
    options.set(agent.status === "blocked" ? parseOptions(DEMO_TAIL[agent.name] ?? "") : []);
    recap.set(state().recaps[agent.name] ?? DEMO_RECAPS[agent.name] ?? null);
    chatSource.set("demo session file");
    chatMeta.set({
      model: "Opus 5.5",
      effort: "high",
      mode: "Manual",
      branch: "main",
      cwd: agent.cwd,
      context: 18400,
    });
    chatContext.set(18400);
    chatControls.set({
      model: {
        send: "/model {}",
        options: [
          { value: "default", label: "Default (recommended)", description: "Best for everyday, complex tasks", more: false },
          { value: "opus", label: "Opus 5.5", description: "Best for everyday, complex tasks", more: false },
          { value: "sonnet", label: "Sonnet 4.5", description: "Efficient for routine tasks", more: false },
          { value: "haiku", label: "Haiku 4.5", description: "Fastest for quick answers", more: false },
        ],
      },
      effort: {
        send: "/effort {}",
        options: [
          { value: "low", label: "Low" },
          { value: "medium", label: "Medium" },
          { value: "high", label: "High" },
          { value: "xhigh", label: "Extra high" },
          { value: "max", label: "Max" },
        ],
      },
      mode: {
        keys: ["shift+tab"],
        options: [
          { value: "manual", label: "Manual" },
          { value: "acceptEdits", label: "Accept edits" },
          { value: "plan", label: "Plan" },
          { value: "auto", label: "Auto" },
        ],
      },
    });
    chatCommands.set(DEMO_COMMANDS);
    chatFiles.set(DEMO_FILES);
    chatCommandsLoading.set(false);
    chatFilesLoading.set(false);
    chatTotal.set(messages().length);
    chatCache.set("demo");
    composerIndex.set(0);
    composerDismissed.set(false);
  };

  const refreshDetail = (name: string, includeMessages: boolean) => {
    const agent = agents().find((a) => a.name === name);
    if (!agent) return;
    if (agent.name.startsWith("demo-")) {
      if (includeMessages) loadDemoDetail(agent);
      return;
    }
    if (remoteMode()) {
      if (includeMessages) {
        loadingChat.set(true);
        sendRelayCommand({ action: "messages", agent: name, limit: chatFull() ? 0 : 120 }, (msg) => {
          loadingChat.set(false);
          if (msg.ok) {
            const result = msg.result || {};
            const list: ChatMessage[] = Array.isArray(result.messages) ? result.messages : [];
            messages.set(list);
            chatMeta.set(result.meta ?? null);
            chatContext.set(typeof result.context === "number" ? result.context : 0);
            chatControls.set(result.controls ?? null);
            chatSource.set(result.path || result.source || "relay session");
            chatTotal.set(typeof result.total === "number" ? result.total : list.length + (typeof result.earlier === "number" ? result.earlier : 0));
            chatCache.set(typeof result.cache === "string" ? result.cache : "");
            resolveMediaPaths(collectMediaPaths(list));
          } else {
            messages.set([]);
            chatMeta.set(null);
            chatContext.set(0);
            chatControls.set(null);
            chatSource.set("");
            chatTotal.set(0);
            chatCache.set("");
          }
        });
      }
      sendRelayCommand({ action: "read", agent: name, lines: 180 }, (msg) => {
        if (!msg.ok) return;
        const text = msg.result?.text ?? "";
        terminal.set(text);
        terminalAnsi.set(typeof msg.result?.ansi === "string" ? msg.result.ansi : text);
        tail.set(text);
        options.set(agent.status === "blocked" ? parseOptions(text) : []);
        if (agent.status === "blocked" || agent.status === "done") {
          const saved = state().recaps[agent.name];
          if (saved && !recapNeedsRefresh(saved)) recap.set(saved);
          else if (text) buildRecap(agent, text);
        } else {
          const saved = state().recaps[agent.name];
          recap.set(saved && !recapNeedsRefresh(saved) ? saved : null);
        }
      });
      return;
    }
    if (includeMessages) {
      loadingChat.set(true);
      const session = parseJson<{
        ok: boolean;
        source?: string;
        path?: string;
        messages?: ChatMessage[];
        meta?: ChatMeta | null;
        controls?: ChatControls | null;
        context?: number;
        total?: number;
        earlier?: number;
        cache?: string;
      }>(
        One.session(agent.sessionKind, agent.sessionId, agent.cwd, chatFull() ? 0 : 120),
        { ok: false, messages: [] },
      );
      const list = session.messages ?? [];
      messages.set(list);
      chatMeta.set(session.meta ?? null);
      chatContext.set(typeof session.context === "number" ? session.context : 0);
      chatControls.set(session.controls ?? null);
      chatSource.set(session.path ?? session.source ?? "");
      chatTotal.set(typeof session.total === "number" ? session.total : list.length + (session.earlier ?? 0));
      chatCache.set(session.cache ?? "");
      resolveMediaPaths(collectMediaPaths(list));
      loadingChat.set(false);
    }
    const pane = parseJson<{ ok: boolean; text?: string; ansi?: string }>(One.readPane(agent.paneId, 180), { ok: false });
    const text = pane.ok ? pane.text ?? "" : "";
    terminal.set(text);
    terminalAnsi.set(pane.ok && typeof pane.ansi === "string" ? pane.ansi : text);
    tail.set(text);
    options.set(agent.status === "blocked" ? parseOptions(text) : []);
    if (agent.status === "blocked" || agent.status === "done") {
      const saved = state().recaps[agent.name];
      if (saved && !recapNeedsRefresh(saved)) {
        recap.set(saved);
      } else if (text) {
        buildRecap(agent, text);
      }
    } else {
      const saved = state().recaps[agent.name];
      recap.set(saved && !recapNeedsRefresh(saved) ? saved : null);
    }
  };

  const selectAgent = (name: string) => {
    selected.set(name);
    screen.set("agent");
    view.set("chat");
    chatFull.set(false);
    chatTick = 0;
    refreshDetail(name, true);
    if (timelineOpen()) refreshTimeline();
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

  const notificationSeen = new Map<string, string>();
  const notificationScope = (): string => (remoteMode() ? (relayHostId() || "remote") : "local");
  const notificationTitle = (agent: Agent): string => threadTitle(agent, state().recaps[agent.name] ?? null);
  const notificationBody = (agent: Agent): string => {
    const saved = state().recaps[agent.name];
    if (saved?.summary) return saved.summary.slice(0, 180);
    if (agent.status === "blocked") return `${agent.kind} is waiting for your answer in ${projectName(agent.cwd)}`;
    return `Finished in ${projectName(agent.cwd)}`;
  };
  const pushBadge = () => {
    const count = queue().filter((a) => a.status === "blocked").length;
    Notifications.setBadge(count).catch(() => {});
  };
  const observeAgentStatus = (list: Agent[], scope: string) => {
    for (const agent of list) {
      if (!agent.name || agent.name.startsWith("demo-")) continue;
      const key = `${scope}:${agent.name}`;
      const prev = notificationSeen.get(key);
      notificationSeen.set(key, agent.status);
      if (!prev || prev === agent.status) continue;
      if (agent.status !== "blocked" && agent.status !== "done") continue;
      if (state().settings.notificationsEnabled === false) continue;
      if (agent.status === "blocked") {
        edgeAlertSeq += 1;
        edgeAlert.set({ id: edgeAlertSeq, agent: agent.name, status: "blocked", at: Date.now() });
      }
      if (notificationPermission() === "denied" || notificationPermission() === "unavailable") continue;
      const title = `${notificationTitle(agent)} · ${agent.status === "blocked" ? "Needs you" : "Finished"}`;
      const body = notificationBody(agent);
      const id = `agent:${scope}:${encodeURIComponent(agent.name)}`;
      const attempt = () => Notifications.show({
        id,
        title,
        body,
        silent: !state().settings.soundEnabled,
      }).catch(() => false);
      if (notificationPermission() === "default") {
        Notifications.requestPermission()
          .then((permission) => {
            notificationPermission.set(permission);
            if (permission === "granted") attempt();
          })
          .catch(() => {});
      } else if (notificationPermission() === "granted") {
        attempt();
      }
    }
    pushBadge();
  };
  const refreshNotificationPermission = () => {
    Notifications.permission()
      .then((permission) => notificationPermission.set(permission))
      .catch(() => notificationPermission.set("unavailable"));
  };
  const requestNotificationPermission = () => {
    refreshNotificationPermission();
    Notifications.requestPermission()
      .then((permission) => {
        notificationPermission.set(permission);
        if (permission === "granted") showToast("Notifications enabled");
        else showToast(`Notifications ${permission}`);
      })
      .catch((error) => {
        notificationPermission.set("unavailable");
        showToast(`Notifications unavailable: ${String(error)}`);
      });
  };
  const toggleNotifications = () => {
    const prev = state();
    const next = prev.settings.notificationsEnabled === false;
    state.set({ ...prev, settings: { ...prev.settings, notificationsEnabled: next } });
    persist();
    if (next) requestNotificationPermission();
    else {
      Notifications.closeAll().catch(() => {});
      Notifications.setBadge(0).catch(() => {});
      showToast("Notifications off");
    }
  };
  const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      binary += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(binary);
  };
  const addDraftFiles = (items: Array<{ file: File | null; name: string; type: string; size: number; status?: string }>) => {
    if (!items.length) return;
    attachmentBusy.set(true);
    void (async () => {
      const next = [...draftAttachments()];
      let total = next.reduce((sum, a) => sum + a.size, 0);
      for (const item of items) {
        if (!item.file || item.status === "tooLarge") {
          showToast(`${item.name} is too large to attach`);
          continue;
        }
        if (next.length >= 12) {
          showToast("At most 12 attachments");
          break;
        }
        if (item.size > 8 * 1024 * 1024) {
          showToast(`${item.name} is larger than 8 MB`);
          continue;
        }
        if (total + item.size > 12 * 1024 * 1024) {
          showToast("Attachments exceed the 12 MB total limit");
          continue;
        }
        try {
          const buffer = await item.file.arrayBuffer();
          const dataBase64 = bytesToBase64(new Uint8Array(buffer));
          next.push({
            id: `att-${Date.now()}-${next.length}-${Math.random().toString(36).slice(2, 7)}`,
            name: item.name || "attachment",
            type: item.type || "application/octet-stream",
            size: item.size,
            dataBase64,
          });
          total += item.size;
        } catch (error) {
          showToast(`Could not read ${item.name}: ${String(error)}`);
        }
      }
      draftAttachments.set(next);
      attachmentBusy.set(false);
    })();
  };
  const addDraftUris = (uris: string[]) => {
    if (!uris.length) return;
    attachmentBusy.set(true);
    void (async () => {
      const pendingFiles: OutgoingAttachment[] = [];
      let total = draftAttachments().reduce((sum, a) => sum + a.size, 0);
      for (const uri of uris) {
        const path = uri.startsWith("file://") ? decodeURIComponent(uri.slice(7)) : uri;
        if (!path) continue;
        const res = parseJson<{ ok: boolean; name?: string; type?: string; size?: number; dataBase64?: string; error?: string }>(
          One.readFileAttachment(path, 8 * 1024 * 1024),
          { ok: false, error: "bad response" },
        );
        if (!res.ok || !res.dataBase64) {
          showToast(res.error || `Could not read ${path}`);
          continue;
        }
        const size = res.size ?? 0;
        if (pendingFiles.length + draftAttachments().length >= 12) {
          showToast("At most 12 attachments");
          break;
        }
        if (total + size > 12 * 1024 * 1024) {
          showToast("Attachments exceed the 12 MB total limit");
          continue;
        }
        pendingFiles.push({
          id: `att-${Date.now()}-${pendingFiles.length}-${Math.random().toString(36).slice(2, 7)}`,
          name: res.name || "attachment",
          type: res.type || "application/octet-stream",
          size,
          dataBase64: res.dataBase64,
        });
        total += size;
      }
      if (pendingFiles.length > 0) draftAttachments.set([...draftAttachments(), ...pendingFiles]);
      attachmentBusy.set(false);
    })();
  };
  const pickAttachments = () => {
    if (attachmentBusy()) return;
    Picker.pickFiles({ multiple: true, limit: 12, maxSize: 8 * 1024 * 1024 })
      .then((picked) =>
        addDraftFiles(
          picked.map((p) => ({ file: p.file, name: p.name, type: p.type, size: p.size, status: p.status })),
        ),
      )
      .catch((error) => showToast(`Picker unavailable: ${String(error)}`));
  };
  const removeDraftAttachment = (id: string) => {
    draftAttachments.set(draftAttachments().filter((a) => a.id !== id));
  };
  const clearDraftAttachments = () => draftAttachments.set([]);

  const performAgentAction = (agent: Agent, action: "stop" | "kill") => {
    if (agent.name.startsWith("demo-")) {
      showToast(`${action === "kill" ? "Killed" : "Stopped"} demo agent ${agent.name}`);
      return;
    }
    if (stoppingAgent()) return;
    stoppingAgent.set(agent.name);
    const done = (ok: boolean, error?: string) => {
      stoppingAgent.set(null);
      if (!ok) {
        showToast(`Could not ${action} ${agent.name}: ${error || "unknown error"}`);
        return;
      }
      showToast(`${action === "kill" ? "Killed" : "Stopped"} ${agent.name}`);
      refresh(true);
      if (selected() === agent.name && action === "kill") {
        selected.set(null);
        screen.set("inbox");
      }
    };
    if (remoteMode()) {
      sendRelayCommand({ action: action === "kill" ? "kill_agent" : "stop_agent", agent: agent.name }, (msg) => {
        setTimeout(() => done(msg.ok === true, msg.error), 250);
      });
      return;
    }
    const raw = action === "kill" ? One.killAgent(agent.name) : One.stopAgent(agent.name);
    const res = parseJson<{ ok: boolean; error?: string }>(raw, { ok: false, error: "bad response" });
    setTimeout(() => done(res.ok, res.error), 250);
  };
  const stopAgent = (agent: Agent) => performAgentAction(agent, "stop");
  const requestKillAgent = (agent: Agent) => killConfirm.set(agent);
  const cancelKillAgent = () => killConfirm.set(null);
  const confirmKillAgent = () => {
    const item = killConfirm();
    if (!item) return;
    killConfirm.set(null);
    performAgentAction(item, "kill");
  };

  const flushPending = () => {
    const item = pending();
    if (!item) return;
    if (pendingTimer !== undefined) clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending.set(null);
    if (toast()?.startsWith("Sending") || toast()?.includes("take it back")) toast.set(null);

    const finish = (message: string) => {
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
      refresh(true);
    };

    if (remoteMode() && !item.agent.startsWith("demo-")) {
      const attachments = (item.attachments ?? []).map(({ name, type, size, dataBase64 }) => ({ name, type, size, dataBase64 }));
      const payload = item.kind === "keys"
        ? { action: "send_keys", agent: item.agent, keys: [item.value] }
        : { action: "prompt", agent: item.agent, text: item.value, attachments };
      sendRelayCommand(payload, (msg) => {
        if (!msg.ok) {
          showToast(`Could not send: ${msg.error ?? "unknown error"}`);
          return;
        }
        finish(item.kind === "keys" ? `Sent ${item.label} to ${item.agent}` : `Sent to ${item.agent}`);
        setTimeout(() => {
          if (selected() === item.agent) refreshDetail(item.agent, true);
        }, 400);
      });
      return;
    }

    let message = "";
    if (item.agent.startsWith("demo-")) {
      const count = (item.attachments ?? []).length;
      if (item.kind === "keys") message = `Sent ${item.label} to ${item.agent}`;
      else message = `Sent to ${item.agent}${count > 0 ? ` with ${count} attachment${count === 1 ? "" : "s"}` : ""}`;
    } else if (item.kind === "keys") {
      const res = parseJson<{ ok: boolean; error?: string }>(One.sendKeys(item.target, JSON.stringify([item.value])), { ok: false, error: "bad response" });
      if (!res.ok) {
        showToast(`Could not send: ${res.error ?? "unknown error"}`);
        return;
      }
      message = `Sent ${item.label} to ${item.agent}`;
    } else if ((item.attachments ?? []).length > 0) {
      const payload = (item.attachments ?? []).map(({ name, type, size, dataBase64 }) => ({ name, type, size, dataBase64 }));
      const res = parseJson<{ ok: boolean; error?: string }>(
        One.sendPromptWithAttachments(item.target, item.value, JSON.stringify(payload)),
        { ok: false, error: "bad response" },
      );
      if (!res.ok) {
        showToast(`Could not send: ${res.error ?? "unknown error"}`);
        return;
      }
      message = `Sent to ${item.agent} with ${payload.length} attachment${payload.length === 1 ? "" : "s"}`;
    } else {
      const res = parseJson<{ ok: boolean; error?: string }>(One.sendPrompt(item.target, item.value), { ok: false, error: "bad response" });
      if (!res.ok) {
        showToast(`Could not send: ${res.error ?? "unknown error"}`);
        return;
      }
      message = `Sent to ${item.agent}`;
    }
    finish(message);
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
    attachments?: OutgoingAttachment[],
  ) => {
    if (!agent) return;
    if (!value.trim() && kind === "prompt" && (attachments ?? []).length === 0) return;
    if (pending()) {
      // Flush the previous one immediately so no reply is silently replaced.
      if (pendingTimer !== undefined) clearTimeout(pendingTimer);
      pendingTimer = undefined;
      flushPending();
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
      attachments: attachments && attachments.length > 0 ? [...attachments] : undefined,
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

  const setComposerInput = (value: string) => {
    draft.set(value);
    composerIndex.set(0);
    composerDismissed.set(false);
  };

  const setComposerIndex = (index: number) => {
    composerIndex.set(index);
  };

  const dismissComposer = () => {
    composerDismissed.set(true);
    composerIndex.set(0);
  };

  const acceptComposer = (): boolean => {
    if (composerDismissed()) return false;
    const value = draft();
    const mode = composerMode(value);
    if (!mode) return false;
    if (mode.kind === "commands") {
      const list = commandMatches(chatCommands(), mode.query);
      if (list.length === 0) return false;
      const pick = list[clampComposerIndex(composerIndex(), list.length)];
      if (value.trim() !== `/${pick.name}`) {
        setComposerInput(completeCommand(pick.name));
        return true;
      }
      const argOptions = (chatControls() as any)?.[pick.name]?.options;
      if ((pick.name === "model" || pick.name === "effort") && Array.isArray(argOptions) && argOptions.length > 0) {
        setComposerInput(`/${pick.name} `);
        return true;
      }
      if (slashCommandRequiresArg(pick.args)) {
        setComposerInput(`/${pick.name} `);
        return true;
      }
      return false;
    }
    if (mode.kind === "files") {
      const list = fileMatches(chatFiles(), mode.query);
      if (list.length === 0) return false;
      const pick = list[clampComposerIndex(composerIndex(), list.length)];
      setComposerInput(completeMention(value, pick));
      return true;
    }
    if (mode.kind === "args") {
      const list = argMatches(chatControls(), mode.command, mode.query);
      if (list.length === 0) return false;
      const pick = list[clampComposerIndex(composerIndex(), list.length)];
      if (value.trim() === `/${mode.command} ${pick.value}`) return false;
      setComposerInput(completeArg(mode.command, pick.value));
      return true;
    }
    return false;
  };

  const loadFullSession = () => {
    const name = selected();
    if (!name) return;
    chatFull.set(true);
    refreshDetail(name, true);
  };

  const collapseSession = () => {
    const name = selected();
    if (!name) return;
    chatFull.set(false);
    refreshDetail(name, true);
  };

  const mediaPathOf = (src: string, path?: string): string => {
    if (path) return path;
    if (src.startsWith("file://")) return src.slice(7);
    return "";
  };

  const mediaSrc = (src: string, path?: string): string => {
    const p = mediaPathOf(src, path);
    if (!remoteMode() || !p || p.startsWith("data:") || p.startsWith("http")) return src;
    return mediaUrls()[p] ?? "";
  };

  const mediaFailed = (src: string, path?: string): boolean => {
    const p = mediaPathOf(src, path);
    if (!p) return false;
    return mediaErrors()[p] === true;
  };

  const resolveMediaPaths = (paths: string[]) => {
    if (!remoteMode()) return;
    const current = mediaUrls();
    const errors = mediaErrors();
    const missing = paths.filter((p) => p && !current[p] && !errors[p] && !inflightMedia.has(p));
    for (const path of missing) {
      inflightMedia.add(path);
      sendRelayCommand({ action: "media", path }, (msg) => {
        inflightMedia.delete(path);
        if (msg.ok && typeof msg.result?.dataUri === "string") {
          mediaUrls.set({ ...mediaUrls(), [path]: msg.result.dataUri });
        } else {
          mediaErrors.set({ ...mediaErrors(), [path]: true });
        }
      });
    }
  };

  const applyTimeline = (result: any) => {
    timeline.set(Array.isArray(result?.prompts) ? result.prompts : []);
    timelineContext.set(typeof result?.context === "number" ? result.context : 0);
    timelineCache.set(typeof result?.cache === "string" ? result.cache : "");
    timelineError.set(null);
    timelineLoading.set(false);
  };

  const refreshTimeline = () => {
    const cur = selected();
    if (!cur) return;
    const agent = agents().find((a) => a.name === cur);
    if (!agent) return;
    const key = `${relayHostId() ?? "local"}|${agent.name}|${agent.kind}|${agent.sessionId}|${agent.cwd}`;
    if (key !== timelineKey) {
      timelineKey = key;
      timeline.set([]);
      timelineContext.set(0);
      timelineError.set(null);
      timelineCache.set("");
      timelineLoading.set(true);
    }
    if (agent.name.startsWith("demo-")) {
      timeline.set(DEMO_TIMELINE[agent.name] ?? []);
      timelineContext.set(18400);
      timelineCache.set("demo");
      timelineError.set(null);
      timelineLoading.set(false);
      return;
    }
    if (remoteMode()) {
      sendRelayCommand({ action: "timeline", agent: agent.name, kind: agent.kind, cwd: agent.cwd, sessionId: agent.sessionId }, (msg) => {
        if (key !== timelineKey) return;
        timelineLoading.set(false);
        if (msg.ok) applyTimeline(msg.result || {});
        else {
          timelineError.set(msg.error || "Could not load timeline");
          timeline.set([]);
        }
      });
      return;
    }
    const res = parseJson<{ ok: boolean; prompts?: TimelinePrompt[]; context?: number; cache?: string; error?: string }>(
      One.timeline(agent.kind, agent.sessionId, agent.cwd),
      { ok: false, prompts: [] },
    );
    timelineLoading.set(false);
    if (res.ok) applyTimeline(res);
    else {
      timelineError.set(res.error || "Could not load timeline");
      timeline.set([]);
    }
  };

  const openTimeline = () => {
    timelineOpen.set(true);
    refreshTimeline();
  };

  const closeTimeline = () => {
    timelineOpen.set(false);
  };

  const toggleTimeline = () => {
    if (timelineOpen()) closeTimeline();
    else openTimeline();
  };

  const sendDraft = () => {
    if (acceptComposer()) return;
    const text = draft();
    const files = draftAttachments();
    if (!text.trim() && files.length === 0) return;
    const { agent, archiveKey } = currentTarget();
    if (!agent) {
      showToast("No agent selected");
      return;
    }
    if (files.length === 0 && text.startsWith("!")) {
      shellConfirm.set({ agent, text, inboxKey: archiveKey });
      return;
    }
    if (files.length === 0 && text.trim().startsWith("/")) {
      const command = text.trim();
      draft.set("");
      composerIndex.set(0);
      composerDismissed.set(false);
      sendDirectPrompt(command, command);
      return;
    }
    const label = files.length > 0 ? `reply + ${files.length} file${files.length === 1 ? "" : "s"}` : "reply";
    queueSend(agent, "prompt", text, label, archiveKey, files);
    draft.set("");
    draftAttachments.set([]);
    composerIndex.set(0);
    composerDismissed.set(false);
  };

  const confirmShellSend = () => {
    const item = shellConfirm();
    if (!item) return;
    shellConfirm.set(null);
    queueSend(item.agent, "prompt", item.text, `shell ${item.text}`, item.inboxKey);
    draft.set("");
    composerIndex.set(0);
    composerDismissed.set(false);
  };

  const cancelShellSend = () => {
    shellConfirm.set(null);
    showToast("Shell command cancelled");
  };

  const focusAgent = (agent: Agent) => {
    if (remoteMode() && !agent.name.startsWith("demo-")) {
      sendRelayCommand({ action: "focus", agent: agent.name }, (msg) => {
        showToast(msg.ok ? `Focused ${agent.name} on ${relayHostName()}` : `Focus failed: ${msg.error ?? "unknown error"}`);
      });
      return;
    }
    if (agent.name.startsWith("demo-")) {
      showToast(`Demo agent ${agent.name} is not attached to herdr`);
      return;
    }
    const res = parseJson<{ ok: boolean; error?: string }>(One.focusAgent(agent.name), { ok: false, error: "bad response" });
    showToast(res.ok ? `Focused ${agent.name} in herdr` : `Focus failed: ${res.error ?? "unknown error"}`);
  };

  const slashOpensTerminalMenu = (command: string): boolean => {
    if (isInteractiveSlashCommand(command)) return true;
    const name = slashCommandName(command);
    if (name === "model" && command.trim().split(/\s+/).length === 1) {
      return (chatControls()?.model?.options?.length ?? 0) === 0;
    }
    if (name === "effort" && command.trim().split(/\s+/).length === 1) {
      return (chatControls()?.effort?.options?.length ?? 0) === 0;
    }
    return false;
  };

  const sendDirectPrompt = (command: string, label: string) => {
    const cur = selected();
    if (!cur) return;
    const agent = agents().find((a) => a.name === cur);
    if (!agent) return;
    if (agent.name.startsWith("demo-")) {
      showToast("Demo agents are not attached to a terminal");
      return;
    }
    if (remoteMode()) {
      sendRelayCommand({ action: "prompt", agent: agent.name, text: command }, (msg) => {
        if (!msg.ok) showToast(`Could not send: ${msg.error ?? "unknown error"}`);
        else {
          showToast(`Sent ${label}`);
          if (slashOpensTerminalMenu(command)) view.set("terminal");
          setTimeout(() => {
            if (selected() === agent.name) refreshDetail(agent.name, false);
          }, 600);
        }
      });
      return;
    }
    const res = parseJson<{ ok: boolean; error?: string }>(One.sendPrompt(agent.name, command), { ok: false, error: "bad response" });
    if (!res.ok) {
      showToast(`Could not send: ${res.error ?? "unknown error"}`);
      return;
    }
    showToast(`Sent ${label}`);
    if (slashOpensTerminalMenu(command)) view.set("terminal");
    setTimeout(() => {
      if (selected() === agent.name) refreshDetail(agent.name, false);
    }, 600);
  };

  const sendChatControl = (command: string) => {
    sendDirectPrompt(command, command);
  };

  const sendTerminalKey = (key: string) => {
    const cur = selected();
    if (!cur) return;
    const agent = agents().find((a) => a.name === cur);
    if (!agent || agent.name.startsWith("demo-")) return;
    if (remoteMode()) {
      sendRelayCommand({ action: "send_keys", agent: agent.name, keys: [key] }, (msg) => {
        if (!msg.ok) showToast(`Key failed: ${msg.error ?? "unknown error"}`);
        else setTimeout(() => {
          if (selected() === agent.name) refreshDetail(agent.name, false);
        }, 220);
      });
      return;
    }
    const res = parseJson<{ ok: boolean; error?: string }>(One.sendKeys(agent.name, JSON.stringify([key])), { ok: false, error: "bad response" });
    if (!res.ok) {
      showToast(`Key failed: ${res.error ?? "unknown error"}`);
      return;
    }
    setTimeout(() => {
      if (selected() === agent.name) refreshDetail(agent.name, false);
    }, 220);
  };

  const cycleChatMode = (label: string) => {
    const cur = selected();
    if (!cur) return;
    const agent = agents().find((a) => a.name === cur);
    if (!agent || agent.name.startsWith("demo-")) return;
    const opts = chatControls()?.mode?.options ?? [
      { value: "manual", label: "Manual" },
      { value: "acceptEdits", label: "Accept edits" },
      { value: "plan", label: "Plan" },
      { value: "auto", label: "Auto" },
    ];
    const screenMode = readScreen(terminal()).mode;
    const current = screenMode ?? chatMeta()?.mode ?? "Manual";
    const from = Math.max(0, opts.findIndex((o) => o.label.toLowerCase() === current.toLowerCase()));
    const target = opts.findIndex((o) => o.label.toLowerCase() === label.toLowerCase());
    if (target < 0) return;
    const steps = (target - from + opts.length) % opts.length;
    if (steps === 0) {
      showToast(`Mode is already ${label}`);
      return;
    }
    const keys = Array.from({ length: steps }, () => "shift+tab");
    if (remoteMode()) {
      sendRelayCommand({ action: "send_keys", agent: agent.name, keys }, (msg) => {
        if (!msg.ok) showToast(`Could not switch mode: ${msg.error ?? "unknown error"}`);
        else {
          showToast(`Mode → ${label}`);
          setTimeout(() => {
            if (selected() === agent.name) refreshDetail(agent.name, false);
          }, 700);
        }
      });
    } else {
      const res = parseJson<{ ok: boolean; error?: string }>(One.sendKeys(agent.name, JSON.stringify(keys)), { ok: false, error: "bad response" });
      if (!res.ok) showToast(`Could not switch mode: ${res.error ?? "unknown error"}`);
      else {
        showToast(`Mode → ${label}`);
        setTimeout(() => {
          if (selected() === agent.name) refreshDetail(agent.name, false);
        }, 700);
      }
    }
  };

  const ensureChatExtras = (agent: Agent) => {
    const key = `${remoteMode() ? relayHostId() : "local"}|${agent.name}|${agent.kind}|${agent.cwd}`;
    if (chatExtrasKey === key) return;
    chatExtrasKey = key;
    if (agent.name.startsWith("demo-")) {
      chatCommands.set(DEMO_COMMANDS);
      chatFiles.set(DEMO_FILES);
      chatCommandsLoading.set(false);
      chatFilesLoading.set(false);
      return;
    }
    chatCommands.set([]);
    chatFiles.set([]);
    chatCommandsLoading.set(true);
    chatFilesLoading.set(true);
    if (remoteMode()) {
      sendRelayCommand({ action: "commands", agent: agent.name, kind: agent.kind, cwd: agent.cwd }, (msg) => {
        if (chatExtrasKey !== key) return;
        chatCommandsLoading.set(false);
        if (msg.ok) chatCommands.set(msg.result?.commands ?? []);
      });
      sendRelayCommand({ action: "files", agent: agent.name, cwd: agent.cwd }, (msg) => {
        if (chatExtrasKey !== key) return;
        chatFilesLoading.set(false);
        if (msg.ok) chatFiles.set(msg.result?.files ?? []);
      });
      return;
    }
    const commands = parseJson<{ ok: boolean; commands?: ChatCommand[] }>(
      One.chatCommands(agent.kind, agent.cwd),
      { ok: false, commands: [] },
    );
    if (chatExtrasKey === key) {
      chatCommands.set(commands.commands ?? []);
      chatCommandsLoading.set(false);
    }
    const files = parseJson<{ ok: boolean; files?: string[] }>(
      One.projectFiles(agent.cwd),
      { ok: false, files: [] },
    );
    if (chatExtrasKey === key) {
      chatFiles.set(files.files ?? []);
      chatFilesLoading.set(false);
    }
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

  const wakeBot = (bot: Bot) => {
    const live = agents().find((a) => a.name === bot.name);
    if (live) {
      selectAgent(live.name);
      return;
    }
    if (remoteMode()) {
      sendRelayCommand({ action: "start_agent", name: bot.name, kind: bot.kind, cwd: bot.cwd }, (msg) => {
        if (!msg.ok) {
          showToast(`Could not wake ${bot.name}: ${msg.error ?? "unknown error"}`);
          return;
        }
        showToast(`Waking ${bot.name}`);
        setTimeout(() => refresh(true), 800);
      });
      return;
    }
    if (stoppingAgent()) return;
    stoppingAgent.set(bot.name);
    let paneId = "";
    if (bot.cwd) {
      const created = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.createPane(bot.cwd, ""), { ok: false });
      if (created.ok && created.paneId) paneId = created.paneId;
    }
    if (!paneId) {
      const free = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.freePane(), { ok: false });
      if (free.ok && free.paneId) paneId = free.paneId;
    }
    if (!paneId) {
      stoppingAgent.set(null);
      showToast(`Could not wake ${bot.name}: no pane available`);
      return;
    }
    const started = parseJson<{ ok: boolean; error?: string }>(One.startAgent(bot.name, bot.kind, paneId, "[]"), { ok: false });
    setTimeout(() => {
      stoppingAgent.set(null);
      if (!started.ok) {
        showToast(`Could not wake ${bot.name}: ${started.error ?? "unknown error"}`);
        return;
      }
      showToast(`Woke ${bot.name} in ${projectName(bot.cwd)}`);
      refresh(true);
    }, 400);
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

  const applyFolderList = (res: { ok?: boolean; path?: string; parent?: string | null; folders?: Array<{ name: string; path: string }>; error?: string }) => {
    routerFolderLoading.set(false);
    if (!res.ok) {
      routerError.set(res.error || "Could not list folders");
      return;
    }
    routerFolderPath.set(res.path || "");
    routerFolderParent.set(typeof res.parent === "string" ? res.parent : null);
    routerFolders.set(Array.isArray(res.folders) ? res.folders : []);
    if (!routerFolder()) routerFolder.set(res.path || "");
  };
  const browseRouterFolder = (path?: string) => {
    routerFolderLoading.set(true);
    const target = path ?? routerFolderPath() ?? "";
    if (remoteMode()) {
      sendRelayCommand({ action: "folders", path: target }, (msg) => {
        if (!msg.ok) {
          routerFolderLoading.set(false);
          routerError.set(msg.error || "Could not list remote folders");
          return;
        }
        applyFolderList(msg.result || {});
      });
      return;
    }
    applyFolderList(parseJson<any>(One.listFolders(target, 200), { ok: false, error: "bad response" }));
  };
  const openRouter = () => {
    routerError.set(null);
    routerResult.set(null);
    routerOpen.set(true);
    if (!routerFolder()) {
      const cur = selected() ? agents().find((a) => a.name === selected()) : null;
      if (cur?.cwd) routerFolder.set(cur.cwd);
    }
    browseRouterFolder(routerFolder() || "");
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
      const kind = decision.suggestedKind || "claude";
      const name = `one-${Date.now().toString(36).slice(-4)}`;
      const cwd = routerFolder().trim();
      if (remoteMode()) {
        closeRouter();
        sendRelayCommand({ action: "start_agent", name, kind, cwd }, (msg) => {
          if (!msg.ok) {
            showToast(`Could not start agent: ${msg.error ?? "unknown error"}`);
            return;
          }
          showToast(`Started ${name} (${kind})${cwd ? ` in ${projectName(cwd)}` : ""}`);
          if (prompt) {
            sendRelayCommand({ action: "prompt", agent: name, text: prompt }, (sent) => {
              if (!sent.ok) showToast(`Started ${name}, but prompt failed: ${sent.error ?? "unknown error"}`);
            });
          }
          refresh(true);
        });
        return;
      }
      let paneId = "";
      if (cwd) {
        const created = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.createPane(cwd, ""), { ok: false });
        if (!created.ok || !created.paneId) {
          routerError.set(created.error ?? "Could not create a pane in that folder");
          return;
        }
        paneId = created.paneId;
      } else {
        const free = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.freePane(), { ok: false });
        if (!free.ok || !free.paneId) {
          routerError.set(free.error ?? "No free herdr pane is available");
          return;
        }
        paneId = free.paneId;
      }
      const started = parseJson<{ ok: boolean; error?: string }>(
        One.startAgent(name, kind, paneId, "[]"),
        { ok: false },
      );
      if (!started.ok) {
        routerError.set(started.error ?? "Could not start agent");
        return;
      }
      closeRouter();
      refresh(true);
      const agent = agents().find((a) => a.name === name);
      showToast(`Started ${name} (${kind})${cwd ? ` in ${projectName(cwd)}` : ""}`);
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
      showToast(res.error ?? "Could not load Memory");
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
    showToast(`Memory saved · ${res.bytes ?? 0} bytes`);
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

  const relayHostName = () => {
    const id = relayHostId();
    if (!id || id === LOCAL_RELAY_SOURCE) return "This device";
    const host = relayHosts().find((h) => h.hostId === id);
    return host?.name || id || "relay";
  };

  const persistRelayHost = (hostId: string) => {
    const prev = state();
    state.set({ ...prev, settings: { ...prev.settings, relayHostId: hostId } });
    persist();
  };

  const sendRelayRaw = (payload: object): boolean => {
    if (!relaySocket || relaySocket.readyState !== 1) return false;
    try {
      relaySocket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  const sendRelayCommand = (payload: object, callback?: (msg: any) => void): void => {
    const hostId = relayHostId();
    if (!relayActive() || !hostId || !relaySocket || relaySocket.readyState !== 1) {
      if (callback) setTimeout(() => callback({ ok: false, error: "Relay is not connected" }), 0);
      return;
    }
    relaySeq += 1;
    const requestId = `rc-${Date.now()}-${relaySeq}`;
    if (callback) {
      relayPending.set(requestId, callback);
      setTimeout(() => {
        const cb = relayPending.get(requestId);
        if (cb) {
          relayPending.delete(requestId);
          cb({ ok: false, error: "Request timed out" });
        }
      }, 20000);
    }
    const sent = sendRelayRaw({ t: "command", hostId, requestId, ...payload });
    if (!sent && callback) {
      relayPending.delete(requestId);
      setTimeout(() => callback({ ok: false, error: "Relay send failed" }), 0);
    }
  };

  const applyRemoteSnapshot = (hostId: string, snapshot: any, force: boolean) => {
    if (!remoteMode() || hostId !== relayHostId()) return;
    snap.set({
      ok: true,
      connected: true,
      version: "relay",
      protocol: 2,
      events: (snap()?.events ?? 0) + 1,
      updatedAt: Date.now(),
      snapshot,
      error: null,
    });
    observeAgentStatus(normalizeAgents({ ok: true, connected: true, snapshot }), hostId);
    const current = queue();
    if (inboxIndex() >= current.length && current.length > 0) inboxIndex.set(current.length - 1);
    if (screen() === "agent") {
      const name = selected();
      if (name && !agents().some((a) => a.name === name)) {
        selected.set(null);
        screen.set("inbox");
      } else if (force && name) {
        refreshDetail(name, true);
      } else if (name && view() === "terminal") {
        refreshDetail(name, false);
      }
    }
    if (screen() === "inbox") refreshInboxTail();
  };

  const handleRelayMessage = (msg: any) => {
    switch (msg.t) {
      case "auth_required":
        relayAutoReconnect = false;
        relayState.set("error");
        relayError.set("Access key required for this relay");
        showToast("Relay access key required");
        try { relaySocket?.close(); } catch {}
        break;
      case "hosts": {
        const list: RelayHost[] = Array.isArray(msg.hosts) ? msg.hosts : [];
        relayHosts.set(list);
        let id = relayHostId();
        if (!id) id = LOCAL_RELAY_SOURCE;
        if (id !== LOCAL_RELAY_SOURCE && !list.some((h) => h.hostId === id)) {
          id = LOCAL_RELAY_SOURCE;
        }
        relayHostId.set(id);
        persistRelayHost(id);
        if (id === LOCAL_RELAY_SOURCE) {
          const local = localSnap() ?? localEnvelope(false);
          snap.set(local);
          break;
        }
        sendRelayRaw({ t: "subscribe", hostId: id });
        const host = list.find((h) => h.hostId === id);
        if (host?.snapshot) {
          applyRemoteSnapshot(id, host.snapshot, true);
          if (!host.online) {
            snap.update((prev) => (prev ? { ...prev, connected: false, error: "Host offline" } : prev));
          }
        } else {
          snap.set({ ok: true, connected: true, version: "relay", protocol: 2, events: snap()?.events ?? 0, snapshot: { agents: [], panes: [] }, error: null });
        }
        break;
      }
      case "status": {
        const id = msg.hostId;
        if (!id) break;
        relayHosts.set(relayHosts().map((h) => (h.hostId === id ? { ...h, online: true, snapshot: msg.snapshot } : h)));
        applyRemoteSnapshot(id, msg.snapshot, false);
        break;
      }
      case "response": {
        const cb = relayPending.get(msg.requestId);
        if (cb) {
          relayPending.delete(msg.requestId);
          cb(msg);
        }
        break;
      }
      case "error":
        relayError.set(msg.error || "Relay error");
        showToast(`Relay error: ${msg.error || "unknown"}`);
        break;
      default:
        break;
    }
  };

  const connectRelay = (urlArg?: string, tokenArg?: string) => {
    const raw = (urlArg ?? relayUrl()).trim();
    const token = (tokenArg ?? relayToken()).trim();
    if (!raw) {
      relayError.set("Relay URL is required");
      relayState.set("error");
      return;
    }
    relayUrl.set(raw);
    relayToken.set(token);
    const prev = state();
    state.set({ ...prev, settings: { ...prev.settings, relayUrl: raw, relayToken: token } });
    persist();
    relayAutoReconnect = false;
    if (relayReconnectTimer !== undefined) clearTimeout(relayReconnectTimer);
    if (relaySocket) {
      try { relaySocket.close(); } catch {}
      relaySocket = null;
    }
    relayPending.clear();
    chatExtrasKey = "";
    if (!relayHostId()) relayHostId.set(LOCAL_RELAY_SOURCE);
    mediaUrls.set({});
    mediaErrors.set({});
    inflightMedia.clear();
    timelineKey = "";
    relayAutoReconnect = true;
    relayState.set("connecting");
    relayError.set(null);
    let wsUrl = raw;
    if (wsUrl.startsWith("http://")) wsUrl = "ws://" + wsUrl.slice(7);
    else if (wsUrl.startsWith("https://")) wsUrl = "wss://" + wsUrl.slice(8);
    else if (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) wsUrl = "ws://" + wsUrl;
    wsUrl = wsUrl.replace(/\/+$/, "");
    if (!wsUrl.endsWith("/ws")) wsUrl += "/ws";
    if (token) wsUrl += `?token=${encodeURIComponent(token)}`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (error) {
      relayState.set("error");
      relayError.set(String(error));
      return;
    }
    relaySocket = ws;
    ws.onopen = () => {
      if (relaySocket !== ws) return;
      relayState.set("on");
      relayError.set(null);
      showToast("Connected to relay");
      const host = relayHostId();
      if (host) sendRelayRaw({ t: "subscribe", hostId: host });
    };
    ws.onmessage = (event) => {
      if (relaySocket !== ws) return;
      const rawData = typeof event.data === "string" ? event.data : "";
      if (!rawData) return;
      const msg = parseJson<any>(rawData, null);
      if (msg) handleRelayMessage(msg);
    };
    ws.onclose = () => {
      if (relaySocket !== ws) return;
      relaySocket = null;
      if (relayAutoReconnect) {
        relayState.set("error");
        relayError.set("Relay connection closed — reconnecting");
        relayReconnectTimer = setTimeout(() => {
          if (relayAutoReconnect && relayUrl().trim()) connectRelay();
        }, 2000);
      } else {
        relayState.set("off");
      }
    };
    ws.onerror = () => {
      if (relaySocket === ws) relayError.set("Could not connect to relay");
    };
  };

  const disconnectRelay = () => {
    relayAutoReconnect = false;
    if (relayReconnectTimer !== undefined) clearTimeout(relayReconnectTimer);
    if (relaySocket) {
      try { relaySocket.close(); } catch {}
      relaySocket = null;
    }
    relayPending.clear();
    chatExtrasKey = "";
    mediaUrls.set({});
    mediaErrors.set({});
    inflightMedia.clear();
    timelineKey = "";
    relayState.set("off");
    relayError.set(null);
    relayHosts.set([]);
    relayHostId.set(LOCAL_RELAY_SOURCE);
    snap.set(localEnvelope(false));
    const sharing = publishState() === "on" || publishState() === "connecting";
    if (!sharing) {
      relayUrl.set("");
      relayToken.set("");
    }
    const prev = state();
    state.set({
      ...prev,
      settings: sharing
        ? { ...prev.settings, relayHostId: LOCAL_RELAY_SOURCE }
        : { ...prev.settings, relayUrl: "", relayToken: "", relayHostId: LOCAL_RELAY_SOURCE },
    });
    persist();
    showToast(sharing ? "Relay viewer disconnected (sharing stays on)" : "Relay disconnected");
    refresh(true);
  };

  const selectRelayHost = (hostId: string) => {
    chatExtrasKey = "";
    mediaUrls.set({});
    mediaErrors.set({});
    inflightMedia.clear();
    timelineKey = "";
    relayHostId.set(hostId);
    persistRelayHost(hostId);
    selected.set(null);
    screen.set("inbox");
    lastInboxKey = "";
    if (hostId === LOCAL_RELAY_SOURCE) {
      snap.set(localEnvelope(false));
      refresh(false);
      return;
    }
    sendRelayRaw({ t: "subscribe", hostId });
    const host = relayHosts().find((h) => h.hostId === hostId);
    if (host?.snapshot) applyRemoteSnapshot(hostId, host.snapshot, true);
    else snap.set({ ok: true, connected: true, version: "relay", protocol: 2, events: 0, snapshot: { agents: [], panes: [] }, error: null });
  };

  const publishHostLabel = () => (publishHostId().trim() || "this-device").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64) || "this-device";

  const sendPublishRaw = (payload: object): boolean => {
    if (!publishSocket || publishSocket.readyState !== 1) return false;
    try {
      publishSocket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  };

  const sendPublishStatus = () => {
    if (!publishSocket || publishSocket.readyState !== 1) return;
    const env = localEnvelope(true) as any;
    const snapshot = env?.snapshot ?? (env && env.agents ? env : null);
    if (!snapshot) return;
    sendPublishRaw({ t: "status", hostId: publishHostLabel(), snapshot, at: Date.now() });
  };

  const findLocalAgent = (name: string): Agent | null => {
    if (!name) return null;
    return localAgents(false).find((a) => a.name === name) ?? null;
  };

  const publishAction = (msg: any): { ok: true; result: any } | { ok: false; error: string } => {
    const action = String(msg.action || "");
    const agentName = String(msg.agent || msg.target || "");
    try {
      if (action === "snapshot") {
        const env = localEnvelope(true) as any;
        const snapshot = env?.snapshot ?? (env && env.agents ? env : null);
        if (!snapshot) return { ok: false, error: env?.error || "herdr offline" };
        return { ok: true, result: snapshot };
      }
      if (action === "list") {
        const env = localEnvelope(true) as any;
        const snapshot = env?.snapshot ?? (env && env.agents ? env : null);
        return { ok: true, result: { agents: snapshot?.agents ?? [] } };
      }
      if (action === "echo") {
        return { ok: true, result: { ok: true, echo: msg.payload ?? null } };
      }
      if (action === "media") {
        const path = String(msg.path || "");
        if (!path) return { ok: false, error: "media missing path" };
        const res = parseJson<{ ok: boolean; error?: string }>(One.mediaUrl(path), { ok: false, error: "bad response" });
        if (!res.ok) return { ok: false, error: res.error || "could not read image" };
        return { ok: true, result: res };
      }
      if (action === "commands") {
        let kind = String(msg.kind || "");
        let cwd = String(msg.cwd || "");
        if (agentName) {
          const agent = findLocalAgent(agentName);
          if (agent) {
            if (!kind) kind = agent.kind;
            if (!cwd) cwd = agent.cwd;
          }
        }
        return { ok: true, result: parseJson<any>(One.chatCommands(kind, cwd), { ok: false, commands: [] }) };
      }
      if (action === "files") {
        let cwd = String(msg.cwd || "");
        if (!cwd && agentName) {
          const agent = findLocalAgent(agentName);
          if (agent) cwd = agent.cwd;
        }
        return { ok: true, result: parseJson<any>(One.projectFiles(cwd), { ok: false, files: [] }) };
      }

      if (action === "pane_read") {
        const paneId = String(msg.paneId || msg.pane_id || "");
        if (!paneId) return { ok: false, error: "pane_read missing paneId" };
        const lines = Number(msg.lines ?? 120);
        const res = parseJson<{ ok: boolean; text?: string; ansi?: string; error?: string }>(One.readPane(paneId, lines), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "pane read failed" };
        return { ok: true, result: { ok: true, text: res.text ?? "", ansi: res.ansi ?? res.text ?? "", paneId } };
      }

      const agent = findLocalAgent(agentName);
      if (action === "messages") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const limit = Number(msg.limit ?? 120);
        const res = parseJson<any>(One.session(agent.kind, agent.sessionId, agent.cwd, limit), { ok: false, messages: [] });
        return { ok: true, result: res };
      }
      if (action === "timeline") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const res = parseJson<any>(One.timeline(agent.kind, agent.sessionId, agent.cwd), { ok: false, prompts: [] });
        return { ok: true, result: res };
      }
      if (action === "read") {
        let paneId = String(msg.paneId || "");
        if (!paneId) {
          if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
          paneId = agent.paneId;
        }
        const lines = Number(msg.lines ?? 140);
        const res = parseJson<{ ok: boolean; text?: string; ansi?: string; error?: string }>(One.readPane(paneId, lines), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "pane read failed" };
        return { ok: true, result: { ok: true, text: res.text ?? "", ansi: res.ansi ?? res.text ?? "", paneId } };
      }
      if (action === "prompt") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const text = String(msg.text || "");
        const files = Array.isArray(msg.attachments) ? msg.attachments : [];
        const raw = files.length > 0
          ? One.sendPromptWithAttachments(agent.name, text, JSON.stringify(files))
          : One.sendPrompt(agent.name, text);
        const res = parseJson<{ ok: boolean; result?: any; error?: string; files?: any[] }>(raw, { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "send failed" };
        return { ok: true, result: { ok: true, result: res.result ?? {}, files: res.files ?? [] } };
      }
      if (action === "stop_agent" || action === "kill_agent") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const raw = action === "kill_agent" ? One.killAgent(agent.name) : One.stopAgent(agent.name);
        const res = parseJson<{ ok: boolean; result?: any; error?: string }>(raw, { ok: false });
        if (!res.ok) return { ok: false, error: res.error || `${action} failed` };
        return { ok: true, result: { ok: true, result: res.result ?? {} } };
      }
      if (action === "folders") {
        const res = parseJson<{ ok: boolean; error?: string }>(One.listFolders(String(msg.path || ""), 200), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "could not list folders" };
        return { ok: true, result: res };
      }
      if (action === "send_keys") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const keys: string[] = Array.isArray(msg.keys) ? msg.keys.map((k: any) => String(k)) : [];
        if (keys.length === 0) return { ok: false, error: "send_keys missing keys" };
        const res = parseJson<{ ok: boolean; result?: any; error?: string }>(One.sendKeys(agent.name, JSON.stringify(keys)), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "send keys failed" };
        return { ok: true, result: { ok: true, result: res.result ?? {} } };
      }
      if (action === "focus") {
        if (!agent) return { ok: false, error: `agent_not_found: ${agentName}` };
        const res = parseJson<{ ok: boolean; result?: any; error?: string }>(One.focusAgent(agent.name), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "focus failed" };
        return { ok: true, result: { ok: true, result: res.result ?? {} } };
      }
      if (action === "start_agent") {
        const name = String(msg.name || "");
        const kind = String(msg.kind || "");
        let paneId = String(msg.paneId || msg.pane_id || "");
        if (!name || !kind) return { ok: false, error: "start_agent missing name/kind" };
        if (!paneId) {
          const cwd = String(msg.cwd || "");
          if (cwd) {
            const created = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.createPane(cwd, ""), { ok: false });
            if (!created.ok || !created.paneId) return { ok: false, error: created.error || "could not create pane" };
            paneId = created.paneId;
          } else {
            const free = parseJson<{ ok: boolean; paneId?: string; error?: string }>(One.freePane(), { ok: false });
            if (!free.ok || !free.paneId) return { ok: false, error: free.error || "no free pane" };
            paneId = free.paneId;
          }
        }
        const args = Array.isArray(msg.args) ? msg.args : [];
        const res = parseJson<{ ok: boolean; result?: any; error?: string }>(One.startAgent(name, kind, paneId, JSON.stringify(args)), { ok: false });
        if (!res.ok) return { ok: false, error: res.error || "start failed" };
        return { ok: true, result: { ok: true, result: res.result ?? {}, paneId } };
      }
      return { ok: false, error: `unsupported remote action: ${action}` };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  };

  const handlePublishMessage = (msg: any) => {
    switch (msg.t) {
      case "registered":
        publishState.set("on");
        publishError.set(null);
        if (publishStatusTimer !== undefined) clearInterval(publishStatusTimer);
        publishStatusTimer = setInterval(() => sendPublishStatus(), 2000);
        sendPublishStatus();
        showToast(`Sharing ${publishName() || publishHostLabel()} via relay`);
        break;
      case "command": {
        const requestId = String(msg.requestId || "");
        const hostId = String(msg.hostId || publishHostLabel());
        if (msg.envelope) {
          sendPublishRaw({ t: "response", requestId, hostId, ok: false, error: "e2ee_command_not_supported_in_desktop_connector" });
          break;
        }
        const outcome = publishAction(msg);
        if ("ok" in outcome && outcome.ok === true && "result" in outcome) {
          sendPublishRaw({ t: "response", requestId, hostId, ok: true, result: outcome.result });
        } else {
          sendPublishRaw({ t: "response", requestId, hostId, ok: false, error: ("error" in outcome && outcome.error) || "command failed" });
        }
        break;
      }
      case "ping":
        sendPublishRaw({ t: "pong", at: Date.now() });
        break;
      case "pong":
        break;
      case "error": {
        const err = String(msg.error || "Relay error");
        publishError.set(err);
        if (err.includes("invalid_relay_token")) {
          publishAutoReconnect = false;
          publishState.set("error");
          showToast("Relay rejected the access key");
        } else {
          showToast(`Relay error: ${err}`);
        }
        break;
      }
      default:
        break;
    }
  };

  const startPublish = () => {
    const raw = relayUrl().trim();
    const token = relayToken().trim();
    const hostId = publishHostLabel();
    const name = publishName().trim().slice(0, 64) || hostId;
    publishHostId.set(hostId);
    publishName.set(name);
    if (!raw) {
      publishError.set("Relay URL is required");
      publishState.set("error");
      return;
    }
    const prev = state();
    state.set({
      ...prev,
      settings: {
        ...prev.settings,
        relayUrl: raw,
        relayToken: token,
        publishEnabled: true,
        publishHostId: hostId,
        publishName: name,
      },
    });
    persist();
    publishAutoReconnect = false;
    if (publishReconnectTimer !== undefined) clearTimeout(publishReconnectTimer);
    if (publishStatusTimer !== undefined) clearInterval(publishStatusTimer);
    publishStatusTimer = undefined;
    if (publishSocket) {
      try { publishSocket.close(); } catch {}
      publishSocket = null;
    }
    publishAutoReconnect = true;
    publishState.set("connecting");
    publishError.set(null);
    let wsUrl = raw;
    if (wsUrl.startsWith("http://")) wsUrl = "ws://" + wsUrl.slice(7);
    else if (wsUrl.startsWith("https://")) wsUrl = "wss://" + wsUrl.slice(8);
    else if (!wsUrl.startsWith("ws://") && !wsUrl.startsWith("wss://")) wsUrl = "ws://" + wsUrl;
    wsUrl = wsUrl.replace(/\/+$/, "");
    if (wsUrl.endsWith("/ws")) wsUrl = wsUrl.slice(0, -3) + "/agent";
    else if (!wsUrl.endsWith("/agent")) wsUrl += "/agent";
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (error) {
      publishAutoReconnect = false;
      publishState.set("error");
      publishError.set(String(error));
      return;
    }
    publishSocket = ws;
    ws.onopen = () => {
      if (publishSocket !== ws) return;
      ws.send(JSON.stringify({
        t: "register",
        hostId,
        name,
        token,
        proto: 2,
        version: "0.10.0-nsh",
        capabilities: ["herdr", "hc", "messages", "web", "timeline", "media", "attachments", "stop", "kill", "folders"],
      }));
    };
    ws.onmessage = (event) => {
      if (publishSocket !== ws) return;
      const rawData = typeof event.data === "string" ? event.data : "";
      if (!rawData) return;
      const msg = parseJson<any>(rawData, null);
      if (msg) handlePublishMessage(msg);
    };
    ws.onclose = () => {
      if (publishSocket !== ws) return;
      publishSocket = null;
      if (publishStatusTimer !== undefined) {
        clearInterval(publishStatusTimer);
        publishStatusTimer = undefined;
      }
      if (publishAutoReconnect) {
        publishState.set("error");
        publishError.set("Publishing connection closed — reconnecting");
        publishReconnectTimer = setTimeout(() => {
          if (publishAutoReconnect && relayUrl().trim()) startPublish();
        }, 2000);
      } else {
        publishState.set("off");
      }
    };
    ws.onerror = () => {
      if (publishSocket === ws) publishError.set("Could not publish to relay");
    };
  };

  const stopPublish = () => {
    publishAutoReconnect = false;
    if (publishReconnectTimer !== undefined) clearTimeout(publishReconnectTimer);
    if (publishStatusTimer !== undefined) clearInterval(publishStatusTimer);
    publishReconnectTimer = undefined;
    publishStatusTimer = undefined;
    if (publishSocket) {
      try { publishSocket.close(); } catch {}
      publishSocket = null;
    }
    publishState.set("off");
    publishError.set(null);
    const prev = state();
    state.set({ ...prev, settings: { ...prev.settings, publishEnabled: false } });
    persist();
    showToast("Stopped sharing this device");
  };

  const togglePublish = () => {
    if (publishState() === "on" || publishState() === "connecting") stopPublish();
    else startPublish();
  };

  const setDisplayStyleMode = (style: DisplayStyle) => {
    const next = asDisplayStyle(style);
    setDisplayStyle(next);
    const prev = state();
    if (prev.settings.displayStyle === next) return;
    state.set({ ...prev, settings: { ...prev.settings, displayStyle: next } });
    persist();
  };

  const setEdgePosition = (x: number, y: number) => {
    const prev = state();
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (prev.settings.edgeX === rx && prev.settings.edgeY === ry) return;
    state.set({ ...prev, settings: { ...prev.settings, edgeX: rx, edgeY: ry } });
    persist();
  };

  const start = () => {
    if (started) return;
    started = true;
    const loaded = parseJson<unknown>(One.loadState(), defaultState());
    const normalized = normalizeState(loaded);
    state.set(normalized);
    setDisplayStyle(normalized.settings.displayStyle ?? "default");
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
    refreshNotificationPermission();
    try {
      Notifications.on("press", (press) => {
        const id = String(press?.id || "");
        if (!id.startsWith("agent:")) {
          backToInbox();
          return;
        }
        const rest = id.slice("agent:".length);
        const split = rest.indexOf(":");
        if (split < 0) return;
        const scope = rest.slice(0, split);
        const name = decodeURIComponent(rest.slice(split + 1));
        if (scope !== "local" && scope !== notificationScope()) {
          const host = relayHosts().find((h) => h.hostId === scope);
          if (host) selectRelayHost(scope);
        }
        selectAgent(name);
      });
    } catch {}
    loadRemote();
    loadMemory();
    const savedSettings = state().settings;
    relayUrl.set(savedSettings.relayUrl ?? "");
    relayToken.set(savedSettings.relayToken ?? "");
    relayHostId.set(savedSettings.relayHostId || LOCAL_RELAY_SOURCE);
    const isMac = info().platform === "macos";
    publishHostId.set(savedSettings.publishHostId || (isMac ? "this-mac" : "this-device"));
    publishName.set(savedSettings.publishName || (isMac ? "My Mac" : "This Device"));
    refresh(true);
    if ((savedSettings.relayUrl ?? "").trim()) {
      connectRelay(savedSettings.relayUrl, savedSettings.relayToken ?? "");
    }
    if (savedSettings.publishEnabled && (savedSettings.relayUrl ?? "").trim()) {
      startPublish();
    }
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
    relayAutoReconnect = false;
    if (relayReconnectTimer !== undefined) clearTimeout(relayReconnectTimer);
    if (relaySocket) { try { relaySocket.close(); } catch {} relaySocket = null; }
    publishAutoReconnect = false;
    if (publishReconnectTimer !== undefined) clearTimeout(publishReconnectTimer);
    if (publishStatusTimer !== undefined) clearInterval(publishStatusTimer);
    if (publishSocket) { try { publishSocket.close(); } catch {} publishSocket = null; }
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
    terminalAnsi,
    tail,
    options,
    recap,
    draft,
    draftAttachments,
    attachmentBusy,
    notificationPermission,
    killConfirm,
    stoppingAgent,
    pending,
    shellConfirm,
    toast,
    settingsOpen,
    demo,
    loadingChat,
    chatSource,
    chatMeta,
    chatContext,
    chatControls,
    chatCommands,
    chatFiles,
    chatCommandsLoading,
    chatFilesLoading,
    chatTotal,
    chatCache,
    chatFull,
    mediaUrls,
    mediaErrors,
    timelineOpen,
    timeline,
    timelineContext,
    timelineLoading,
    timelineError,
    timelineCache,
    composerIndex,
    composerDismissed,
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
    routerFolder,
    routerFolderPath,
    routerFolderParent,
    routerFolders,
    routerFolderLoading,
    browseRouterFolder,
    platform,
    remote,
    remoteBusy,
    remoteResult,
    relayUrl,
    relayToken,
    relayHosts,
    relayHostId,
    relayState,
    relayError,
    publishState,
    publishError,
    publishHostId,
    publishName,
    edgeAlert,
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
    wakeBot,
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
    addDraftFiles,
    addDraftUris,
    pickAttachments,
    removeDraftAttachment,
    clearDraftAttachments,
    refreshNotificationPermission,
    requestNotificationPermission,
    toggleNotifications,
    stopAgent,
    requestKillAgent,
    cancelKillAgent,
    confirmKillAgent,
    connectRelay,
    disconnectRelay,
    selectRelayHost,
    startPublish,
    stopPublish,
    togglePublish,
    setEdgePosition,
    setDisplayStyle: setDisplayStyleMode,
    ensureChatExtras,
    sendChatControl,
    sendTerminalKey,
    cycleChatMode,
    setComposerInput,
    setComposerIndex,
    dismissComposer,
    acceptComposer,
    loadFullSession,
    collapseSession,
    mediaSrc,
    mediaFailed,
    resolveMediaPaths,
    openTimeline,
    closeTimeline,
    toggleTimeline,
    refreshTimeline,
  };
}
