import type {
  CommentSide,
  DiffFile,
  DiffHunk,
  DiffLine,
  ReviewComment,
  ViewMode,
} from "../types.js";
import { wrapTextToWidth } from "./width.js";

export type DisplayRow =
  | {
      kind: "file-header";
      fileIndex: number;
      file: DiffFile;
      collapsed: boolean;
      viewed: boolean;
      commentCount: number;
    }
  | {
      kind: "file-notice";
      fileIndex: number;
      file: DiffFile;
      text: string;
    }
  | {
      kind: "hunk-header";
      fileIndex: number;
      file: DiffFile;
      hunkIndex: number;
      hunk: DiffHunk;
    }
  | {
      kind: "unified-line";
      fileIndex: number;
      file: DiffFile;
      hunkIndex: number;
      line: DiffLine;
    }
  | {
      kind: "split-line";
      fileIndex: number;
      file: DiffFile;
      hunkIndex: number;
      left: DiffLine | null;
      right: DiffLine | null;
    }
  | {
      kind: "comment-card";
      fileIndex: number;
      file: DiffFile;
      comment: ReviewComment;
      part: "top" | "header" | "body" | "reply-sep" | "reply" | "bottom";
      text?: string;
      replyAuthor?: string;
      replyDate?: string;
    }
  | {
      kind: "spacer";
      fileIndex: number;
    };

export interface LayoutResult {
  rows: DisplayRow[];
  fileRowIndex: number[];
  hunkRowIndices: number[];
}

function appendCommentCardRows(
  rows: DisplayRow[],
  fileIndex: number,
  file: DiffFile,
  comment: ReviewComment,
  cardContentWidth: number,
): void {
  const wrapWidth = Math.max(20, cardContentWidth);
  rows.push({ kind: "comment-card", fileIndex, file, comment, part: "top" });
  rows.push({ kind: "comment-card", fileIndex, file, comment, part: "header" });

  const bodyLines = wrapTextToWidth(comment.body, wrapWidth);
  for (const line of bodyLines) {
    rows.push({ kind: "comment-card", fileIndex, file, comment, part: "body", text: line });
  }

  for (const reply of comment.replies) {
    rows.push({
      kind: "comment-card",
      fileIndex,
      file,
      comment,
      part: "reply-sep",
      replyAuthor: reply.author,
      replyDate: reply.createdAt,
    });
    const replyLines = wrapTextToWidth(reply.body, wrapWidth);
    for (const rLine of replyLines) {
      rows.push({
        kind: "comment-card",
        fileIndex,
        file,
        comment,
        part: "reply",
        text: rLine,
      });
    }
  }

  rows.push({ kind: "comment-card", fileIndex, file, comment, part: "bottom" });
}

interface SplitPair {
  left: DiffLine | null;
  right: DiffLine | null;
}

export function buildSplitPairs(hunk: DiffHunk): SplitPair[] {
  const pairs: SplitPair[] = [];
  const lines = hunk.lines;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (line.type === "context") {
      pairs.push({ left: line, right: line });
      i++;
      continue;
    }
    if (line.type === "meta") {
      pairs.push({ left: line, right: line });
      i++;
      continue;
    }
    if (line.type === "del" || line.type === "add") {
      const dels: DiffLine[] = [];
      const adds: DiffLine[] = [];
      while (i < lines.length && lines[i]!.type === "del") {
        dels.push(lines[i]!);
        i++;
      }
      while (i < lines.length && lines[i]!.type === "add") {
        adds.push(lines[i]!);
        i++;
      }
      const max = Math.max(dels.length, adds.length);
      for (let k = 0; k < max; k++) {
        pairs.push({
          left: dels[k] ?? null,
          right: adds[k] ?? null,
        });
      }
      continue;
    }
    i++;
  }

  return pairs;
}

