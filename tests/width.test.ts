import { describe, expect, it } from "vitest";
import {
  displayWidth,
  fitToWidth,
  slicePlainByColumns,
  stripAnsi,
  truncateToWidth,
  wrapTextToWidth,
} from "../src/tui/width.js";

describe("display width & CJK/Unicode helpers", () => {
  it("computes accurate display width for ASCII, Japanese full-width, emoji, and ANSI strings", () => {
    expect(displayWidth("hello")).toBe(5);
    expect(displayWidth("日本語")).toBe(6);
    expect(displayWidth("ab日本cd")).toBe(8);
    expect(displayWidth("💬 3")).toBe(4);
    expect(displayWidth("\x1b[38;2;255;0;0m日本語\x1b[0m")).toBe(6);
    expect(stripAnsi("\x1b[1mabc\x1b[0m")).toBe("abc");
  });

  it("truncates and fits wide characters without exceeding max columns", () => {
    const fitted = fitToWidth("日本語のコメント文字列", 10);
    expect(displayWidth(fitted)).toBe(10);
    expect(fitted.trimEnd().endsWith("…")).toBe(true);

    const short = truncateToWidth("あいう", 4);
    expect(displayWidth(short)).toBeLessThanOrEqual(4);
  });

  it("slices horizontally across wide character boundaries cleanly", () => {
    // "あいう" occupies columns [0..1], [2..3], [4..5]
    const slice = slicePlainByColumns("あいうえ", 1, 4);
    expect(displayWidth(slice)).toBe(4);
    expect(slice.startsWith(" ")).toBe(true);
    expect(slice).toContain("い");
  });

  it("wraps mixed Japanese and English text within target column width", () => {
    const lines = wrapTextToWidth("これはテストのコメントです hello world", 12);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(displayWidth(line)).toBeLessThanOrEqual(12);
    }
  });
});
