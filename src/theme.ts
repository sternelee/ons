// Display styles: default (solid graphite), frosted (translucent + blur), glass
// (Liquid Glass material with a stronger blur/tint fallback).
import { signal } from "nsh";

export type DisplayStyle = "default" | "frosted" | "glass";

export const DISPLAY_STYLES: Array<{ id: DisplayStyle; label: string; description: string }> = [
  { id: "default", label: "Default", description: "Solid graphite surfaces" },
  { id: "frosted", label: "Frosted", description: "Blurred translucent layers" },
  { id: "glass", label: "Glass", description: "Luminous liquid glass" },
];

const current = signal<DisplayStyle>("default");

export function displayStyle(): DisplayStyle {
  return current();
}

export function setDisplayStyle(style: DisplayStyle) {
  current.set(style);
}

export function asDisplayStyle(raw: unknown): DisplayStyle {
  return raw === "frosted" || raw === "glass" ? raw : "default";
}

type Shadow = { x: number; y: number; blur?: number; spread?: number; color?: string; inset?: boolean };

interface Palette {
  bg: string;
  windowBg?: string;
  titlebarBg: string;
  panel: string;
  card: string;
  cardHover: string;
  border: string;
  borderStrong: string;
  text: string;
  soft: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  amber: string;
  amberSoft: string;
  green: string;
  greenSoft: string;
  red: string;
  redSoft: string;
  inputBg: string;
  codeBg: string;
  terminalBg: string;
  subtleBg: string;
  bubble: string;
  hoverBg: string;
  scrim: string;
  edgePill: string;
  edgePanel: string;
  blur?: string;
  glassEffect: "none" | "regular" | "clear";
  glassCard: "none" | "regular" | "clear";
  glassTint?: string;
  cardShadow?: Shadow[];
  modalShadow?: Shadow[];
  ambient1?: string;
  ambient2?: string;
}

const PALETTES: Record<DisplayStyle, Palette> = {
  default: {
    bg: "#1C1C1E",
    titlebarBg: "#1C1C1E",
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
    inputBg: "#202023",
    codeBg: "#1D1D20",
    terminalBg: "#19191B",
    subtleBg: "#232326",
    bubble: "#38383D",
    hoverBg: "#35353A",
    scrim: "#05070ACC",
    edgePill: "#0D1016F5",
    edgePanel: "#111419FA",
    glassEffect: "none",
    glassCard: "none",
  },
  frosted: {
    bg: "#121722",
    windowBg: "linear-gradient(145deg, #0F1521 0%, #191622 46%, #0D1A1C 100%)",
    titlebarBg: "#131926B8",
    panel: "#1D2433A6",
    card: "#FFFFFF12",
    cardHover: "#FFFFFF1F",
    border: "#FFFFFF26",
    borderStrong: "#FFFFFF42",
    text: "#F5F6FA",
    soft: "#D4D8E4",
    muted: "#A5ABBB",
    faint: "#7E8597",
    accent: "#82B4FF",
    accentSoft: "#6EA8FF22",
    amber: "#E8B45A",
    amberSoft: "#E0A33E22",
    green: "#55C58B",
    greenSoft: "#3BB27322",
    red: "#E77575",
    redSoft: "#DB5C5C24",
    inputBg: "#0C111ACC",
    codeBg: "#0C111AD9",
    terminalBg: "#0B1018F2",
    subtleBg: "#FFFFFF0D",
    bubble: "#FFFFFF18",
    hoverBg: "#FFFFFF14",
    scrim: "#04070DBF",
    edgePill: "#141B28EB",
    edgePanel: "#101725EB",
    blur: "blur(22px) saturate(140%)",
    glassEffect: "none",
    glassCard: "none",
    cardShadow: [{ x: 0, y: 10, blur: 26, color: "#00000045" }],
    modalShadow: [{ x: 0, y: 22, blur: 54, color: "#00000070" }],
    ambient1: "radial-gradient(closest-side, #5B8CFF45, transparent)",
    ambient2: "radial-gradient(closest-side, #3DD9C532, transparent)",
  },
  glass: {
    bg: "#0B1220",
    windowBg: "linear-gradient(135deg, #081226 0%, #1A1032 44%, #071E2A 100%)",
    titlebarBg: "#0B14258C",
    panel: "#111A2C66",
    card: "#FFFFFF12",
    cardHover: "#FFFFFF20",
    border: "#FFFFFF30",
    borderStrong: "#FFFFFF54",
    text: "#F8FAFF",
    soft: "#D8E0F2",
    muted: "#A9B4CF",
    faint: "#7F8DAA",
    accent: "#8ABFFF",
    accentSoft: "#6EA8FF26",
    amber: "#F0BD68",
    amberSoft: "#E0A33E26",
    green: "#63D69B",
    greenSoft: "#3BB27326",
    red: "#F08080",
    redSoft: "#DB5C5C28",
    inputBg: "#0A1020A6",
    codeBg: "#08101CD9",
    terminalBg: "#070D18F2",
    subtleBg: "#FFFFFF0F",
    bubble: "#FFFFFF1C",
    hoverBg: "#FFFFFF1C",
    scrim: "#03060CB8",
    edgePill: "#0B1224D9",
    edgePanel: "#0A1224D9",
    blur: "blur(32px) saturate(175%)",
    glassEffect: "regular",
    glassCard: "clear",
    glassTint: "#FFFFFF0A",
    cardShadow: [
      { x: 0, y: 12, blur: 34, color: "#00000066" },
      { x: 0, y: 1, blur: 0, color: "#FFFFFF26", inset: true },
    ],
    modalShadow: [
      { x: 0, y: 24, blur: 60, color: "#00000080" },
      { x: 0, y: 1, blur: 0, color: "#FFFFFF2E", inset: true },
    ],
    ambient1: "radial-gradient(closest-side, #5B8CFF5C, transparent)",
    ambient2: "radial-gradient(closest-side, #B06CFF4A, transparent)",
  },
};

