// Headless UI tests for One's inbox, undo buffer and diagnostics.
import { expect, open, test } from "nsh/test";
import { parseAnsi } from "./src/ansi";
import { isInteractiveSlashCommand, slashCommandName, slashCommandRequiresArg } from "./src/composer";
import { C, displayStyle, setDisplayStyle } from "./src/theme";
import {
  codingAgentKindLabel,
  edgePanelFitsAbove,
  edgeAgentsForStatus,
  edgeStatusCounts,
  latestSessionInfo,
  prioritizeEdgeAgent,
  type Agent,
  type Recap,
} from "./src/model";

const openDesktop = () => open("./App.tsx", { platform: "macos", width: 1240, height: 820 });

test("opens One with herdr, previews the inbox and undoes a reply", async () => {
  const app = await openDesktop();
  expect(app.texts().join("\n")).toContain("Inbox");
  expect(app.texts().join("\n")).toContain("Ons");

  await app.press("Settings");
  expect(app.texts().join("\n")).toContain("APPEARANCE · THEME, SOUND AND TALK KEY");
  await app.press("Settings tab Machines & Security");
  expect(app.texts()).toContain("SECURITY POSTURE");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  expect(app.texts().join("\n")).toContain("demo-claude");
  expect(app.texts().join("\n")).toContain("WAITING FOR YOU");
  expect(app.texts().join("\n")).toContain("Allow npm install stripe?");

  // Quick reply enters the 1.5s buffer and Esc takes it back.
  await app.keyboard.press("1");
  expect(app.texts().join("\n")).toContain("Sending");
  expect(app.texts().join("\n")).toContain("Take it back");
  await app.keyboard.press("escape");
  expect(app.texts().join("\n")).toContain("Taken back");

  // J moves to the Done card with its Visual Recap and Next Steps.
  await app.keyboard.press("j");
  expect(app.texts().join("\n")).toContain("demo-codex");
});

test("archives an inbox card with E", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.keyboard.press("e");
  expect(app.texts().join("\n")).toContain("Archived");

  // Leave the user's real state clean for the next run.
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Close");
});

test("M2: shows BYOK provider settings and routes one request via the router", async () => {
  const app = await openDesktop();

  await app.press("Settings");
  await app.press("Settings tab Recaps & AI");
  expect(app.texts().join("\n")).toContain("AI PROVIDER · BYOK");
  expect(app.texts().join("\n")).toContain("Save AI settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.keyboard.press("mod+shift+r");
  expect(app.texts().join("\n")).toContain("ONS DISPATCH · NO AUTONOMOUS LOOP");
  await app.type("id:router-input", "Review the latest diff");
  await app.press("Route request");
  await app.waitUntil(() => app.texts().join("\n").includes("SEND TO EXISTING AGENT"));
  const screen = app.texts().join("\n");
  expect(screen).toContain("demo-codex");
  expect(screen).toContain("LOCAL RULES");

  await app.press("Dispatch to demo-codex");
  expect(app.texts().join("\n")).toContain("Sending routed request to demo-codex");
  await app.keyboard.press("escape");
  expect(app.texts().join("\n")).toContain("Taken back");
});

test("M3: exposes macOS permissions, edge HUD and Point at it controls", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Settings tab Native");
  const settings = app.texts().join("\n");
  expect(settings).toContain("MACOS NATIVE EXPERIENCE · M3");
  expect(settings).toContain("Accessibility:");
  expect(settings).toContain("Screen Recording:");
  expect(settings).toContain("Local STT:");
  expect(settings).toContain("Edge HUD: floating NSH overlay window");
  const edgeWindow = app.window("edge").state();
  expect(edgeWindow).not.toBeNull();
  expect(edgeWindow!.visible).toBe(true);
  expect(edgeWindow!.bounds.size.width).toBe(232);
  expect(edgeWindow!.bounds.size.height).toBe(42);
  await app.press("Close");

  await app.keyboard.press("mod+shift+r");
  const router = app.texts().join("\n");
  expect(router).toContain("Point at it · capture region");
  expect(router).toContain("Voice · 5s");
  expect(router).toContain("Point at it uses screencapture -i");
});

