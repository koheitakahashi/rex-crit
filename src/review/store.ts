import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type {
  CommentReply,
  CommentSide,
  ReviewComment,
  ReviewState,
} from "../types.js";

export function getReviewsRootDir(): string {
  const base = process.env.REX_CRIT_DIR || path.join(os.homedir(), ".rex-crit");
  return path.join(base, "reviews");
}

export function computeRepoId(repoRoot: string): string {
  let canonical = path.resolve(repoRoot);
  try {
    canonical = fs.realpathSync(canonical);
  } catch {
    // Keep resolved path when directory does not exist yet
  }
  const slug = path
    .basename(canonical)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "repo";
  const hash = crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 12);
  return `${slug}-${hash}`;
}

export function getReviewFilePath(repoRoot: string): string {
  const repoId = computeRepoId(repoRoot);
  return path.join(getReviewsRootDir(), `${repoId}.json`);
}

export function createEmptyReviewState(repoRoot: string): ReviewState {
  return {
    version: 1,
    repoId: computeRepoId(repoRoot),
    repoRoot: path.resolve(repoRoot),
    updatedAt: new Date().toISOString(),
    viewedFiles: {},
    comments: [],
  };
}

export async function loadReviewState(repoRoot: string): Promise<ReviewState> {
  const filePath = getReviewFilePath(repoRoot);
  try {
    const raw = await fsp.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<ReviewState>;
    return {
      version: 1,
      repoId: parsed.repoId || computeRepoId(repoRoot),
      repoRoot: parsed.repoRoot || path.resolve(repoRoot),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      viewedFiles: parsed.viewedFiles && typeof parsed.viewedFiles === "object" ? parsed.viewedFiles : {},
      comments: Array.isArray(parsed.comments) ? parsed.comments : [],
    };
  } catch {
    return createEmptyReviewState(repoRoot);
  }
}

export async function saveReviewState(state: ReviewState): Promise<string> {
  const dir = getReviewsRootDir();
  await fsp.mkdir(dir, { recursive: true });
  const filePath = getReviewFilePath(state.repoRoot);
  const nextState: ReviewState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(nextState, null, 2) + "\n", "utf8");
  await fsp.rename(tmpPath, filePath);
  return filePath;
}

export async function clearReviewState(repoRoot: string): Promise<boolean> {
  const filePath = getReviewFilePath(repoRoot);
  try {
    await fsp.unlink(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

export function defaultAuthor(): string {
  return process.env.REX_CRIT_AUTHOR || process.env.USER || os.userInfo().username || "reviewer";
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

export interface AddCommentInput {
  file: string;
  side: CommentSide;
  startLine: number | null;
  endLine: number | null;
  body: string;
  author?: string;
  codeSnippet?: string;
}

export function addCommentToState(state: ReviewState, input: AddCommentInput): ReviewComment {
  const now = new Date().toISOString();
  const start = input.startLine;
  const end = input.endLine ?? input.startLine;
  const comment: ReviewComment = {
    id: generateId("c"),
    file: input.file,
    side: input.side,
    startLine: start !== null && end !== null ? Math.min(start, end) : start,
    endLine: start !== null && end !== null ? Math.max(start, end) : end,
    body: input.body.trim(),
    author: input.author || defaultAuthor(),
    createdAt: now,
    updatedAt: now,
    resolved: false,
    codeSnippet: input.codeSnippet,
    replies: [],
  };
  state.comments.push(comment);
  state.updatedAt = now;
  return comment;
}

export function editCommentInState(
  state: ReviewState,
  commentId: string,
  newBody: string,
): ReviewComment | null {
  const comment = state.comments.find((c) => c.id === commentId);
  if (!comment) return null;
  comment.body = newBody.trim();
  comment.updatedAt = new Date().toISOString();
  state.updatedAt = comment.updatedAt;
  return comment;
}

export function deleteCommentFromState(state: ReviewState, commentId: string): boolean {
  const idx = state.comments.findIndex((c) => c.id === commentId);
  if (idx === -1) return false;
  state.comments.splice(idx, 1);
  state.updatedAt = new Date().toISOString();
  return true;
}

export function addReplyToState(
  state: ReviewState,
  commentId: string,
  body: string,
  author?: string,
): CommentReply | null {
  const comment = state.comments.find((c) => c.id === commentId);
  if (!comment) return null;
  const now = new Date().toISOString();
  const reply: CommentReply = {
    id: generateId("r"),
    author: author || defaultAuthor(),
    body: body.trim(),
    createdAt: now,
  };
  comment.replies.push(reply);
  comment.updatedAt = now;
  state.updatedAt = now;
  return reply;
}

export function toggleCommentResolved(state: ReviewState, commentId: string): ReviewComment | null {
  const comment = state.comments.find((c) => c.id === commentId);
  if (!comment) return null;
  comment.resolved = !comment.resolved;
  comment.updatedAt = new Date().toISOString();
  state.updatedAt = comment.updatedAt;
  return comment;
}

export function toggleFileViewed(state: ReviewState, filePath: string): boolean {
  const next = !state.viewedFiles[filePath];
  if (next) {
    state.viewedFiles[filePath] = true;
  } else {
    delete state.viewedFiles[filePath];
  }
  state.updatedAt = new Date().toISOString();
  return next;
}

export interface ParsedCommentTarget {
  file: string;
  startLine: number | null;
  endLine: number | null;
  side: CommentSide;
}

/**
 * Parse `<file>:<line>`, `<file>:<start>-<end>`, or `<file>` (file-level comment).
 */
export function parseCommentTarget(
  target: string,
  sideHint?: CommentSide,
): ParsedCommentTarget {
  const match = target.match(/^(.*?):(\d+)(?:-(\d+))?$/);
  if (!match) {
    return {
      file: target,
      startLine: null,
      endLine: null,
      side: "file",
    };
  }
  const file = match[1]!;
  const start = Number(match[2]);
  const end = match[3] ? Number(match[3]) : start;
  return {
    file,
    startLine: Math.min(start, end),
    endLine: Math.max(start, end),
    side: sideHint && sideHint !== "file" ? sideHint : "new",
  };
}
