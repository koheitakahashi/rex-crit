import { describe, expect, it } from "vitest";
import { computeWordDiff, tokenizeForWordDiff } from "../src/diff/word-diff.js";

describe("word-level diff", () => {
  it("tokenizes identifiers, spaces, punctuation, and Japanese text", () => {
    const tokens = tokenizeForWordDiff("const 名前 = foo(bar, 123);");
    expect(tokens).toContain("const");
    expect(tokens).toContain("名前");
    expect(tokens).toContain("foo");
    expect(tokens).toContain("123");
  });

  it("highlights only changed words between paired lines", () => {
    const { oldSpans, newSpans } = computeWordDiff(
      "const timeout = 3000; // old value",
      "const timeout = 5000; // new value",
    );

    expect(oldSpans.map((s) => s.text).join("")).toBe("const timeout = 3000; // old value");
    expect(newSpans.map((s) => s.text).join("")).toBe("const timeout = 5000; // new value");

    const oldChanged = oldSpans.filter((s) => s.changed).map((s) => s.text);
    const newChanged = newSpans.filter((s) => s.changed).map((s) => s.text);
    expect(oldChanged).toEqual(["3000", "old"]);
    expect(newChanged).toEqual(["5000", "new"]);
  });

  it("returns unchanged spans when lines are identical", () => {
    const { oldSpans, newSpans } = computeWordDiff("same line", "same line");
    expect(oldSpans).toEqual([{ text: "same line", changed: false }]);
    expect(newSpans).toEqual([{ text: "same line", changed: false }]);
  });

  it("suppresses noisy word highlights when lines are completely unrelated", () => {
    const { oldSpans, newSpans } = computeWordDiff(
      "alpha beta gamma delta",
      "12345 67890 !@#$% ^&*()",
    );
    expect(oldSpans.every((s) => !s.changed)).toBe(true);
    expect(newSpans.every((s) => !s.changed)).toBe(true);
  });
});
