const rgbCache = new Map<string, [number, number, number]>();
const fgCache = new Map<string, string>();
const bgCache = new Map<string, string>();

export function hexToRgb(hex: string): [number, number, number] {
  const cached = rgbCache.get(hex);
  if (cached) return cached;
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  const num = parseInt(clean, 16);
  const rgb: [number, number, number] = [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  rgbCache.set(hex, rgb);
  return rgb;
}

export const RESET = "\x1b[0m";
export const BOLD = "\x1b[1m";
export const NO_BOLD = "\x1b[22m";
export const DIM = "\x1b[2m";
export const ITALIC = "\x1b[3m";
export const UNDERLINE = "\x1b[4m";

export function fg(hex: string): string {
  const cached = fgCache.get(hex);
  if (cached !== undefined) return cached;
  const [r, g, b] = hexToRgb(hex);
  const seq = `\x1b[38;2;${r};${g};${b}m`;
  fgCache.set(hex, seq);
  return seq;
}

export function bg(hex: string): string {
  const cached = bgCache.get(hex);
  if (cached !== undefined) return cached;
  const [r, g, b] = hexToRgb(hex);
  const seq = `\x1b[48;2;${r};${g};${b}m`;
  bgCache.set(hex, seq);
  return seq;
}

export function style(text: string, opts: { fg?: string; bg?: string; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean }): string {
  let seq = "";
  if (opts.bold) seq += BOLD;
  if (opts.dim) seq += DIM;
  if (opts.italic) seq += ITALIC;
  if (opts.underline) seq += UNDERLINE;
  if (opts.fg) seq += fg(opts.fg);
  if (opts.bg) seq += bg(opts.bg);
  if (!seq) return text;
  return `${seq}${text}${RESET}`;
}

export const ALT_SCREEN_ON = "\x1b[?1049h";
export const ALT_SCREEN_OFF = "\x1b[?1049l";
export const CURSOR_HIDE = "\x1b[?25l";
export const CURSOR_SHOW = "\x1b[?25h";
export const MOUSE_ON = "\x1b[?1000h\x1b[?1006h";
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l";
export const BRACKETED_PASTE_ON = "\x1b[?2004h";
export const BRACKETED_PASTE_OFF = "\x1b[?2004l";
export const SYNC_START = "\x1b[?2026h";
export const SYNC_END = "\x1b[?2026l";
export const CLEAR_HOME = "\x1b[H\x1b[2J";

export function moveTo(row: number, col: number): string {
  return `\x1b[${Math.max(1, row)};${Math.max(1, col)}H`;
}
