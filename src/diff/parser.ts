import type { DiffFile, DiffHunk, DiffLine, FileStatus } from "../types.js";
import { computeWordDiff } from "./word-diff.js";

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    const bytes: number[] = [];
    for (let i = 0; i < inner.length; i++) {
      if (inner[i] === "\\" && i + 1 < inner.length) {
        const next = inner[i + 1]!;
        if (next >= "0" && next <= "7") {
          const oct = inner.slice(i + 1, i + 4);
          if (/^[0-7]{3}$/.test(oct)) {
            bytes.push(parseInt(oct, 8));
            i += 3;
            continue;
          }
        }
        const escapes: Record<string, number> = {
          n: 10,
          r: 13,
          t: 9,
          "\\": 92,
          '"': 34,
        };
        if (escapes[next] !== undefined) {
          bytes.push(escapes[next]!);
          i++;
          continue;
        }
      }
      const chBytes = Buffer.from(inner[i]!, "utf8");
      for (const b of chBytes) bytes.push(b);
    }
    return Buffer.from(bytes).toString("utf8");
  }
  return trimmed;
}

function stripDiffPrefix(path: string): string {
  const unquoted = unquoteGitPath(path);
  if (unquoted.startsWith("a/") || unquoted.startsWith("b/")) {
    return unquoted.slice(2);
  }
  return unquoted;
}

function parseDiffGitHeaderPaths(line: string): { oldPath: string; newPath: string } | null {
  // Format: diff --git a/foo b/bar  OR  diff --git "a/foo bar" "b/foo bar"
  const rest = line.slice("diff --git ".length).trim();
  const tokens: string[] = [];
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && rest[i] === " ") i++;
    if (i >= rest.length) break;
    if (rest[i] === '"') {
      let end = i + 1;
      while (end < rest.length) {
        if (rest[end] === "\\" && end + 1 < rest.length) {
          end += 2;
          continue;
        }
        if (rest[end] === '"') {
          end++;
          break;
        }
        end++;
      }
      tokens.push(rest.slice(i, end));
      i = end;
    } else {
      let end = i;
      while (end < rest.length && rest[end] !== " ") end++;
      tokens.push(rest.slice(i, end));
      i = end;
    }
  }
  if (tokens.length === 2) {
    return {
      oldPath: stripDiffPrefix(tokens[0]!),
      newPath: stripDiffPrefix(tokens[1]!),
    };
  }
  // Fallback for unquoted paths containing spaces: find " b/"
  const splitIdx = rest.indexOf(" b/");
  if (splitIdx !== -1) {
    return {
      oldPath: stripDiffPrefix(rest.slice(0, splitIdx)),
      newPath: stripDiffPrefix(rest.slice(splitIdx + 1)),
    };
  }
  return null;
}

/**
 * Populate wordSpans on paired consecutive del/add blocks inside each hunk.
 */
export function attachWordDiffs(hunk: DiffHunk): void {
  const lines = hunk.lines;
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.type !== "del") {
      i++;
      continue;
    }
    const delStart = i;
    while (i < lines.length && lines[i]!.type === "del") i++;
    const delEnd = i;
    const addStart = i;
    while (i < lines.length && lines[i]!.type === "add") i++;
    const addEnd = i;

    const delCount = delEnd - delStart;
    const addCount = addEnd - addStart;
    const pairCount = Math.min(delCount, addCount);

    for (let k = 0; k < pairCount; k++) {
      const delLine = lines[delStart + k]!;
      const addLine = lines[addStart + k]!;
      const { oldSpans, newSpans } = computeWordDiff(delLine.content, addLine.content);
      delLine.wordSpans = oldSpans;
      addLine.wordSpans = newSpans;
    }
  }
}

/**
 * Parse a git unified diff output into structured DiffFile objects,
 * including renames, binary files, new/deleted files, mode changes,
 * hunk headers, exact old/new line numbers, and word-level diff spans.
 */