test("M4: pairs a demo device, verifies E2EE and signed commands, then rotates", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Settings tab Machines & Security");
  expect(app.texts().join("\n")).toContain("REMOTE & E2EE · M4");
  await app.press("Pair demo iPhone");
  await app.waitUntil(() => app.texts().join("\n").includes("Paired Demo iPhone"));
  const paired = app.texts().join("\n");
  expect(paired).toContain("16-digit code");

  await app.press("Test E2EE");
  await app.waitUntil(() => app.texts().join("\n").includes("E2EE roundtrip · passed"));
  expect(app.texts().join("\n")).toContain("AES-256-GCM both ways");

  await app.press("Test command");
  await app.waitUntil(() => app.texts().join("\n").includes("Signed command verified"));
  const verified = app.texts().join("\n");
  expect(verified).toContain("Ed25519 signature ok");
  expect(verified).toContain("replay rejected");

  await app.press("Remove & rotate");
  await app.waitUntil(() => app.texts().join("\n").includes("content key rotated"));
  expect(app.texts().join("\n")).toContain("re-wrapped");
  await app.press("Close");
});

test("M4: iOS mobile companion renders touch tabs and shared screens", async () => {
  const app = await open("./App.tsx", { platform: "ios", width: 390, height: 844 });
  const home = app.texts().join("\n");
  expect(home).toContain("Ons");
  expect(home).toContain("Inbox");
  expect(home).toContain("Agents");

  await app.press("Tab Agents");
  expect(app.texts().join("\n")).toContain("grouped by project");
  await app.press("Tab Talk");
  expect(app.texts().join("\n")).toContain("ONS DISPATCH · NO AUTONOMOUS LOOP");
  await app.keyboard.press("escape");
  await app.press("Tab Settings");
  expect(app.texts().join("\n")).toContain("Settings");
  await app.press("Settings tab Machines & Security");
  expect(app.texts().join("\n")).toContain("REMOTE & E2EE · M4");
});

test("alignment: Agents board, Machines and Memory screens", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.press("Settings");
  await app.press("Close");
  await app.press("Agents >> nth=0");
  const agents = app.texts().join("\n");
  expect(agents).toContain("grouped by project");
  expect(agents).toContain("List renderer performance");
  expect(agents).toContain("Stripe checkout");

  await app.press("Memory >> nth=0");
  const memory = app.texts().join("\n");
  expect(memory).toContain("Memory");
  expect(memory).toContain("working memory");
  await app.press("Sync from agents");
  expect(app.texts().join("\n")).toContain("Agent map synced");
  await app.press("Save memory");
  expect(app.texts().join("\n")).toContain("Memory saved");
  await app.press("Machines >> nth=0");
  expect(app.texts().join("\n")).toContain("Connect a device");
});

test("One-style conversation view: message block, recap card and next steps", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.press("Agent demo-claude");
  const chat = app.texts().join("\n");
  expect(chat).toContain("I'll add the stripe dependency");
  expect(chat).toContain("checkout-preview.svg");
  expect(chat).toContain("Show full session · 2");
  expect(chat).toContain("Thought");
  expect(chat).toContain("2 steps");
  expect(chat).toContain("Edited package.json");
  expect(chat).toContain("Next steps");
  expect(chat).toContain("Focus terminal");
  expect(chat).toContain("Back to Inbox");

  await app.press("Terminal view");
  expect(app.texts().join("\n")).toContain("Allow npm install stripe?");
  await app.press("Chat view");
});

test("multi-device: Machines exposes the native Remote Relay client", async () => {
  const app = await openDesktop();
  await app.press("Machines");
  const screen = app.texts().join("\n");
  expect(screen).toContain("Remote Relay · Web & Mobile client");
  expect(screen).toContain("Share this device · Desktop connector");
  expect(screen).toContain("Connect relay");
  await app.press("Connect relay");
  expect(app.texts().join("\n")).toContain("Relay URL is required");
  await app.press("Share this device");
  expect(app.texts().join("\n")).toContain("Relay URL is required");
});

