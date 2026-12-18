import type { WordDiffSpan } from "../types.js";

const WORD_TOKEN_RE = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

function isAsciiWord(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
}

function isAsciiWs(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13;
}

/**
 * Split a line into tokens (words/identifiers, whitespace runs, punctuation/symbols)
 * so word-level diffs align cleanly on GitHub-like token boundaries.
 */
export function tokenizeForWordDiff(text: string): string[] {
  const len = text.length;
  if (len === 0) return [];

  // Fast ASCII path (avoids Unicode regex overhead on typical code lines)
  let asciiOnly = true;
  for (let i = 0; i < len; i++) {
    if (text.charCodeAt(i) > 0x7f) {
      asciiOnly = false;
      break;
    }
  }
  if (asciiOnly) {
    const tokens: string[] = [];
    let i = 0;
    while (i < len) {
      const c = text.charCodeAt(i);
      if (isAsciiWord(c)) {
        let j = i + 1;
        while (j < len && isAsciiWord(text.charCodeAt(j))) j++;
        tokens.push(text.slice(i, j));
        i = j;
      } else if (isAsciiWs(c)) {
        let j = i + 1;
        while (j < len && isAsciiWs(text.charCodeAt(j))) j++;
        tokens.push(text.slice(i, j));
        i = j;
      } else {
        tokens.push(text[i]!);
        i++;
      }
    }
    return tokens;
  }

  const tokens: string[] = [];
  WORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WORD_TOKEN_RE.exec(text)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

function mergeSpans(spans: WordDiffSpan[]): WordDiffSpan[] {
  const merged: WordDiffSpan[] = [];
  for (const span of spans) {
    if (span.text.length === 0) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.changed === span.changed) {
      prev.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/**
 * Compute token-level LCS word diff between an old line and a new line.
 * Falls back cleanly on very long lines to avoid O(n*m) stalls.
 */
export function computeWordDiff(
  oldLine: string,
  newLine: string,
): { oldSpans: WordDiffSpan[]; newSpans: WordDiffSpan[] } {
  if (oldLine === newLine) {
    return {
      oldSpans: oldLine.length > 0 ? [{ text: oldLine, changed: false }] : [],
      newSpans: newLine.length > 0 ? [{ text: newLine, changed: false }] : [],
    };
  }

  const a = tokenizeForWordDiff(oldLine);
  const b = tokenizeForWordDiff(newLine);

  // Trim common prefix and suffix first for performance and cleaner spans
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const prefixText = a.slice(0, prefix).join("");
  const suffixText = suffix > 0 ? a.slice(a.length - suffix).join("") : "";

  const oldSpans: WordDiffSpan[] = [];
  const newSpans: WordDiffSpan[] = [];

  if (prefixText) {
    oldSpans.push({ text: prefixText, changed: false });
    newSpans.push({ text: prefixText, changed: false });
  }

  const m = midA.length;
  const n = midB.length;

  // Guard against gigantic minified lines
  if (m * n > 25000) {
    if (midA.length > 0) oldSpans.push({ text: midA.join(""), changed: true });
    if (midB.length > 0) newSpans.push({ text: midB.join(""), changed: true });
  } else if (m === 0 || n === 0) {
    if (m > 0) oldSpans.push({ text: midA.join(""), changed: true });
    if (n > 0) newSpans.push({ text: midB.join(""), changed: true });
  } else {
    // Classic DP LCS on middle slice
    const cols = n + 1;
    const dp = new Int32Array((m + 1) * cols);

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * cols + j] = (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1;
        } else {
          const down = dp[(i + 1) * cols + j] ?? 0;
          const right = dp[i * cols + (j + 1)] ?? 0;
          dp[i * cols + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    let matchedChars = 0;
    const midOldSpans: WordDiffSpan[] = [];
    const midNewSpans: WordDiffSpan[] = [];

    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        const tok = midA[i]!;
        midOldSpans.push({ text: tok, changed: false });
        midNewSpans.push({ text: tok, changed: false });
        if (tok.trim().length > 0) matchedChars += tok.length;
        i++;
        j++;
      } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
        midOldSpans.push({ text: midA[i]!, changed: true });
        i++;
      } else {
        midNewSpans.push({ text: midB[j]!, changed: true });
        j++;
      }
    }
    while (i < m) {
      midOldSpans.push({ text: midA[i]!, changed: true });
      i++;
    }
    while (j < n) {
      midNewSpans.push({ text: midB[j]!, changed: true });
      j++;
    }

    // If two lines share almost no non-whitespace tokens, avoid noisy micro-highlights
    const totalNonWs =
      oldLine.replace(/\s+/g, "").length + newLine.replace(/\s+/g, "").length;
    const prefixNonWs = prefixText.replace(/\s+/g, "").length;
    const suffixNonWs = suffixText.replace(/\s+/g, "").length;
    const similarity =
      totalNonWs > 0 ? (2 * (prefixNonWs + suffixNonWs + matchedChars)) / totalNonWs : 1;

    if (similarity < 0.25) {
      return {
        oldSpans: oldLine.length > 0 ? [{ text: oldLine, changed: false }] : [],
        newSpans: newLine.length > 0 ? [{ text: newLine, changed: false }] : [],
      };
    }

    oldSpans.push(...midOldSpans);
    newSpans.push(...midNewSpans);
  }

  if (suffixText) {
    oldSpans.push({ text: suffixText, changed: false });
    newSpans.push({ text: suffixText, changed: false });
  }

  return {
    oldSpans: mergeSpans(oldSpans),
    newSpans: mergeSpans(newSpans),
  };
}
