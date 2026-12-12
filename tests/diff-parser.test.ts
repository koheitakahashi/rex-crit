import { describe, expect, it } from "vitest";
import { parseUnifiedDiff } from "../src/diff/parser.js";

describe("parseUnifiedDiff", () => {
  it("parses modified file with accurate old/new line numbers and word diffs", () => {
    const diff = [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +10,4 @@ export function greet(name: string) {",
      " const prefix = 'Hello';",
      "-const msg = prefix + ' ' + oldName;",
      "+const msg = prefix + ', ' + newName;",
      " return msg;",
      "\\ No newline at end of file",
      "",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(1);
    const f = files[0]!;
    expect(f.path).toBe("src/app.ts");
    expect(f.status).toBe("M");
    expect(f.additions).toBe(1);
    expect(f.deletions).toBe(1);
    expect(f.hunks).toHaveLength(1);

    const hunk = f.hunks[0]!;
    expect(hunk.oldStart).toBe(10);
    expect(hunk.newStart).toBe(10);
    expect(hunk.section).toBe("export function greet(name: string) {");
    expect(hunk.lines).toHaveLength(5);

    expect(hunk.lines[0]).toMatchObject({ type: "context", oldLine: 10, newLine: 10 });
    expect(hunk.lines[1]).toMatchObject({ type: "del", oldLine: 11, newLine: null });
    expect(hunk.lines[2]).toMatchObject({ type: "add", oldLine: null, newLine: 11 });
    expect(hunk.lines[3]).toMatchObject({ type: "context", oldLine: 12, newLine: 12 });
    expect(hunk.lines[4]).toMatchObject({ type: "meta", oldLine: null, newLine: null });

    // Word-level diff should highlight only the changed tokens
    expect(hunk.lines[1]!.wordSpans?.some((s) => s.changed && s.text.includes("oldName"))).toBe(true);
    expect(hunk.lines[2]!.wordSpans?.some((s) => s.changed && s.text.includes("newName"))).toBe(true);
    expect(hunk.lines[1]!.wordSpans?.some((s) => !s.changed && s.text.includes("const msg"))).toBe(true);
  });

  it("parses new file, deleted file, renamed file, mode change, and binary file", () => {
    const diff = [
      "diff --git a/added.txt b/added.txt",
      "new file mode 100644",
      "index 0000000..1234567",
      "--- /dev/null",
      "+++ b/added.txt",
      "@@ -0,0 +1,2 @@",
      "+first line",
      "+second line",
      "diff --git a/removed.txt b/removed.txt",
      "deleted file mode 100644",
      "index 1234567..0000000",
      "--- a/removed.txt",
      "+++ /dev/null",
      "@@ -1,1 +0,0 @@",
      "-goodbye",
      "diff --git a/old-name.ts b/new-name.ts",
      "similarity index 100%",
      "rename from old-name.ts",
      "rename to new-name.ts",
      "diff --git a/script.sh b/script.sh",
      "old mode 100644",
      "new mode 100755",
      "diff --git a/logo.png b/logo.png",
      "index 1111111..2222222 100644",
      "Binary files a/logo.png and b/logo.png differ",
      "",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(5);

    expect(files[0]).toMatchObject({ path: "added.txt", status: "A", additions: 2, deletions: 0, newMode: "100644" });
    expect(files[1]).toMatchObject({ path: "removed.txt", status: "D", additions: 0, deletions: 1, oldMode: "100644" });
    expect(files[2]).toMatchObject({ oldPath: "old-name.ts", path: "new-name.ts", status: "R", similarity: 100 });
    expect(files[3]).toMatchObject({ path: "script.sh", status: "M", oldMode: "100644", newMode: "100755" });
    expect(files[4]).toMatchObject({ path: "logo.png", isBinary: true });
  });

  it("handles empty diff text", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \n")).toEqual([]);
  });
});