test("rich chat: CLI/Chat switch, tool steps and composer metadata", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");
  await app.press("Agent demo-claude");
  const chat = app.texts().join("\n");
  expect(chat).toContain("CLI");
  expect(chat).toContain("Chat");
  expect(chat).toContain("Opus 5.5");
  expect(chat).toContain("High");
  expect(chat).toContain("Manual");
  expect(chat).toContain("context 18k");
  await app.press("Terminal view");
  expect(app.texts().join("\n")).toContain("Allow npm install stripe?");
  await app.press("Chat view");
  expect(app.texts().join("\n")).toContain("I'll add the stripe dependency");
});

test("slash commands: menu, keyboard navigation, args and @ files", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");
  await app.press("Agent demo-claude");

  await app.type("id:composer-input", "/");
  let snap = app.texts().join("\n");
  expect(snap).toContain("Slash commands · 10");
  expect(snap).toContain("/model");
  expect(snap).toContain("[model]");
  expect(snap).toContain("Choose the model");
  expect(snap).toContain("↑↓ move");

  await app.type("id:composer-input", "mo");
  expect(app.texts().join("\n")).toContain("matches for “/mo”");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("/model ");
  snap = app.texts().join("\n");
  expect(snap).toContain("Model argument · /model");
  expect(snap).toContain("Default (recommended)");
  expect(snap).toContain("Sonnet 4.5");

  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toContain("/model opus");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("");
  expect(app.texts().join("\n")).toContain("Demo agents are not attached to a terminal");

  await app.type("id:composer-input", "@src/A");
  snap = app.texts().join("\n");
  expect(snap).toContain("Files · matches for “@src/a”");
  expect(snap).toContain("App.tsx");
  expect(snap).toContain("src");
  await app.keyboard.press("escape");
  expect(app.texts().join("\n")).not.toContain("Files · matches");
  await app.type("id:composer-input", "p");
  expect(app.texts().join("\n")).toContain("Files · matches for “@src/ap”");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("@src/App.tsx ");

  await app.clear("id:composer-input");
  await app.type("id:composer-input", "/cle");
  await app.keyboard.press("tab");
  expect(app.value("id:composer-input")).toBe("/clear ");
  expect(app.texts().join("\n")).not.toContain("Slash commands");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("");
});

test("full session toggle and timeline panel", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");
  await app.press("Agent demo-claude");

  expect(app.texts().join("\n")).toContain("Show full session · 2");
  await app.press("Show full session · 2");
  expect(app.texts().join("\n")).toContain("Full session · 2 messages");

  await app.press("Timeline");
  let snap = app.texts().join("\n");
  expect(snap).toContain("Timeline");
  expect(snap).toContain("1 prompt");
  expect(snap).toContain("Add Stripe checkout with the payment link flow.");
  expect(snap).toContain("1 file");
  expect(snap).toContain("1 command");
  expect(snap).toContain("↓ 1.3k tokens");

  await app.press("Prompt #1");
  snap = app.texts().join("\n");
  expect(snap).toContain("Changed");
  expect(snap).toContain("stripe-checkout/package.json");
  expect(snap).toContain("I'll add the stripe dependency");

  await app.press("Close timeline");
  expect(app.texts().join("\n")).not.toContain("1 prompt");
});

