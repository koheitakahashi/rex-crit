import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatCritExport, formatReviewMarkdown } from "../src/review/formatter.js";
import {
  addCommentToState,
  addReplyToState,
  clearReviewState,
  deleteCommentFromState,
  editCommentInState,
  loadReviewState,
  parseCommentTarget,
  saveReviewState,
  toggleCommentResolved,
  toggleFileViewed,
} from "../src/review/store.js";

let tmpBase = "";
let prevEnv: string | undefined;

beforeEach(async () => {
  tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-store-"));
  prevEnv = process.env.REX_CRIT_DIR;
  process.env.REX_CRIT_DIR = tmpBase;
});

afterEach(async () => {
  if (prevEnv === undefined) {
    delete process.env.REX_CRIT_DIR;
  } else {
    process.env.REX_CRIT_DIR = prevEnv;
  }
  await fs.rm(tmpBase, { recursive: true, force: true });
});

describe("review store and formatter", () => {
  it("persists comments, replies, resolved state, and viewed files", async () => {
    const repoRoot = path.join(tmpBase, "my-repo");
    await fs.mkdir(repoRoot, { recursive: true });

    const state = await loadReviewState(repoRoot);
    expect(state.comments).toEqual([]);

    const c1 = addCommentToState(state, {
      file: "src/auth.ts",
      side: "new",
      startLine: 12,
      endLine: 15,
      body: "トークン検証のエラーハンドリングを追加してほしいです",
      author: "kohei",
      codeSnippet: "const token = req.headers.authorization;",
    });
    addReplyToState(state, c1.id, "null チェックを入れます", "agent");
    toggleFileViewed(state, "src/auth.ts");
    await saveReviewState(state);

    const reloaded = await loadReviewState(repoRoot);
    expect(reloaded.comments).toHaveLength(1);
    expect(reloaded.comments[0]!.replies).toHaveLength(1);
    expect(reloaded.viewedFiles["src/auth.ts"]).toBe(true);

    editCommentInState(reloaded, c1.id, "トークン検証と401レスポンスを追加");
    toggleCommentResolved(reloaded, c1.id);
    expect(reloaded.comments[0]!.resolved).toBe(true);
    expect(reloaded.comments[0]!.body).toContain("401");

    const mdUnresolved = formatReviewMarkdown(reloaded.comments);
    expect(mdUnresolved).toContain("No unresolved review comments.");

    const mdAll = formatReviewMarkdown(reloaded.comments, {
      includeResolved: true,
      dataset: { repoName: "my-repo", branch: "feat/auth", mode: "working" },
    });
    expect(mdAll).toContain("src/auth.ts:L12-L15");
    expect(mdAll).toContain("const token = req.headers.authorization;");
    expect(mdAll).toContain("401レスポンス");
    expect(mdAll).toContain("> **agent**: null チェックを入れます");

    const critExport = formatCritExport(reloaded);
    expect(critExport.source).toBe("rex-crit");
    expect(critExport.viewed_files).toEqual(["src/auth.ts"]);
    expect(critExport.files["src/auth.ts"]?.comments[0]?.start_line).toBe(12);
    expect(critExport.files["src/auth.ts"]?.comments[0]?.end_line).toBe(15);

    expect(deleteCommentFromState(reloaded, c1.id)).toBe(true);
    expect(reloaded.comments).toHaveLength(0);

    expect(await clearReviewState(repoRoot)).toBe(true);
    expect(await clearReviewState(repoRoot)).toBe(false);
  });

  it("parses file, single-line, and line-range comment targets", () => {
    expect(parseCommentTarget("src/a.ts:42")).toEqual({
      file: "src/a.ts",
      startLine: 42,
      endLine: 42,
      side: "new",
    });
    expect(parseCommentTarget("src/a.ts:50-40", "old")).toEqual({
      file: "src/a.ts",
      startLine: 40,
      endLine: 50,
      side: "old",
    });
    expect(parseCommentTarget("README.md")).toEqual({
      file: "README.md",
      startLine: null,
      endLine: null,
      side: "file",
    });
  });
});