export function buildDisplayRows(options: {
  files: DiffFile[];
  comments: ReviewComment[];
  viewedFiles: Record<string, boolean>;
  collapsedFiles: Set<string>;
  effectiveViewMode: ViewMode;
  diffAreaWidth: number;
}): LayoutResult {
  const {
    files,
    comments,
    viewedFiles,
    collapsedFiles,
    effectiveViewMode,
    diffAreaWidth,
  } = options;

  const rows: DisplayRow[] = [];
  const fileRowIndex: number[] = [];
  const hunkRowIndices: number[] = [];
  const cardContentWidth = Math.max(24, diffAreaWidth - 10);

  // Group comments by file
  const commentsByFile = new Map<string, ReviewComment[]>();
  for (const c of comments) {
    const list = commentsByFile.get(c.file) ?? [];
    list.push(c);
    commentsByFile.set(c.file, list);
  }

  for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
    const file = files[fileIndex]!;
    const fileComments = commentsByFile.get(file.path) ?? [];
    const collapsed = collapsedFiles.has(file.path);
    const viewed = Boolean(viewedFiles[file.path]);

    fileRowIndex.push(rows.length);
    rows.push({
      kind: "file-header",
      fileIndex,
      file,
      collapsed,
      viewed,
      commentCount: fileComments.length,
    });

    if (collapsed) {
      rows.push({ kind: "spacer", fileIndex });
      continue;
    }

    const renderedCommentIds = new Set<string>();

    // File-level comments appear directly under the file header
    for (const c of fileComments) {
      if (c.side === "file" || c.startLine === null) {
        appendCommentCardRows(rows, fileIndex, file, c, cardContentWidth);
        renderedCommentIds.add(c.id);
      }
    }

    const emitCommentsForLine = (oldLine: number | null, newLine: number | null) => {
      for (const c of fileComments) {
        if (renderedCommentIds.has(c.id)) continue;
        const anchor = c.endLine ?? c.startLine;
        if (anchor === null) continue;
        if (c.side === "old" && oldLine === anchor) {
          appendCommentCardRows(rows, fileIndex, file, c, cardContentWidth);
          renderedCommentIds.add(c.id);
        } else if (c.side !== "old" && newLine === anchor) {
          appendCommentCardRows(rows, fileIndex, file, c, cardContentWidth);
          renderedCommentIds.add(c.id);
        }
      }
    };

    if (file.isBinary) {
      rows.push({
        kind: "file-notice",
        fileIndex,
        file,
        text: "Binary file not shown.",
      });
    } else if (file.hunks.length === 0) {
      const notice =
        file.status === "R"
          ? `Renamed from ${file.oldPath} (${file.similarity ?? 100}% similarity, no content changes)`
          : file.oldMode && file.newMode && file.oldMode !== file.newMode
            ? `Mode changed: ${file.oldMode} → ${file.newMode}`
            : file.status === "A" || file.status === "?"
              ? "Empty new file."
              : "No textual diff hunks.";
      rows.push({ kind: "file-notice", fileIndex, file, text: notice });
    } else {
      for (let hunkIndex = 0; hunkIndex < file.hunks.length; hunkIndex++) {
        const hunk = file.hunks[hunkIndex]!;
        hunkRowIndices.push(rows.length);
        rows.push({
          kind: "hunk-header",
          fileIndex,
          file,
          hunkIndex,
          hunk,
        });

        if (effectiveViewMode === "split") {
          const pairs = buildSplitPairs(hunk);
          for (const pair of pairs) {
            rows.push({
              kind: "split-line",
              fileIndex,
              file,
              hunkIndex,
              left: pair.left,
              right: pair.right,
            });
            emitCommentsForLine(pair.left?.oldLine ?? null, pair.right?.newLine ?? null);
          }
        } else {
          for (const line of hunk.lines) {
            rows.push({
              kind: "unified-line",
              fileIndex,
              file,
              hunkIndex,
              line,
            });
            emitCommentsForLine(line.oldLine, line.newLine);
          }
        }
      }
    }

    // Emit any remaining comments whose line numbers were outside visible diff hunks
    for (const c of fileComments) {
      if (!renderedCommentIds.has(c.id)) {
        appendCommentCardRows(rows, fileIndex, file, c, cardContentWidth);
        renderedCommentIds.add(c.id);
      }
    }

    rows.push({ kind: "spacer", fileIndex });
  }

  return { rows, fileRowIndex, hunkRowIndices };
}

export interface RowLineRef {
  file: string;
  side: CommentSide;
  line: number | null;
  code: string;
}

/**
 * Extract the commentable line reference from a DisplayRow.
 */
export function getRowLineRef(row: DisplayRow | undefined): RowLineRef | null {
  if (!row) return null;
  if (row.kind === "unified-line") {
    const l = row.line;
    if (l.type === "meta") return null;
    if (l.type === "del") {
      return { file: row.file.path, side: "old", line: l.oldLine, code: l.content };
    }
    return { file: row.file.path, side: "new", line: l.newLine, code: l.content };
  }
  if (row.kind === "split-line") {
    if (row.right && row.right.type !== "meta" && row.right.newLine !== null) {
      return {
        file: row.file.path,
        side: "new",
        line: row.right.newLine,
        code: row.right.content,
      };
    }
    if (row.left && row.left.type !== "meta" && row.left.oldLine !== null) {
      return {
        file: row.file.path,
        side: "old",
        line: row.left.oldLine,
        code: row.left.content,
      };
    }
    return null;
  }
  if (row.kind === "file-header") {
    return { file: row.file.path, side: "file", line: null, code: "" };
  }
  return null;
}

export function getRowSearchText(row: DisplayRow): string {
  switch (row.kind) {
    case "file-header":
      return row.file.path;
    case "hunk-header":
      return row.hunk.header;
    case "unified-line":
      return row.line.content;
    case "split-line":
      return `${row.left?.content ?? ""} ${row.right?.content ?? ""}`;
    case "comment-card":
      return row.text ?? row.comment.body;
    case "file-notice":
      return row.text;
    case "spacer":
      return "";
  }
}

export interface SidebarItem {
  kind: "dir" | "file";
  label: string;
  depth: number;
  fileIndex?: number;
  file?: DiffFile;
  viewed?: boolean;
  commentCount?: number;
}

export function buildSidebarItems(
  files: DiffFile[],
  viewedFiles: Record<string, boolean>,
  comments: ReviewComment[],
): SidebarItem[] {
  const counts = new Map<string, number>();
  for (const c of comments) {
    if (!c.resolved) {
      counts.set(c.file, (counts.get(c.file) ?? 0) + 1);
    }
  }

  const items: SidebarItem[] = [];
  const emittedDirs = new Set<string>();

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    const parts = file.path.split("/");
    let acc = "";
    for (let d = 0; d < parts.length - 1; d++) {
      acc = acc ? `${acc}/${parts[d]}` : parts[d]!;
      if (!emittedDirs.has(acc)) {
        emittedDirs.add(acc);
        items.push({
          kind: "dir",
          label: `${parts[d]}/`,
          depth: d,
        });
      }
    }
    items.push({
      kind: "file",
      label: parts[parts.length - 1] ?? file.path,
      depth: Math.max(0, parts.length - 1),
      fileIndex: i,
      file,
      viewed: Boolean(viewedFiles[file.path]),
      commentCount: counts.get(file.path) ?? 0,
    });
  }

  return items;
}
