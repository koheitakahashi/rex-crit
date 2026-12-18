const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

function isPrintableAscii(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

export function stripAnsi(str: string): string {
  if (!str.includes("\x1b")) return str;
  return str.replace(ANSI_RE, "");
}

export function expandTabs(text: string, tabWidth = 4): string {
  if (!text.includes("\t")) return text;
  let out = "";
  let col = 0;
  for (let i = 0; i < text.length; ) {
    const code = text.charCodeAt(i);
    if (code === 9) {
      const spaces = tabWidth - (col % tabWidth);
      out += " ".repeat(spaces);
      col += spaces;
      i++;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += text[i]!;
      col++;
      i++;
    } else {
      const cp = text.codePointAt(i)!;
      const len = cp > 0xffff ? 2 : 1;
      out += text.slice(i, i + len);
      col += charDisplayWidth(cp);
      i += len;
    }
  }
  return out;
}

export function isCombiningCodePoint(cp: number): boolean {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0xfeff
  );
}

export function isWideCodePoint(cp: number): boolean {
  if (cp < 0x1100) return false;
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1b000 && cp <= 0x1b0ff) ||
    (cp >= 0x1f004 && cp <= 0x1f0cf) ||
    (cp >= 0x1f18e && cp <= 0x1f1ff) ||
    (cp >= 0x1f200 && cp <= 0x1f2ff) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f680 && cp <= 0x1f6ff) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x1fa70 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x2fffd) ||
    (cp >= 0x30000 && cp <= 0x3fffd)
  );
}

export function charDisplayWidth(cp: number): number {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if (isCombiningCodePoint(cp)) return 0;
  if (isWideCodePoint(cp)) return 2;
  return 1;
}

export function displayWidth(str: string): number {
  if (str.length === 0) return 0;
  if (isPrintableAscii(str)) return str.length;
  const plain = stripAnsi(str);
  let width = 0;
  for (let i = 0; i < plain.length; ) {
    const code = plain.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      width++;
      i++;
      continue;
    }
    const cp = plain.codePointAt(i)!;
    width += charDisplayWidth(cp);
    i += cp > 0xffff ? 2 : 1;
  }
  return width;
}

export function truncateToWidth(str: string, maxWidth: number, ellipsis = "…"): string {
  if (maxWidth <= 0) return "";
  if (isPrintableAscii(str)) {
    if (str.length <= maxWidth) return str;
    const ellipsisW = ellipsis ? displayWidth(ellipsis) : 0;
    const limit = Math.max(0, maxWidth - ellipsisW);
    return maxWidth >= ellipsisW ? str.slice(0, limit) + ellipsis : str.slice(0, limit);
  }
  if (displayWidth(str) <= maxWidth) return str;
  const ellipsisW = ellipsis ? displayWidth(ellipsis) : 0;
  const limit = Math.max(0, maxWidth - ellipsisW);
  let out = "";
  let w = 0;
  for (const ch of str) {
    const cw = charDisplayWidth(ch.codePointAt(0) ?? 0);
    if (w + cw > limit) break;
    out += ch;
    w += cw;
  }
  return maxWidth >= ellipsisW ? out + ellipsis : out;
}

/**
 * Slice plain text by terminal display columns [startCol, startCol + maxCols).
 * Safely pads a space if a wide character starts before startCol and crosses the boundary.
 */
export function slicePlainByColumns(str: string, startCol: number, maxCols: number): string {
  if (maxCols <= 0) return "";
  let col = 0;
  let out = "";
  let outW = 0;
  const endCol = startCol + maxCols;

  for (const ch of str) {
    const cw = charDisplayWidth(ch.codePointAt(0) ?? 0);
    const nextCol = col + cw;

    if (nextCol <= startCol) {
      col = nextCol;
      continue;
    }

    if (col < startCol && nextCol > startCol) {
      // Wide character straddles left boundary
      const overlap = nextCol - startCol;
      const pad = Math.min(overlap, maxCols - outW);
      out += " ".repeat(pad);
      outW += pad;
      col = nextCol;
      if (outW >= maxCols) break;
      continue;
    }

    if (col >= endCol) break;

    if (outW + cw > maxCols) {
      // Wide char would overflow right edge; fill remaining cell with space
      const rem = maxCols - outW;
      if (rem > 0) {
        out += " ".repeat(rem);
        outW += rem;
      }
      break;
    }

    out += ch;
    outW += cw;
    col = nextCol;
  }

  return out;
}

export function padRight(str: string, targetWidth: number): string {
  const w = displayWidth(str);
  if (w >= targetWidth) return str;
  return str + " ".repeat(targetWidth - w);
}

export function padLeft(str: string, targetWidth: number): string {
  const w = displayWidth(str);
  if (w >= targetWidth) return str;
  return " ".repeat(targetWidth - w) + str;
}

export function fitToWidth(str: string, width: number, ellipsis = "…"): string {
  if (width <= 0) return "";
  const trunc = truncateToWidth(str, width, ellipsis);
  return padRight(trunc, width);
}

export function wrapTextToWidth(text: string, maxWidth: number): string[] {
  if (maxWidth <= 0) return [""];
  const result: string[] = [];
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  for (const para of paragraphs) {
    if (para.length === 0) {
      result.push("");
      continue;
    }
    let current = "";
    let curW = 0;
    for (const ch of para) {
      const cw = charDisplayWidth(ch.codePointAt(0) ?? 0);
      if (curW + cw > maxWidth && current.length > 0) {
        result.push(current);
        current = ch;
        curW = cw;
      } else {
        current += ch;
        curW += cw;
      }
    }
    result.push(current);
  }
  return result.length > 0 ? result : [""];
}