test("edge preview helpers: coding agent kinds, status groups and latest session info", async () => {
  const base: Agent = {
    name: "a",
    kind: "claude",
    status: "blocked",
    paneId: "w1:p1",
    workspaceId: "w1",
    tabId: "t1",
    cwd: "/Users/you/code/checkout",
    title: "Claude Code",
    focused: false,
    revision: 1,
    sessionKind: "claude",
    sessionId: "sess-claude-123456",
  };
  const agents: Agent[] = [
    { ...base, name: "claude-a", status: "blocked", focused: true },
    { ...base, name: "codex-b", kind: "codex", status: "done" },
    { ...base, name: "pi-c", kind: "pi", status: "working" },
    { ...base, name: "opencode-d", kind: "opencode", status: "idle" },
  ];
  expect(codingAgentKindLabel("claude")).toBe("Claude Code");
  expect(codingAgentKindLabel("codex")).toBe("Codex");
  expect(codingAgentKindLabel("opencode")).toBe("OpenCode");
  expect(edgePanelFitsAbove(900, 42, 260, 0, 1000)).toBe(true);
  expect(edgePanelFitsAbove(500, 42, 260, 0, 1000)).toBe(false);
  expect(edgePanelFitsAbove(900, 42, 260, 800, 1000)).toBe(false);

  const counts = edgeStatusCounts(agents);
  expect(counts.blocked).toBe(1);
  expect(counts.working).toBe(1);
  expect(counts.done).toBe(1);
  expect(counts.idle).toBe(1);
  expect(edgeAgentsForStatus(agents, "blocked").map((a) => a.name)).toEqual(["claude-a"]);

  const recap: Recap = {
    title: "Stripe checkout",
    summary: "Waiting for approval to install the Stripe SDK.",
    metrics: [],
    nextSteps: [],
    redacted: false,
    truncated: false,
    chars: 10,
  };
  const info = latestSessionInfo(agents[0], recap);
  expect(info.title).toBe("Stripe checkout");
  expect(info.summary).toContain("Waiting for approval");
  const fallback = latestSessionInfo(agents[2], null);
  expect(fallback.title).toBe("Claude Code");
  expect(fallback.summary).toContain("Working on the current turn");
});

test("ANSI parser: colors, bold, resets and trailing-space trimming", () => {
  const spans = parseAnsi("\x1b[1;38;2;255;0;128mHello\x1b[0m plain  \r\n\x1b[38;5;39mnext\x1b[0m");
  expect(spans[0].text).toBe("Hello");
  expect(spans[0].bold).toBe(true);
  expect(spans[0].color).toBe("#ff0080");
  expect(spans.map((s) => s.text).join("")).toBe("Hello plain\nnext");
  expect(spans.some((s) => s.color === "#00afff")).toBe(true);
});


test("display styles: default, frosted and glass expose distinct theme tokens", () => {
  setDisplayStyle("default");
  const solidBg = C.bg;
  const solidPanel = C.panel;
  expect(C.blur).toBe(undefined);
  expect(C.glassEffect).toBe("none");

  setDisplayStyle("frosted");
  expect(displayStyle()).toBe("frosted");
  expect(C.bg).not.toBe(solidBg);
  expect(C.panel).not.toBe(solidPanel);
  expect(C.blur).toContain("blur(");
  expect(C.windowBg).toContain("linear-gradient");
  expect(C.glassEffect).toBe("none");

  setDisplayStyle("glass");
  expect(C.glassEffect).toBe("regular");
  expect(C.glassCard).toBe("clear");
  expect(C.glassTint).toBeTruthy();
  expect((C.cardShadow ?? []).length).toBeGreaterThan(1);
  expect(C.ambient1).toContain("radial-gradient");

  setDisplayStyle("default");
});

test("display styles: Settings switches Default, Frosted and Glass", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  expect(app.texts().join("\n")).toContain("DISPLAY STYLE");
  expect(app.texts().join("\n")).toContain("Solid graphite surfaces");
  await app.press("Display style Frosted");
  await app.press("Display style Glass");
  await app.press("Display style Default");
  expect(app.texts().join("\n")).toContain("Default");
  await app.press("Close");
});