export function parseUnifiedDiff(diffText: string): DiffFile[] {
  if (!diffText || diffText.trim().length === 0) return [];

  const rawLines = diffText.replace(/\r\n/g, "\n").split("\n");
  // Drop trailing empty line caused by final newline
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const files: DiffFile[] = [];
  let currentFile: DiffFile | null = null;
  let currentHunk: DiffHunk | null = null;
  let oldLineNum = 0;
  let newLineNum = 0;

  const finalizeFile = () => {
    if (!currentFile) return;
    for (const hunk of currentFile.hunks) {
      attachWordDiffs(hunk);
    }
    files.push(currentFile);
    currentFile = null;
    currentHunk = null;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!;

    if (line.startsWith("diff --git ")) {
      finalizeFile();
      const parsed = parseDiffGitHeaderPaths(line);
      currentFile = {
        oldPath: parsed?.oldPath ?? "",
        path: parsed?.newPath ?? "",
        status: "M",
        additions: 0,
        deletions: 0,
        isBinary: false,
        hunks: [],
      };
      continue;
    }

    // Handle standalone unified diffs without `diff --git` header
    if (!currentFile && line.startsWith("--- ")) {
      const next = rawLines[i + 1] ?? "";
      if (next.startsWith("+++ ")) {
        const oldP = line.slice(4).split("\t")[0] ?? "";
        const newP = next.slice(4).split("\t")[0] ?? "";
        const isNew = oldP === "/dev/null";
        const isDel = newP === "/dev/null";
        const status: FileStatus = isNew ? "A" : isDel ? "D" : "M";
        const oldPath = isNew ? stripDiffPrefix(newP) : stripDiffPrefix(oldP);
        const newPath = isDel ? stripDiffPrefix(oldP) : stripDiffPrefix(newP);
        currentFile = {
          oldPath,
          path: newPath,
          status,
          additions: 0,
          deletions: 0,
          isBinary: false,
          hunks: [],
        };
        i++; // skip +++ line
        continue;
      }
    }

    if (!currentFile) continue;

    // Inside file metadata (before first hunk or between hunks)
    if (!currentHunk) {
      if (line.startsWith("new file mode ")) {
        currentFile.status = "A";
        currentFile.newMode = line.slice("new file mode ".length).trim();
        continue;
      }
      if (line.startsWith("deleted file mode ")) {
        currentFile.status = "D";
        currentFile.oldMode = line.slice("deleted file mode ".length).trim();
        continue;
      }
      if (line.startsWith("old mode ")) {
        currentFile.oldMode = line.slice("old mode ".length).trim();
        continue;
      }
      if (line.startsWith("new mode ")) {
        currentFile.newMode = line.slice("new mode ".length).trim();
        continue;
      }
      if (line.startsWith("similarity index ")) {
        const m = line.match(/^similarity index (\d+)%/);
        if (m) currentFile.similarity = Number(m[1]);
        continue;
      }
      if (line.startsWith("rename from ")) {
        currentFile.status = "R";
        currentFile.oldPath = unquoteGitPath(line.slice("rename from ".length));
        continue;
      }
      if (line.startsWith("rename to ")) {
        currentFile.status = "R";
        currentFile.path = unquoteGitPath(line.slice("rename to ".length));
        continue;
      }
      if (line.startsWith("copy from ")) {
        currentFile.status = "C";
        currentFile.oldPath = unquoteGitPath(line.slice("copy from ".length));
        continue;
      }
      if (line.startsWith("copy to ")) {
        currentFile.status = "C";
        currentFile.path = unquoteGitPath(line.slice("copy to ".length));
        continue;
      }
      if (line.startsWith("Binary files ") || line === "GIT binary patch") {
        currentFile.isBinary = true;
        continue;
      }
      if (line.startsWith("--- ")) {
        const p = line.slice(4).split("\t")[0] ?? "";
        if (p === "/dev/null") {
          currentFile.status = "A";
        } else if (!currentFile.oldPath) {
          currentFile.oldPath = stripDiffPrefix(p);
        }
        continue;
      }
      if (line.startsWith("+++ ")) {
        const p = line.slice(4).split("\t")[0] ?? "";
        if (p === "/dev/null") {
          currentFile.status = "D";
        } else if (!currentFile.path) {
          currentFile.path = stripDiffPrefix(p);
        }
        continue;
      }
      if (line.startsWith("index ")) {
        continue;
      }
    }

    const hunkMatch = line.match(HUNK_HEADER_RE);
    if (hunkMatch) {
      oldLineNum = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      newLineNum = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      const section = hunkMatch[5]?.trim() || undefined;
      currentHunk = {
        header: line,
        oldStart: oldLineNum,
        oldCount,
        newStart: newLineNum,
        newCount,
        section,
        lines: [],
      };
      currentFile.hunks.push(currentHunk);
      continue;
    }

    if (currentHunk) {
      if (line.startsWith("+")) {
        const diffLine: DiffLine = {
          type: "add",
          content: line.slice(1),
          oldLine: null,
          newLine: newLineNum++,
        };
        currentHunk.lines.push(diffLine);
        currentFile.additions++;
      } else if (line.startsWith("-")) {
        const diffLine: DiffLine = {
          type: "del",
          content: line.slice(1),
          oldLine: oldLineNum++,
          newLine: null,
        };
        currentHunk.lines.push(diffLine);
        currentFile.deletions++;
      } else if (line.startsWith(" ")) {
        const diffLine: DiffLine = {
          type: "context",
          content: line.slice(1),
          oldLine: oldLineNum++,
          newLine: newLineNum++,
        };
        currentHunk.lines.push(diffLine);
      } else if (line.startsWith("\\")) {
        currentHunk.lines.push({
          type: "meta",
          content: line,
          oldLine: null,
          newLine: null,
        });
      } else if (line.length === 0) {
        // Some diffs emit empty lines for blank context lines
        currentHunk.lines.push({
          type: "context",
          content: "",
          oldLine: oldLineNum++,
          newLine: newLineNum++,
        });
      }
    }
  }

  finalizeFile();
  return files;
}
