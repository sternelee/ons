// Headless UI tests for One's inbox, undo buffer and diagnostics.
import { expect, open, test } from "nsh/test";

test("opens One with herdr, previews the inbox and undoes a reply", async () => {
  const app = await open("./App.tsx");
  expect(app.texts().join("\n")).toContain("Inbox");
  expect(app.texts().join("\n")).toContain("One — Agent Control Plane");

  await app.press("Settings");
  expect(app.texts()).toContain("Settings & diagnostics");
  expect(app.texts()).toContain("SECURITY POSTURE");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  expect(app.texts()).toContain("demo-claude");
  expect(app.texts()).toContain("WAITING FOR YOU");
  expect(app.texts().join("\n")).toContain("Allow npm install stripe?");

  // Quick reply enters the 1.5s buffer and Esc takes it back.
  await app.keyboard.press("1");
  expect(app.texts().join("\n")).toContain("Sending");
  expect(app.texts().join("\n")).toContain("Take it back");
  await app.keyboard.press("escape");
  expect(app.texts().join("\n")).toContain("Taken back");

  // J moves to the Done card with its Visual Recap and Next Steps.
  await app.keyboard.press("j");
  expect(app.texts()).toContain("demo-codex");
});

test("archives an inbox card with E", async () => {
  const app = await open("./App.tsx");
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
  const app = await open("./App.tsx");

  await app.press("Settings");
  expect(app.texts().join("\n")).toContain("AI PROVIDER · BYOK");
  expect(app.texts().join("\n")).toContain("Save AI settings");
  await app.press("Clear history & recaps");
  await app.press("Enable sample inbox");
  await app.press("Close");

  await app.keyboard.press("mod+shift+r");
  expect(app.texts().join("\n")).toContain("ONE DISPATCH · NO AUTONOMOUS LOOP");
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
  const app = await open("./App.tsx");
  await app.press("Settings");
  const settings = app.texts().join("\n");
  expect(settings).toContain("MACOS NATIVE EXPERIENCE · M3");
  expect(settings).toContain("Accessibility:");
  expect(settings).toContain("Screen Recording:");
  expect(settings).toContain("Local STT:");
  expect(settings).toContain("Edge HUD: floating NSH overlay window");
  await app.press("Close");

  await app.keyboard.press("mod+shift+r");
  const router = app.texts().join("\n");
  expect(router).toContain("Point at it · capture region");
  expect(router).toContain("Voice · 5s");
  expect(router).toContain("Point at it uses screencapture -i");
});
