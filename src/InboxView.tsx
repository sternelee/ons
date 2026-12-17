import { Text, View, Scroll } from "nsh";
import { Btn, C, Card, Dot, KeyCap, Label, Pill } from "./components";
import {
  cleanTail,
  defaultOptions,
  projectName,
  shortPath,
  STATUS_COLORS,
  STATUS_LABELS,
} from "./model";
import type { OneStore } from "./store";

function OptionRow(props: { optionKey: string; label: string; index: number; onPress: () => void; active: boolean }) {
  return (
    <View
      role="button"
      accessibilityLabel={`Reply ${props.optionKey} ${props.label}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: props.active ? "#4A3512" : "#1E2430" }}
      activeStyle={{ opacity: 0.75 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: props.active ? C.amberSoft : "#151922",
        borderWidth: 1,
        borderColor: props.active ? "#6B4D1B" : C.border,
      }}
    >
      <KeyCap label={props.optionKey} active={props.active} />
      <Text
        style={{
          flex: 1,
          fontSize: 12.5,
          fontWeight: props.active ? "700" : "500",
          color: props.active ? "#FFE1AD" : C.text,
        }}
      >
        {props.label}
      </Text>
      <Text style={{ fontSize: 10, color: props.active ? C.amber : C.faint }}>send</Text>
    </View>
  );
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
  const preview = () => cleanTail(s.tail(), 9);
  const recapBody = () => s.recapFor(agent());

  return (
    <If when={agent()}>
      <Card
        active={active()}
        onPress={() => {
          s.inboxIndex.set(props.index);
          s.refresh(false);
        }}
        style={{
          borderColor: active() ? C.accent : isBlocked() ? "#4A3715" : C.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Dot status={agent().status} size={9} />
          <Text style={{ fontSize: 14, fontWeight: "700", color: C.text }}>{agent().name}</Text>
          <Pill label={agent().kind} />
          <Pill label={projectName(agent().cwd)} color={C.soft} bg="#1D2330" />
          <View style={{ flex: 1 }} />
          <Text style={{ fontSize: 11, color: STATUS_COLORS[agent().status], fontWeight: "700" }}>
            {STATUS_LABELS[agent().status]}
          </Text>
        </View>
        <Text style={{ fontSize: 11, color: C.faint }}>
          {shortPath(agent().cwd)}
        </Text>

        <If when={isBlocked()}>
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: C.amber }} />
              <Label style={{ color: C.amber }}>WAITING FOR YOU</Label>
            </View>
            <If when={preview().length > 0}>
              <View
                style={{
                  backgroundColor: "#0B0D12",
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: "#1E2430",
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                }}
              >
                <Text
                 
                  style={{ fontSize: 11, lineHeight: 16, color: "#B9C2D3", fontFamily: C.mono }}
                >
                  {preview()}
                </Text>
              </View>
            </If>
            <View style={{ gap: 6 }}>
              <Each of={opts()} key={(o) => o.key}>
                {(opt, i) => (
                  <View>
                    <OptionRow
                      optionKey={opt().key}
                      label={opt().label}
                      index={i()}
                      active={i() === 0}
                      onPress={() => s.quickReply(opt().key)}
                    />
                  </View>
                )}
              </Each>
            </View>
            <Text style={{ fontSize: 10.5, color: C.faint }}>
              Press 1 / 2 / 3 to reply · Esc takes it back within 1.5s
            </Text>
          </View>
        </If>

        <If when={!isBlocked()}>
          <View style={{ gap: 8 }}>
            <If when={recapBody() !== null}>
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: C.text, flex: 1 }}>
                    {recapBody()?.title ?? ""}
                  </Text>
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
                <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.soft }}>
                  {recapBody()?.summary ?? ""}
                </Text>
                <If when={!!recapBody()?.error}>
                  <Text style={{ fontSize: 10.5, color: "#FFD48A" }}>
                    AI provider fallback: {recapBody()?.error}
                  </Text>
                </If>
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
                <If when={(recapBody()?.nextSteps?.length ?? 0) > 0}>
                  <View style={{ gap: 6 }}>
                    <Label>NEXT STEPS</Label>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      <Each of={recapBody()?.nextSteps ?? []} key="index">
                        {(step) => (
                          <Btn label={`→ ${step()}`} tone="accent" small onPress={() => s.nextStep(step())} />
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </View>
            </If>
            <If when={recapBody() === null}>
              <View style={{ backgroundColor: "#0B0D12", borderRadius: 8, padding: 10, borderWidth: 1, borderColor: "#1E2430" }}>
                <Text style={{ fontSize: 11, lineHeight: 16, color: "#B9C2D3", fontFamily: C.mono }}>
                  {preview() || "Agent finished. Open it to read the conversation."}
                </Text>
              </View>
            </If>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ fontSize: 10.5, color: C.faint, flex: 1 }}>
                Recap built locally from the session tail · secrets redacted before leaving this machine
              </Text>
              <Btn label="Open" tone="ghost" small onPress={() => s.selectAgent(agent().name)} />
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
  const onlineBots = () => s.agents().filter((a) => a.status === "working").length;

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <View
        style={{
          paddingHorizontal: 22,
          paddingTop: 18,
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
                ? `${onlineBots()} agent${onlineBots() === 1 ? "" : "s"} working · nothing needs you`
                : `${waiting()} waiting for approval · ${done()} done · ${q().length} in queue`}
            </Text>
          </View>
          <Btn label="Router" small tone="accent" onPress={s.openRouter} />
          <Btn label="Settings" small onPress={s.openSettings} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <KeyCap label="J" />
          <KeyCap label="K" />
          <Text style={{ fontSize: 11, color: C.muted }}>move</Text>
          <View style={{ width: 6 }} />
          <KeyCap label="1" />
          <KeyCap label="2" />
          <KeyCap label="3" />
          <Text style={{ fontSize: 11, color: C.muted }}>reply</Text>
          <View style={{ width: 6 }} />
          <KeyCap label="E" />
          <Text style={{ fontSize: 11, color: C.muted }}>archive</Text>
        </View>
      </View>

      <If when={q().length === 0}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <View
            style={{
              width: 54,
              height: 54,
              borderRadius: 27,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: C.greenSoft,
              borderWidth: 1,
              borderColor: "#1F5136",
            }}
          >
            <Text style={{ fontSize: 24, color: C.green, fontWeight: "700" }}>✓</Text>
          </View>
          <Text style={{ fontSize: 17, fontWeight: "700", color: C.text }}>Inbox zero</Text>
          <Text style={{ fontSize: 12.5, color: C.muted, textAlign: "center", lineHeight: 19, maxWidth: 420 }}>
            No agent is blocked or waiting for review. Every working agent stays reachable from the sidebar or the
            edge rail; Recaps appear here when a turn finishes.
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
            <Btn
              label={s.demo() ? "Exit sample inbox" : "Preview sample inbox"}
              primary={!s.demo()}
              onPress={s.toggleDemo}
            />
            <If when={s.agents().length > 0}>
              <Btn
                label={`Open ${s.agents()[0].name}`}
                onPress={() => s.selectAgent(s.agents()[0].name)}
              />
            </If>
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