test("P0: composer attachments and stop/kill controls", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.press("Agent demo-claude");
  app.onPick((req) => req.kind === "files"
    ? [{ name: "notes.txt", type: "text/plain", data: new Uint8Array([104, 105, 33]) }]
    : null);
  await app.press("label:Attach files");
  await app.waitUntil(() => app.texts().join("\n").includes("notes.txt"), { timeout: 1500 });
  expect(app.texts().join("\n")).toContain("1 KB");
  await app.type("id:composer-input", "please read this");
  await app.press("label:Send");
  expect(app.texts().join("\n")).toContain("reply + 1 file");
  await app.waitUntil(() => app.texts().join("\n").includes("with 1 attachment"));
  expect(app.texts().join("\n")).not.toContain("notes.txt");

  await app.press("Stop");
  await app.waitUntil(() => app.texts().join("\n").includes("Stopped demo agent demo-claude"));
  await app.press("Kill");
  await app.waitUntil(() => app.texts().join("\n").includes("Kill this agent?"));
  await app.press("Cancel");
  expect(app.texts().join("\n")).not.toContain("Kill this agent?");
  await app.press("Kill");
  await app.press("Kill agent");
  await app.waitUntil(() => app.texts().join("\n").includes("Killed demo agent demo-claude"));
});

test("P0: notification settings and router folder browser", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  expect(app.texts().join("\n")).toContain("NOTIFICATIONS");
  await app.press("Notifications: on");
  expect(app.texts().join("\n")).toContain("Notifications: off");
  await app.press("Notifications: off");
  await app.press("Close");
  await app.keyboard.press("mod+shift+r");
  await app.waitUntil(() => app.texts().join("\n").includes("NEW AGENT FOLDER"));
  expect(app.texts().join("\n")).toContain("Use current folder");
});


test("edge alert ordering: newly blocked agent is shown first in preview", () => {
  const base: Agent = {
    name: "a",
    kind: "claude",
    status: "blocked",
    paneId: "w1:p1",
    workspaceId: "w1",
    tabId: "t1",
    cwd: "/tmp/a",
    title: "A",
    focused: false,
    revision: 1,
    sessionKind: "claude",
    sessionId: "",
  };
  const list = [
    { ...base, name: "claude-a" },
    { ...base, name: "codex-b" },
    { ...base, name: "pi-c" },
  ];
  expect(prioritizeEdgeAgent(list, "pi-c").map((a) => a.name)).toEqual(["pi-c", "claude-a", "codex-b"]);
  expect(prioritizeEdgeAgent(list, "claude-a").map((a) => a.name)).toEqual(["claude-a", "codex-b", "pi-c"]);
  expect(prioritizeEdgeAgent(list, null).map((a) => a.name)).toEqual(["claude-a", "codex-b", "pi-c"]);
});


test("slash /model opens the argument picker instead of sending a no-op", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");
  await app.press("Agent demo-claude");

  await app.type("id:composer-input", "/model");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("/model ");
  expect(app.texts().join("\n")).toContain("Model argument · /model");
  expect(app.texts().join("\n")).not.toContain("Demo agents are not attached to a terminal");
  await app.keyboard.press("down");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("/model opus ");
  await app.keyboard.press("escape");
});


test("slash helpers classify required args and interactive TUI commands", () => {
  expect(slashCommandName("/model group/auto[1m]")).toBe("model");
  expect(slashCommandName("hello")).toBe("");
  expect(slashCommandRequiresArg("<path>")).toBe(true);
  expect(slashCommandRequiresArg("[PR]")).toBe(false);
  expect(isInteractiveSlashCommand("/config")).toBe(true);
  expect(isInteractiveSlashCommand("/model group/auto[1m]")).toBe(false);
  expect(isInteractiveSlashCommand("/status")).toBe(false);
});

test("slash commands: required args wait for input, interactive commands switch to CLI", async () => {
  const app = await openDesktop();
  await app.press("Settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");
  await app.press("Agent demo-claude");

  await app.type("id:composer-input", "/add-dir");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("/add-dir ");
  expect(app.texts().join("\n")).not.toContain("Demo agents are not attached to a terminal");

  await app.type("id:composer-input", "src");
  await app.keyboard.press("enter");
  expect(app.value("id:composer-input")).toBe("");
  expect(app.texts().join("\n")).toContain("Demo agents are not attached to a terminal");

  await app.press("Terminal view");
  expect(app.texts().join("\n")).toContain("TUI KEYS");
  expect(app.texts().join("\n")).toContain("←");
  expect(app.texts().join("\n")).toContain("→");
});
