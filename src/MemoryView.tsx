// One Memory: editable working memory (User / Projects / Agent aliases /
// Learnings / Agent map), aligned with ~/.config/one/memory.md.
import { Input } from "nsh/base";
import { Text, View } from "nsh";
import { Btn, C, Label, Pill } from "./components";
import { ScreenHeader } from "./AgentsView";
import type { OneStore } from "./store";

export function MemoryView(props: { store: OneStore }) {
  const s = props.store;
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <ScreenHeader
        title="One Memory"
        subtitle="One: working memory — what you are working on, conventions, agent aliases and routing lessons. One rewrites only the Agent map section."
        store={s}
        showMachines
      />
      <View style={{ flex: 1, minHeight: 0, padding: 20, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Pill label="MARKDOWN" color="#ECECEF" bg={C.accentSoft} />
          <Text style={{ fontSize: 10.5, color: C.muted, flex: 1, fontFamily: C.mono }}>
            {s.memoryPath() || "~/.config/nsh-one/memory.md"}
          </Text>
          <If when={s.memoryDirty()}>
            <Pill label="UNSAVED" color="#FFD48A" bg={C.amberSoft} />
          </If>
          <Btn label="Sync from agents" small onPress={s.syncMemoryAgents} />
          <Btn label="Save memory" primary small onPress={s.saveMemory} />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <Label>USER</Label>
          <Label>PROJECTS</Label>
          <Label>AGENT ALIASES</Label>
          <Label>LEARNINGS</Label>
          <Label>AGENT MAP</Label>
        </View>
        <Input
          testID="memory-input"
          value={s.memoryText()}
          onChange={(e) => {
            s.memoryText.set(e.value);
            s.memoryDirty.set(true);
          }}
          multiline
          focusStyle={{ borderColor: "#6E6E76" }}
          style={{
            flex: 1,
            minHeight: 320,
            padding: 14,
            borderRadius: 11,
            backgroundColor: "#202023",
            borderWidth: 1,
            borderColor: C.border,
            fontSize: 12.5,
            lineHeight: 19,
            fontFamily: C.mono,
            color: C.text,
            placeholderColor: C.faint,
            caretColor: C.accent,
            selectionColor: "rgba(91,157,255,0.3)",
          }}
        />
        <Text style={{ fontSize: 10.5, color: C.faint }}>
          Stored locally at {s.memoryPath() || "~/.config/nsh-one/memory.md"} · saved atomically, 256 KiB max.
        </Text>
      </View>
    </View>
  );
}
