import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { STATUS_COLORS, type AgentStatus } from "./model";

export const C = {
  bg: "#0C0E13",
  panel: "#11141B",
  card: "#161A22",
  cardHover: "#1B202A",
  border: "#242A36",
  borderStrong: "#343C4D",
  text: "#E8ECF4",
  soft: "#A7B0C0",
  muted: "#7A8394",
  faint: "#525B6B",
  accent: "#5B9DFF",
  accentSoft: "#1E2E4A",
  amber: "#F5A524",
  amberSoft: "#3A2A10",
  green: "#22C55E",
  greenSoft: "#123321",
  red: "#EF4444",
  redSoft: "#3A1717",
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

export function Dot(props: { status: AgentStatus; size?: number }) {
  const size = () => props.size ?? 8;
  return (
    <View
      style={{
        width: size(),
        height: size(),
        borderRadius: size(),
        backgroundColor: STATUS_COLORS[props.status],
        flexShrink: 0,
      }}
    />
  );
}

export function Pill(props: { label: string; color?: string; bg?: string; mono?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 5,
        backgroundColor: props.bg ?? "#1E2430",
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          fontSize: 10.5,
          fontWeight: "600",
          letterSpacing: 0.3,
          color: props.color ?? C.soft,
          fontFamily: props.mono ? C.mono : undefined,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function KeyCap(props: { label: string; active?: boolean }) {
  return (
    <View
      style={{
        minWidth: 22,
        height: 22,
        paddingHorizontal: 6,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.active ? C.accent : "#232A38",
        borderWidth: 1,
        borderColor: props.active ? C.accent : C.borderStrong,
      }}
    >
      <Text style={{ fontSize: 11, fontWeight: "700", color: props.active ? "#FFFFFF" : C.soft, fontFamily: C.mono }}>
        {props.label}
      </Text>
    </View>
  );
}

export function Btn(props: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  tone?: "default" | "accent" | "amber" | "danger" | "ghost";
  small?: boolean;
  style?: object;
  disabled?: boolean;
}) {
  const colors = () => {
    if (props.primary) return { bg: C.accent, fg: "#FFFFFF", border: C.accent };
    switch (props.tone) {
      case "accent":
        return { bg: C.accentSoft, fg: "#A9CBFF", border: "#2B4470" };
      case "amber":
        return { bg: C.amberSoft, fg: "#FFD48A", border: "#5A4218" };
      case "danger":
        return { bg: C.redSoft, fg: "#FFB3B3", border: "#5A2424" };
      case "ghost":
        return { bg: "transparent", fg: C.soft, border: "transparent" };
      default:
        return { bg: "#1C222D", fg: C.text, border: C.border };
    }
  };
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.92 }}
      activeStyle={{ opacity: 0.72 }}
      style={{
        paddingHorizontal: props.small ? 8 : 11,
        paddingVertical: props.small ? 4 : 6,
        borderRadius: 7,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        backgroundColor: colors().bg,
        borderWidth: 1,
        borderColor: colors().border,
        opacity: props.disabled ? 0.45 : 1,
        ...props.style,
      }}
    >
      <Text style={{ fontSize: props.small ? 11.5 : 12.5, fontWeight: "600", color: colors().fg }}>
        {props.label}
      </Text>
    </View>
  );
}

export function Avatar(props: { label: string; color?: string; size?: number }) {
  const size = () => props.size ?? 26;
  return (
    <View
      style={{
        width: size(),
        height: size(),
        borderRadius: 7,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.color ?? "#263044",
        flexShrink: 0,
      }}
    >
      <Text style={{ fontSize: size() * 0.4, fontWeight: "700", color: "#DCE6FA" }}>
        {props.label.slice(0, 2).toUpperCase()}
      </Text>
    </View>
  );
}

export function Divider() {
  return <View style={{ height: 1, backgroundColor: C.border, alignSelf: "stretch" }} />;
}

export function Card(props: { children?: JSX.Element; style?: object; onPress?: () => void; active?: boolean; selectable?: boolean }) {
  return (
    <View
      selectable={props.selectable}
      onPress={props.onPress}
      hoverStyle={props.onPress ? { backgroundColor: C.cardHover } : undefined}
      style={{
        backgroundColor: C.card,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: props.active ? C.accent : C.border,
        padding: 14,
        gap: 10,
        ...props.style,
      }}
    >
      {props.children}
    </View>
  );
}

export function Label(props: { children?: JSX.Element | string; style?: object }) {
  return (
    <Text style={{ fontSize: 11.5, fontWeight: "600", color: C.muted, letterSpacing: 0.4, ...props.style }}>
      {props.children}
    </Text>
  );
}
