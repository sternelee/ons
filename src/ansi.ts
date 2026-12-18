// Minimal ANSI SGR parser for rendering herdr pane.read({format:"ansi"}) in NSH Text.
// Handles 16/256/24-bit colors, bold/dim/italic/underline/strike/inverse, resets,
// OSC/CSI stripping, CRLF, and trims trailing spaces per line.

export interface AnsiSpan {
  text: string;
  color?: string;
  background?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  inverse?: boolean;
}

interface AnsiStyle {
  color?: string;
  background?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  inverse?: boolean;
}

const BASIC = [
  "#3B3B3D", "#CC6666", "#B5BD68", "#F0C674", "#81A2BE", "#B294BB", "#8ABEB7", "#C5C8C6",
];
const BRIGHT = [
  "#666668", "#D54E53", "#B9CA4A", "#E7C547", "#7AA6DA", "#C397D8", "#70C0B1", "#EAEAEA",
];

function color256(n: number): string {
  if (n < 0 || n > 255) return "#E4E4E8";
  if (n < 8) return BASIC[n];
  if (n < 16) return BRIGHT[n - 8];
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    const h = Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
    return `#${h}${h}${h}`;
  }
  const x = n - 16;
  const r = Math.floor(x / 36);
  const g = Math.floor((x % 36) / 6);
  const b = x % 6;
  const c = (v: number) => (v === 0 ? 0 : 55 + v * 40).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function hex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
}

function sameStyle(a: AnsiSpan, b: AnsiStyle): boolean {
  return (
    a.color === b.color &&
    a.background === b.background &&
    !!a.bold === !!b.bold &&
    !!a.dim === !!b.dim &&
    !!a.italic === !!b.italic &&
    !!a.underline === !!b.underline &&
    !!a.strike === !!b.strike &&
    !!a.inverse === !!b.inverse
  );
}

export function parseAnsi(input: string): AnsiSpan[] {
  const spans: AnsiSpan[] = [];
  let style: AnsiStyle = {};
  const append = (text: string) => {
    if (!text) return;
    if (text.includes("\n")) {
      const parts = text.split("\n");
      for (let i = 0; i < parts.length; i += 1) {
        if (i > 0) {
          trimLineEnd();
          appendRaw("\n");
        }
        if (parts[i]) appendRaw(parts[i]);
      }
      return;
    }
    appendRaw(text);
  };
  const appendRaw = (text: string) => {
    if (!text) return;
    const last = spans[spans.length - 1];
    if (last && sameStyle(last, style)) {
      last.text += text;
    } else {
      spans.push({ text, ...style });
    }
  };
  const trimLineEnd = () => {
    while (spans.length > 0) {
      const last = spans[spans.length - 1];
      const trimmed = last.text.replace(/[ \t]+$/, "");
      if (trimmed.length === last.text.length) {
        if (!trimmed) spans.pop();
        break;
      }
      if (!trimmed) {
        spans.pop();
        continue;
      }
      last.text = trimmed;
      break;
    }
  };
  const s = (input ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "");
  let i = 0;
  let buf = "";
  const flush = () => {
    if (buf) {
      append(buf);
      buf = "";
    }
  };
  while (i < s.length) {
    const code = s.charCodeAt(i);
    if (code !== 0x1b) {
      buf += s[i];
      i += 1;
      continue;
    }
    flush();
    if (s[i + 1] === "[") {
      let j = i + 2;
      while (j < s.length && !(s.charCodeAt(j) >= 0x40 && s.charCodeAt(j) <= 0x7e)) j += 1;
      const final = s[j] ?? "";
      const body = s.slice(i + 2, j);
      i = Math.min(s.length, j + 1);
      if (final === "m") applySgr(body, style);
      continue;
    }
    if (s[i + 1] === "]") {
      let j = i + 2;
      while (j < s.length) {
        if (s[j] === "\u0007") { j += 1; break; }
        if (s[j] === "\x1b" && s[j + 1] === "\\") { j += 2; break; }
        j += 1;
      }
      i = Math.min(s.length, j);
      continue;
    }
    i += 1;
  }
  flush();
  trimLineEnd();
  while (spans.length > 0 && /^\n+$/.test(spans[spans.length - 1].text)) spans.pop();
  if (spans.length > 0) {
    spans[spans.length - 1].text = spans[spans.length - 1].text.replace(/\n+$/, "");
    if (!spans[spans.length - 1].text) spans.pop();
  }
  return spans;
}

function applySgr(body: string, style: AnsiStyle) {
  const raw = body.replace(/^0*/, "");
  const parts = (raw === "" ? ["0"] : raw.split(";")).map((p) => (p === "" ? 0 : Number(p)));
  for (let i = 0; i < parts.length; i += 1) {
    const p = parts[i];
    if (Number.isNaN(p)) continue;
    if (p === 0) {
      delete style.color; delete style.background; delete style.bold; delete style.dim;
      delete style.italic; delete style.underline; delete style.strike; delete style.inverse;
    } else if (p === 1) style.bold = true;
    else if (p === 2) style.dim = true;
    else if (p === 3) style.italic = true;
    else if (p === 4) style.underline = true;
    else if (p === 7) style.inverse = true;
    else if (p === 9) style.strike = true;
    else if (p === 22) { style.bold = false; style.dim = false; }
    else if (p === 23) style.italic = false;
    else if (p === 24) style.underline = false;
    else if (p === 27) style.inverse = false;
    else if (p === 29) style.strike = false;
    else if (p >= 30 && p <= 37) style.color = BASIC[p - 30];
    else if (p === 39) delete style.color;
    else if (p >= 40 && p <= 47) style.background = BASIC[p - 40];
    else if (p === 49) delete style.background;
    else if (p >= 90 && p <= 97) style.color = BRIGHT[p - 90];
    else if (p >= 100 && p <= 107) style.background = BRIGHT[p - 100];
    else if (p === 38 || p === 48) {
      const key = p === 38 ? "color" : "background";
      const mode = parts[i + 1];
      if (mode === 5) {
        const color = color256(parts[i + 2] ?? 0);
        if (key === "color") style.color = color; else style.background = color;
        i += 2;
      } else if (mode === 2) {
        const r = parts[i + 2] ?? 0, g = parts[i + 3] ?? 0, b = parts[i + 4] ?? 0;
        const color = `#${hex(r)}${hex(g)}${hex(b)}`;
        if (key === "color") style.color = color; else style.background = color;
        i += 4;
      }
    }
  }
}
