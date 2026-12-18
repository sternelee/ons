import { Image, Text, View, Scroll } from "nsh";
import { Input } from "nsh/base";
import { Btn, C, Label, Pill } from "./components";
import { AppIcons, Lucide } from "./icons";
import type { OneStore } from "./store";

const SUGGESTIONS = [
  "Review the latest diff and run the tests",
  "Fix the failing test in the current project",
  "Start a new codex agent to audit auth",
];

export function RouterPanel(props: { store: OneStore }) {
  const s = props.store;
  const cfg = () => s.llmConfig();
  const decision = () => s.routerResult();
  const providerLabel = () => {
    const c = cfg();
    if (!c.configured) return "LOCAL RULES";
    return c.provider === "claude-cli" ? "CLAUDE CLI" : "LLM";
  };
  const decisionLabel = () => {
    const d = decision();
    if (!d) return "";
    if (d.action === "send") return "SEND TO EXISTING AGENT";
    if (d.action === "new_agent") return "NEW AGENT";
    return "IGNORE";
  };
  const dispatchLabel = () => {
    const d = decision();
    if (!d) return "Dispatch";
    if (d.action === "send") return `Dispatch to ${d.target}`;
    if (d.action === "new_agent") return `Start ${d.suggestedKind || "claude"} agent & dispatch`;
    return "Dismiss";
  };
  const decisionColor = () => {
    const d = decision();
    if (!d) return C.soft;
    if (d.action === "send") return C.accent;
    if (d.action === "new_agent") return C.green;
    return C.muted;
  };

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        backgroundColor: C.scrim,
        alignItems: "center",
        justifyContent: "center",
        padding: 28,
        zIndex: 105,
      }}
    >
      <View
        style={{
          width: 700,
          maxWidth: "100%",
          maxHeight: "92%",
          backgroundColor: C.panel,
          backdropFilter: C.blur,
          glassEffect: C.glassEffect,
          glassTintColor: C.glassTint,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: C.borderStrong,
          overflow: "hidden",
          boxShadow: C.modalShadow ?? [{ x: 0, y: 20, blur: 44, color: "#00000066" }],
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.border }}>
          <Text style={{ fontSize: 16, fontWeight: "800", color: C.text, flex: 1 }}>Router</Text>
          <Pill
            label={providerLabel()}
            color={cfg().configured ? "#ECECEF" : "#FFD48A"}
            bg={cfg().configured ? C.accentSoft : C.amberSoft}
          />
          <Text style={{ fontSize: 10.5, color: C.faint }}>
            {cfg().configured ? `${cfg().provider} · ${cfg().model}` : "configure a BYOK provider in Settings"}
          </Text>
          <Btn label="Close" small onPress={s.closeRouter} />
        </View>

        <Scroll style={{ maxHeight: 640 }} contentStyle={{ padding: 20, gap: 14 }}>
          <View style={{ gap: 6 }}>
            <Label>ONS DISPATCH · NO AUTONOMOUS LOOP</Label>
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>
              Describe the intent. Ons sends a single request to one agent and returns a receipt, then stops.
              Intent and each agent's terminal tail are redacted locally before leaving this machine.
            </Text>
          </View>

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Btn
                label={s.captureBusy() ? "Selecting region…" : "Point at it · capture region"}
                tone="accent"
                small
                disabled={s.captureBusy()}
                onPress={s.captureRegion}
              />
              <Btn
                label={s.speechBusy() ? "Listening…" : "Voice · 5s"}
                tone="accent"
                small
                disabled={s.speechBusy()}
                onPress={s.speechListen}
              />
              <If when={s.pointPath() !== null}>
                <Btn label="Remove screenshot" small onPress={s.clearPoint} />
              </If>
              <Text style={{ fontSize: 10.5, color: C.faint }}>
                {s.platform().isMacos
                  ? "Point at it uses screencapture -i; Voice uses macOS Speech locally."
                  : "Point at it and local STT are macOS-only."}
              </Text>
            </View>

            <If when={s.pointPath() !== null}>
              <View style={{ flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap", padding: 10, borderRadius: 10, backgroundColor: C.subtleBg, borderWidth: 1, borderColor: C.border }}>
                <Image
                  src={`file://${s.pointPath()}`}
                  style={{ width: 180, height: 104, borderRadius: 8, backgroundColor: "#080A0E" }}
                />
                <View style={{ flex: 1, gap: 4 }}>
                  <Pill label="POINT AT IT · SCREENSHOT ATTACHED" color="#ECECEF" bg={C.accentSoft} />
                  <Text style={{ fontSize: 10.5, color: C.muted, fontFamily: C.mono }}>
                    {s.pointPath()}
                  </Text>
                  <Text style={{ fontSize: 11, color: C.faint }}>
                    The capture stays local. The router adds it as Point at it context.
                  </Text>
                </View>
              </View>
            </If>

            <If when={s.voiceError() !== null}>
              <View style={{ padding: 9, borderRadius: 8, backgroundColor: C.amberSoft, borderWidth: 1, borderColor: "#5A4218", gap: 6 }}>
                <Text style={{ fontSize: 11.5, color: "#FFD48A" }}>{s.voiceError()}</Text>
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  <Btn label="Open Screen Recording settings" small onPress={() => s.openPermission("screen")} />
                  <Btn label="Open Microphone settings" small onPress={() => s.openPermission("microphone")} />
                  <Btn label="Open Speech settings" small onPress={() => s.openPermission("speech")} />
                </View>
              </View>
            </If>

            <Input
              testID="router-input"
              value={s.routerDraft()}
              onChange={(e) => s.routerDraft.set(e.value)}
              placeholder="e.g. Review the Stripe checkout diff and run the tests"
              multiline
              submitBehavior="newline"
              focusStyle={{ borderColor: "#6E6E76" }}
              style={{
                height: 92,
                padding: 11,
                borderRadius: 10,
                backgroundColor: C.inputBg,
                borderWidth: 1,
                borderColor: C.border,
                fontSize: 13.5,
                lineHeight: 20,
                color: C.text,
                placeholderColor: C.faint,
                caretColor: C.accent,
                selectionColor: "rgba(91,157,255,0.3)",
              }}
            />
            <View style={{ gap: 6, padding: 10, borderRadius: 10, backgroundColor: C.subtleBg, borderWidth: 1, borderColor: C.border }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <Lucide icon={AppIcons.FolderOpen} size={14} color={C.accent} />
                <Label>NEW AGENT FOLDER</Label>
                <Text style={{ fontSize: 11, color: C.soft, fontFamily: C.mono, flex: 1, numberOfLines: 1 }}>
                  {s.routerFolder() || "default (home / selected workspace)"}
                </Text>
                <Btn label="Use current folder" small tone="accent" onPress={() => s.routerFolder.set(s.routerFolderPath())} />
                <If when={s.routerFolder() !== s.routerFolderPath()}>
                  <Btn label="Set folder" small onPress={() => s.routerFolder.set(s.routerFolderPath())} />
                </If>
                <If when={s.routerFolderParent() !== null}>
                  <Btn label="Up" small onPress={() => s.browseRouterFolder(s.routerFolderParent() || "")} />
                </If>
                <Btn label={s.routerFolderLoading() ? "Loading…" : "Refresh"} small onPress={() => s.browseRouterFolder(s.routerFolderPath())} />
              </View>
              <Scroll style={{ maxHeight: 86 }} contentStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                <Each of={s.routerFolders()} key={(f) => f.path}>
                  {(folder) => (
                    <View
                      role="button"
                      accessibilityLabel={`Folder ${folder().name}`}
                      onPress={() => {
                        s.browseRouterFolder(folder().path);
                        s.routerFolder.set(folder().path);
                      }}
                      hoverStyle={{ backgroundColor: C.hoverBg }}
                      style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7, backgroundColor: s.routerFolder() === folder().path ? C.accentSoft : C.card, borderWidth: 1, borderColor: s.routerFolder() === folder().path ? C.accent : C.border }}
                    >
                      <Text style={{ fontSize: 11, color: s.routerFolder() === folder().path ? C.text : C.soft }}>{folder().name}</Text>
                    </View>
                  )}
                </Each>
                <If when={s.routerFolders().length === 0 && !s.routerFolderLoading()}>
                  <Text style={{ fontSize: 10.5, color: C.faint }}>No subfolders here.</Text>
                </If>
              </Scroll>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Each of={SUGGESTIONS} key="index">
                {(text) => (
                  <Btn
                    label={text()}
                    small
                    tone="ghost"
                    onPress={() => {
                      s.routerDraft.set(text());
                      s.routerResult.set(null);
                      s.routerError.set(null);
                    }}
                  />
                )}
              </Each>
              <View style={{ flex: 1 }} />
              <Text style={{ fontSize: 10.5, color: C.faint }}>
                {s.allAgents().length} agent{s.allAgents().length === 1 ? "" : "s"} in context
              </Text>
              <Btn label={s.routerBusy() ? "Routing…" : "Route request"} primary onPress={s.runRoute} disabled={s.routerBusy()} />
            </View>
          </View>

          <If when={s.routerError() !== null}>
            <View style={{ padding: 10, borderRadius: 9, backgroundColor: C.redSoft, borderWidth: 1, borderColor: "#5A2424" }}>
              <Text style={{ fontSize: 12, color: "#FFB3B3" }}>{s.routerError()}</Text>
            </View>
          </If>

          <If when={decision() !== null}>
            <View style={{ backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.borderStrong, padding: 14, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Pill label={decisionLabel()} color={decisionColor()} bg="#2F2F33" />
                <If when={decision()?.action !== "ignore"}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: C.text }}>
                    {decision()?.action === "send" ? decision()?.target : `${decision()?.suggestedKind || "claude"} agent`}
                  </Text>
                </If>
                <View style={{ flex: 1 }} />
                <Pill
                  label={decision()?.usedLlm ? `LLM · ${decision()?.provider}/${decision()?.model}` : decision()?.fallback ? "LOCAL FALLBACK" : "LOCAL RULES"}
                  color={decision()?.usedLlm ? "#ECECEF" : decision()?.fallback ? "#FFD48A" : C.soft}
                  bg={decision()?.usedLlm ? C.accentSoft : decision()?.fallback ? C.amberSoft : "#343438"}
                />
                <Text style={{ fontSize: 11, color: C.muted, fontFamily: C.mono }}>
                  {Math.round((decision()?.confidence ?? 0) * 100)}%
                </Text>
              </View>

              <View style={{ gap: 3 }}>
                <Label>WHY</Label>
                <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>{decision()?.reason}</Text>
              </View>

              <If when={(decision()?.prompt ?? "").length > 0}>
                <View style={{ gap: 3 }}>
                  <Label>PROMPT TO SEND</Label>
                  <View selectable style={{ backgroundColor: C.codeBg, borderRadius: 8, borderWidth: 1, borderColor: C.border, padding: 10 }}>
                    <Text style={{ fontSize: 12.5, lineHeight: 18, color: "#ECECEF", fontFamily: C.mono, userSelect: "text", cursor: "text" }}>
                      {decision()?.prompt}
                    </Text>
                  </View>
                </View>
              </If>

              <If when={!!decision()?.error}>
                <Text style={{ fontSize: 11, color: "#FFD48A" }}>Fallback reason: {decision()?.error}</Text>
              </If>

              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ fontSize: 10.5, color: C.faint, flex: 1 }}>
                  Dispatch enters the 1.5s undo buffer, then sends through herdr. Ons dispatch → one receipt → stop.
                </Text>
                <Btn label="Cancel" onPress={s.closeRouter} />
                <Btn
                  label={dispatchLabel()}
                  primary={decision()?.action !== "ignore"}
                  tone={decision()?.action === "ignore" ? "default" : undefined}
                  onPress={s.dispatchRoute}
                />
              </View>
            </View>
          </If>

          <View style={{ backgroundColor: C.subtleBg, borderRadius: 10, borderWidth: 1, borderColor: C.border, padding: 12, gap: 5 }}>
            <Label>ROUTING CONTEXT</Label>
            <Text style={{ fontSize: 11.5, lineHeight: 18, color: C.muted }}>
              Each agent is sent with name, kind, status, cwd and a redacted terminal tail (max 7 lines).
              The router only decides one destination; it cannot run tools, spawn loops or reply on its own.
            </Text>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