function p(): Palette {
  return PALETTES[displayStyle()];
}

export const C = {
  get bg(): string { return p().bg; },
  get windowBg(): string | undefined { return p().windowBg; },
  get titlebarBg(): string { return p().titlebarBg; },
  get panel(): string { return p().panel; },
  get card(): string { return p().card; },
  get cardHover(): string { return p().cardHover; },
  get border(): string { return p().border; },
  get borderStrong(): string { return p().borderStrong; },
  get text(): string { return p().text; },
  get soft(): string { return p().soft; },
  get muted(): string { return p().muted; },
  get faint(): string { return p().faint; },
  get accent(): string { return p().accent; },
  get accentSoft(): string { return p().accentSoft; },
  get amber(): string { return p().amber; },
  get amberSoft(): string { return p().amberSoft; },
  get green(): string { return p().green; },
  get greenSoft(): string { return p().greenSoft; },
  get red(): string { return p().red; },
  get redSoft(): string { return p().redSoft; },
  get inputBg(): string { return p().inputBg; },
  get codeBg(): string { return p().codeBg; },
  get terminalBg(): string { return p().terminalBg; },
  get subtleBg(): string { return p().subtleBg; },
  get bubble(): string { return p().bubble; },
  get hoverBg(): string { return p().hoverBg; },
  get scrim(): string { return p().scrim; },
  get edgePill(): string { return p().edgePill; },
  get edgePanel(): string { return p().edgePanel; },
  get blur(): string | undefined { return p().blur; },
  get glassEffect(): "none" | "regular" | "clear" { return p().glassEffect; },
  get glassCard(): "none" | "regular" | "clear" { return p().glassCard; },
  get glassTint(): string | undefined { return p().glassTint; },
  get cardShadow(): Shadow[] | undefined { return p().cardShadow; },
  get modalShadow(): Shadow[] | undefined { return p().modalShadow; },
  get ambient1(): string | undefined { return p().ambient1; },
  get ambient2(): string | undefined { return p().ambient2; },
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};
