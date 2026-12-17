import { Scroll, Text, View } from "nsh";
import { Avatar, Btn, C, Card, KeyCap, Label, Pill } from "./components";
import {
  agentColor,
  cleanTail,
  defaultOptions,
  extractQuestion,
  projectName,
  shortPath,
  STATUS_COLORS,
  STATUS_LABELS,
  threadTitle,
  type Agent,
  type Recap,
} from "./model";
import type { OneStore } from "./store";

function OptionRow(props: { optionKey: string; label: string; recommended: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      accessibilityLabel={`Reply ${props.optionKey} ${props.label}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.recommended ? "#4A3512" : "#1E2430" }}
      activeStyle={{ opacity: 0.75 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 9,
        backgroundColor: props.recommended ? C.amberSoft : "#151922",
        borderWidth: 1,
        borderColor: props.recommended ? "#6B4D1B" : C.border,
      }}
    >
      <KeyCap label={props.optionKey} active={props.recommended} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: 12.5, fontWeight: props.recommended ? "700" : "500", color: props.recommended ? "#FFE1AD" : C.text }}>
          {props.label}
        </Text>
        <If when={props.recommended}>
          <Text style={{ fontSize: 10, color: "#D9B777" }}>Recommended — you usually approve this kind of step</Text>
        </If>
      </View>
      <Text style={{ fontSize: 10, color: props.recommended ? C.amber : C.faint }}>send</Text>
    </View>
  );
}

function kindIcon(kind: string): { icon: string; color: string } {
  switch (kind) {
    case "done": return { icon: "✓", color: C.green };
    case "question": return { icon: "?", color: C.amber };
    case "action": return { icon: "→", color: C.accent };
    case "warning": return { icon: "!", color: C.amber };
    case "error": return { icon: "✗", color: C.red };
    case "waiting": return { icon: "◷", color: C.muted };
    default: return { icon: "•", color: C.accent };
  }
}

function recapItems(recap: Recap | null): Array<{ kind: string; text: string }> {
  if (!recap) return [];
  if (recap.items && recap.items.length > 0) return recap.items;
  return [{ kind: "done", text: recap.summary }];
}

function InboxCard(props: { store: OneStore; index: number }) {
  const s = props.store;
  const agent = () => {
    const list = s.queue();
    return list[Math.min(props.index, Math.max(0, list.length - 1))];
  };
  const active = () => s.inboxIndex() === props.index;
  const isBlocked = () => agent()?.status === "blocked";
  const opts = () => {
    const parsed = s.options();
    return parsed.length > 0 ? parsed : defaultOptions();
  };
  const recapBody = () => s.recapFor(agent());
  const title = () => threadTitle(agent(), recapBody());
  const question = () => extractQuestion(s.tail());
  const preview = () => cleanTail(s.tail(), 8);

  return (
    <If when={agent()}>
      <Card
        selectable
        active={active()}
        onPress={() => {
          s.inboxIndex.set(props.index);
          s.refresh(false);
        }}
        style={{
          borderColor: active() ? C.accent : isBlocked() ? "#4A3715" : C.border,
          padding: 14,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Avatar label={(agent()?.kind ?? "ai").slice(0, 2)} color={agentColor(agent()?.name ?? "")} size={34} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 14.5, fontWeight: "800", color: C.text, letterSpacing: -0.2 }}>{title()}</Text>
              <Pill label={projectName(agent().cwd)} color={C.soft} bg="#1D2330" />
              <Pill label={agent().kind} />
            </View>
            <Text style={{ fontSize: 10.5, color: C.faint }}>
              {agent().name} · {shortPath(agent().cwd)}
            </Text>
          </View>
          <View style={{ alignItems: "flex-end", gap: 3 }}>
            <Pill
              label={STATUS_LABELS[agent().status]}
              color={STATUS_COLORS[agent().status]}
              bg={isBlocked() ? C.amberSoft : "#161B25"}
            />
            <If when={!isBlocked() && recapBody()?.completionProbability != null}>
              <Text style={{ fontSize: 9.5, color: C.muted, fontFamily: C.mono }}>
                {Math.round((recapBody()?.completionProbability ?? 0) * 100)}% complete
              </Text>
            </If>
          </View>
        </View>

        <If when={isBlocked()}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
              <Label style={{ color: C.amber }}>NEEDS YOU · WAITING FOR YOU</Label>
            </View>
            <View
              selectable
              style={{
                paddingHorizontal: 11,
                paddingVertical: 9,
                borderRadius: 9,
                backgroundColor: "#1A1409",
                borderWidth: 1,
                borderColor: "#5A4218",
              }}
            >
              <Text style={{ fontSize: 13, lineHeight: 19, fontWeight: "600", color: "#FFE1AD", userSelect: "text", cursor: "text" }}>
                {question()}
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <Each of={opts()} key={(o) => o.key}>
                {(opt, i) => (
                  <View>
                    <OptionRow
                      optionKey={opt().key}
                      label={opt().label}
                      recommended={i() === 0}
                      onPress={() => s.quickReply(opt().key)}
                    />
                  </View>
                )}
              </Each>
            </View>
            <Text style={{ fontSize: 10.5, color: C.faint }}>
              Press 1 / 2 / 3 to reply · Esc takes it back within 1.5s · E leaves the Inbox, and the agent keeps running in the background.
            </Text>
          </View>
        </If>

        <If when={!isBlocked()}>
          <View style={{ gap: 9 }}>
            <If when={recapBody() !== null}>
              <View style={{ gap: 8 }}>
                <View style={{ gap: 6 }}>
                  <Each of={recapItems(recapBody())} key="index">
                    {(item) => (
                      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                        <Text style={{ width: 14, fontSize: 12.5, fontWeight: "800", color: kindIcon(item().kind).color, lineHeight: 19 }}>
                          {kindIcon(item().kind).icon}
                        </Text>
                        <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 19, color: item().kind === "info" ? C.soft : C.text, userSelect: "text", cursor: "text" }}>
                          {item().text}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>

                <If when={(recapBody()?.metrics?.length ?? 0) > 0}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Each of={recapBody()?.metrics ?? []} key="index">
                      {(m) => (
                        <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: "#1B2A22", borderWidth: 1, borderColor: "#244434" }}>
                          <Text style={{ fontSize: 11, fontWeight: "700", color: "#8CE5B0", fontFamily: C.mono }}>{m()}</Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                <If when={recapBody()?.completionProbability != null}>
                  <View style={{ gap: 4 }}>
                    <View style={{ height: 4, borderRadius: 2, backgroundColor: "#1E2430", overflow: "hidden" }}>
                      <View
                        style={{
                          height: 4,
                          borderRadius: 2,
                          width: `${Math.round((recapBody()?.completionProbability ?? 0) * 100)}%`,
                          backgroundColor: (recapBody()?.completionProbability ?? 0) >= 0.8 ? C.green : C.amber,
                        }}
                      />
                    </View>
                  </View>
                </If>

                <If when={(recapBody()?.nextSteps?.length ?? 0) > 0}>
                  <View style={{ gap: 6 }}>
                    <Label>NEXT STEPS</Label>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <Each of={recapBody()?.nextSteps ?? []} key="index">
                        {(step) => <Btn label={`→ ${step()}`} tone="accent" small onPress={() => s.nextStep(step())} />}
                      </Each>
                    </View>
                  </View>
                </If>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <If when={s.aiBusy() === agent().name}>
                    <Pill label="AI RECAP…" color="#A9CBFF" bg={C.accentSoft} />
                  </If>
                  <If when={recapBody()?.usedLlm}>
                    <Pill label={`AI · ${recapBody()?.provider}/${recapBody()?.model}`} color="#A9CBFF" bg={C.accentSoft} />
                  </If>
                  <If when={recapBody()?.fallback}>
                    <Pill label="LOCAL FALLBACK" color="#FFD48A" bg={C.amberSoft} />
                  </If>
                  <If when={recapBody()?.redacted}>
                    <Pill label="REDACTED" color="#9BE7B7" bg={C.greenSoft} />
                  </If>
                </View>
                <If when={!!recapBody()?.error}>
                  <Text style={{ fontSize: 10.5, color: "#FFD48A" }}>
                    AI provider fallback: {recapBody()?.error}
                  </Text>
                </If>
              </View>
            </If>

            <If when={recapBody() === null}>
              <View selectable style={{ backgroundColor: "#0B0D12", borderRadius: 8, padding: 10, borderWidth: 1, borderColor: "#1E2430" }}>
                <Text style={{ fontSize: 11, lineHeight: 16, color: "#B9C2D3", fontFamily: C.mono, userSelect: "text", cursor: "text" }}>
                  {preview() || "Agent finished. Open it to read the conversation."}
                </Text>
              </View>
            </If>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ fontSize: 10.5, color: C.faint, flex: 1 }}>
                Recap built locally from the session tail · secrets redacted before leaving this machine
              </Text>
              <Btn label="Open chat" tone="ghost" small onPress={() => s.selectAgent(agent().name)} />
            </View>
          </View>
        </If>
      </Card>
    </If>
  );
}

export function InboxView(props: { store: OneStore }) {
  const s = props.store;
  const q = () => s.queue();
  const waiting = () => q().filter((a) => a.status === "blocked").length;
  const done = () => q().filter((a) => a.status === "done").length;
  const working = () => s.agents().filter((a) => a.status === "working").length;

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View
        style={{
          paddingHorizontal: 22,
          paddingTop: 16,
          paddingBottom: 12,
          borderBottomWidth: 1,
          borderBottomColor: C.border,
          gap: 9,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={{ fontSize: 21, fontWeight: "800", color: C.text, letterSpacing: -0.4 }}>Inbox</Text>
            <Text style={{ fontSize: 12, color: C.muted }}>
              {q().length === 0
                ? `${working()} agent${working() === 1 ? "" : "s"} working · Inbox for every agent, with answers right here`
                : `${waiting()} waiting for approval · ${done()} done · ${q().length} in queue`}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <KeyCap label="J" />
          <KeyCap label="K" />
          <Text style={{ fontSize: 11, color: C.muted }}>previous / next agent</Text>
          <View style={{ width: 6 }} />
          <KeyCap label="1" />
          <KeyCap label="2" />
          <KeyCap label="3" />
          <Text style={{ fontSize: 11, color: C.muted }}>reply</Text>
          <View style={{ width: 6 }} />
          <KeyCap label="E" />
          <Text style={{ fontSize: 11, color: C.muted }}>archive</Text>
          <View style={{ width: 6 }} />
          <KeyCap label="Esc" />
          <Text style={{ fontSize: 11, color: C.muted }}>take it back</Text>
        </View>
      </View>

      <If when={q().length === 0}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 28,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: C.greenSoft,
              borderWidth: 1,
              borderColor: "#1F5136",
            }}
          >
            <Text style={{ fontSize: 25, color: C.green, fontWeight: "700" }}>✓</Text>
          </View>
          <Text style={{ fontSize: 18, fontWeight: "800", color: C.text }}>All clear, for now.</Text>
          <Text style={{ fontSize: 13, fontWeight: "600", color: C.soft }}>Inbox zero, without lifting a finger.</Text>
          <Text style={{ fontSize: 12.5, color: C.muted, textAlign: "center", lineHeight: 19, maxWidth: 440 }}>
            Agents that need you wait here. Finished turns show their recap and next steps here, and Done puts them
            back on the right edge for now.
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
            <Btn
              label={s.demo() ? "Exit sample inbox" : "Preview sample inbox"}
              primary={!s.demo()}
              onPress={s.toggleDemo}
            />
            <If when={s.agents().length > 0}>
              <Btn label={`Open ${s.agents()[0].name}`} onPress={() => s.selectAgent(s.agents()[0].name)} />
            </If>
            <Btn label="Agents" onPress={s.openAgents} />
          </View>
        </View>
      </If>

      <If when={q().length > 0}>
        <Scroll style={{ flex: 1 }} contentStyle={{ padding: 20, gap: 12, paddingBottom: 96 }}>
          <Each of={q()} key={(a) => `${a.name}:${a.status}:${a.revision}`}>
            {(_, i) => (
              <View>
                <InboxCard store={s} index={i()} />
              </View>
            )}
          </Each>
        </Scroll>
      </If>
    </View>
  );
}
