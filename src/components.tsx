import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { AppIcons, Lucide } from "./icons";
import { STATUS_COLORS, type AgentStatus } from "./model";

export const C = {
  bg: "#1C1C1E",
  panel: "#252527",
  card: "#2B2B2E",
  cardHover: "#343438",
  border: "#3A3A3D",
  borderStrong: "#505055",
  text: "#F2F2F4",
  soft: "#C7C7CC",
  muted: "#9A9AA1",
  faint: "#6F6F76",
  accent: "#6EA8FF",
  accentSoft: "#303035",
  amber: "#E0A33E",
  amberSoft: "#3A3224",
  green: "#3BB273",
  greenSoft: "#22382D",
  red: "#DB5C5C",
  redSoft: "#3D2727",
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
        backgroundColor: props.bg ?? "#343438",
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
  icon?: string;
  onPress: () => void;
  primary?: boolean;
  tone?: "default" | "accent" | "amber" | "danger" | "ghost";
  small?: boolean;
  style?: object;
  disabled?: boolean;
}) {
  const colors = () => {
    if (props.primary) return { bg: "#EDEDF0", fg: "#1B1B1D", border: "#EDEDF0" };
    switch (props.tone) {
      case "accent":
        return { bg: "#34343A", fg: "#F2F2F4", border: "#4A4A50" };
      case "amber":
        return { bg: C.amberSoft, fg: "#F2D08A", border: "#5A4A2A" };
      case "danger":
        return { bg: C.redSoft, fg: "#FFB3B3", border: "#5A2424" };
      case "ghost":
        return { bg: "transparent", fg: C.soft, border: "transparent" };
      default:
        return { bg: "#323236", fg: C.text, border: C.border };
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
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        flexShrink: 0,
        backgroundColor: colors().bg,
        borderWidth: 1,
        borderColor: colors().border,
        opacity: props.disabled ? 0.45 : 1,
        ...props.style,
      }}
    >
      <If when={!!props.icon}>
        <Lucide icon={props.icon ?? AppIcons.ArrowRight} size={props.small ? 13 : 15} color={colors().fg} />
      </If>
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
        backgroundColor: props.color ?? "#3A3A40",
        flexShrink: 0,
      }}
    >
      <Text style={{ fontSize: size() * 0.4, fontWeight: "700", color: "#ECECEF" }}>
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

export function RecapIcon(props: { kind: string }) {
  const meta = () => {
    switch (props.kind) {
      case "done": return { icon: AppIcons.CircleCheck, color: "#3BB273" };
      case "question": return { icon: AppIcons.HelpCircle, color: "#C77DFF" };
      case "action": return { icon: AppIcons.ArrowRight, color: "#6EA8FF" };
      case "warning": return { icon: AppIcons.AlertTriangle, color: "#E0A33E" };
      case "error": return { icon: AppIcons.CircleAlert, color: "#DB5C5C" };
      case "waiting": return { icon: AppIcons.Clock, color: "#8A8A92" };
      default: return { icon: AppIcons.Info, color: "#6EA8FF" };
    }
  };
  return (
    <View
      style={{
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: `${meta().color}22`,
        flexShrink: 0,
        marginTop: 1,
      }}
    >
      <Lucide icon={meta().icon} size={13} color={meta().color} />
    </View>
  );
}

export function SuggestionRow(props: {
  badge: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: "#3A3A3F", borderColor: "#55555B" }}
      activeStyle={{ opacity: 0.75 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 42,
        paddingHorizontal: 11,
        paddingVertical: 8,
        borderRadius: 11,
        backgroundColor: "#323236",
        borderWidth: 1,
        borderColor: "#404045",
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 6,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#46464C",
          flexShrink: 0,
        }}
      >
        <Text style={{ fontSize: 10.5, fontWeight: "700", color: "#D6D6DA", fontFamily: C.mono }}>{props.badge}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 13, fontWeight: "600", color: C.text, numberOfLines: 1 }}>{props.label}</Text>
      <Lucide icon={AppIcons.ArrowRight} size={15} color={C.muted} />
    </View>
  );
}
