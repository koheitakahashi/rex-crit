import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/diff/parser.js";
import { createEmptyReviewState, addCommentToState, addReplyToState, toggleFileViewed } from "../src/review/store.js";
import { parseInputChunk } from "../src/tui/input.js";
import { renderFrame, type RenderState } from "../src/tui/renderer.js";
import { displayWidth, stripAnsi } from "../src/tui/width.js";
import type { DiffDataset } from "../src/types.js";

function makeSampleState(overrides: Partial<RenderState> = {}): RenderState {
  const diff = [
    "diff --git a/src/hello.ts b/src/hello.ts",
    "index 1111111..2222222 100644",
    "--- a/src/hello.ts",
    "+++ b/src/hello.ts",
    "@@ -1,4 +1,5 @@ export function greet() {",
    " const prefix = 'こんにちは';",
    "-const msg = prefix + ' 世界';",
    "+const msg = prefix + ' Rex 世界!';",
    "+console.log(msg);",
    " return msg;",
    "",
  ].join("\n");

  const files = parseUnifiedDiff(diff);
  const dataset: DiffDataset = {
    repoRoot: "/tmp/demo-repo",
    repoName: "demo-repo",
    branch: "feat/tui",
    mode: "working",
    files,
    totalAdditions: 2,
    totalDeletions: 1,
    loadedAt: new Date().toISOString(),
  };

  const review = createEmptyReviewState("/tmp/demo-repo");
  const c = addCommentToState(review, {
    file: "src/hello.ts",
    side: "new",
    startLine: 2,
    endLine: 2,
    body: "日本語コメントの折り返しとカード表示の確認",
    author: "kohei",
  });
  addReplyToState(review, c.id, "了解しました！", "codex");
  toggleFileViewed(review, "src/hello.ts");

  return {
    width: 130,
    height: 30,
    dataset,
    review,
    viewMode: "split",
    theme: "dark",
    sidebarVisible: true,
    focus: "diff",
    collapsedFiles: new Set(),
    cursorRow: 0,
    scrollRow: 0,
    horizOffset: 0,
    sidebarSelected: 0,
    sidebarScroll: 0,
    rangeAnchorRow: null,
    searchQuery: "",
    searchActive: false,
    toast: null,
    overlay: null,
    agentBlockId: "block:demo-123",
    ...overrides,
  };
}

describe("TUI renderer & input parser", () => {
  it("renders Split mode with sidebar, inline comment card, and exact dimensions", () => {
    const state = makeSampleState({ width: 130, height: 30, viewMode: "split" });
    const { lines, metrics } = renderFrame(state);

    expect(metrics.effectiveViewMode).toBe("split");
    expect(metrics.showSidebar).toBe(true);
    expect(lines).toHaveLength(30);

    const plain = lines.map(stripAnsi).join("\n");
    expect(plain).toContain("demo-repo");
    expect(plain).toContain("feat/tui");
    expect(plain).toContain("[SPLIT]");
    expect(plain).toContain("1/1 viewed");
    expect(plain).toContain("src/hello.ts");
    expect(plain).toContain("日本語コメント");
    expect(plain).toContain("了解しました！");
    expect(plain).toContain("agent:block:demo-123");

    // Verify display widths never overflow terminal width
    for (const line of lines) {
      expect(displayWidth(line)).toBeLessThanOrEqual(130);
    }
  });

  it("auto-falls back to Unified and hides sidebar on narrow terminals (< 90 cols)", () => {
    const state = makeSampleState({ width: 80, height: 24, viewMode: "split", theme: "light" });
    const { lines, metrics } = renderFrame(state);

    expect(metrics.effectiveViewMode).toBe("unified");
    expect(metrics.showSidebar).toBe(false);
    expect(lines).toHaveLength(24);
    expect(stripAnsi(lines[0]!)).toContain("[UNIFIED]");
    // GitHub Light background ANSI code (#ffffff -> 48;2;255;255;255)
    expect(lines.join("\n")).toContain("48;2;255;255;255");
  });

  it("renders Help, Comment Editor, and Comment List overlays cleanly", () => {
    const help = renderFrame(makeSampleState({ overlay: { kind: "help" } }));
    expect(stripAnsi(help.lines.join("\n"))).toContain("Keybindings & Help");

    const editor = renderFrame(
      makeSampleState({
        overlay: {
          kind: "comment-editor",
          mode: "new",
          title: "New Inline Comment",
          file: "src/hello.ts",
          side: "new",
          startLine: 2,
          endLine: 2,
          text: "テスト入力",
          cursorPos: 5,
        },
      }),
    );
    expect(stripAnsi(editor.lines.join("\n"))).toContain("テスト入力▎");

    const list = renderFrame(
      makeSampleState({
        overlay: { kind: "comment-list", selectedIndex: 0, showResolved: true },
      }),
    );
    expect(stripAnsi(list.lines.join("\n"))).toContain("Review Comments (1/1)");
  });

  it("parses keys, arrows, Ctrl shortcuts, SGR mouse events, bracketed paste, and Japanese UTF-8", () => {
    expect(parseInputChunk("j")).toEqual([
      { type: "key", name: "j", char: "j", ctrl: false, alt: false, shift: false },
    ]);
    expect(parseInputChunk("\x13")).toEqual([
      { type: "key", name: "s", char: "", ctrl: true, alt: false, shift: false },
    ]);
    expect(parseInputChunk("\x1b[A\x1b[B")).toMatchObject([
      { type: "key", name: "up" },
      { type: "key", name: "down" },
    ]);
    expect(parseInputChunk("\x1b[<64;12;8M\x1b[<0;5;4M")).toEqual([
      { type: "mouse", action: "wheel-up", button: 0, col: 12, row: 8 },
      { type: "mouse", action: "press", button: 0, col: 5, row: 4 },
    ]);
    expect(parseInputChunk("\x1b[200~hello 日本語\x1b[201~")).toEqual([
      { type: "paste", text: "hello 日本語" },
    ]);
    expect(parseInputChunk("あ")).toEqual([
      { type: "key", name: "あ", char: "あ", ctrl: false, alt: false, shift: false },
    ]);
  });
});
