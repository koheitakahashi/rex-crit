export type DiffMode = "working" | "staged" | "unstaged" | "branch" | "range" | "pr";

export type ViewMode = "split" | "unified";

export type ThemeName = "dark" | "light";

export type FileStatus = "M" | "A" | "D" | "R" | "C" | "?";

export interface WordDiffSpan {
  text: string;
  changed: boolean;
}

export type DiffLineType = "context" | "add" | "del" | "meta";

export interface DiffLine {
  type: DiffLineType;
  content: string;
  oldLine: number | null;
  newLine: number | null;
  wordSpans?: WordDiffSpan[];
}

export interface DiffHunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  section?: string;
  lines: DiffLine[];
}

export interface DiffFile {
  path: string;
  oldPath: string;
  status: FileStatus;
  additions: number;
  deletions: number;
  isBinary: boolean;
  isUntracked?: boolean;
  oldMode?: string;
  newMode?: string;
  similarity?: number;
  hunks: DiffHunk[];
}

export interface PullRequestMeta {
  number: number;
  title: string;
  body: string;
  url: string;
  state: string;
  author: string;
  baseRefName: string;
  headRefName: string;
  labels: string[];
  additions?: number;
  deletions?: number;
}

export interface DiffDataset {
  repoRoot: string;
  repoName: string;
  branch: string;
  mode: DiffMode;
  baseBranch?: string;
  rangeSpec?: string;
  pr?: PullRequestMeta;
  files: DiffFile[];
  totalAdditions: number;
  totalDeletions: number;
  loadedAt: string;
}

export interface DiffLoadOptions {
  cwd: string;
  mode: DiffMode;
  baseBranch?: string;
  range?: string;
  pr?: string;
  paths?: string[];
}

export type CommentSide = "old" | "new" | "file";

export interface CommentReply {
  id: string;
  author: string;
  body: string;
  createdAt: string;
}

export interface ReviewComment {
  id: string;
  file: string;
  side: CommentSide;
  startLine: number | null;
  endLine: number | null;
  body: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  resolved: boolean;
  codeSnippet?: string;
  replies: CommentReply[];
}

export interface ReviewState {
  version: 1;
  repoId: string;
  repoRoot: string;
  updatedAt: string;
  viewedFiles: Record<string, boolean>;
  comments: ReviewComment[];
}

export type SyntaxTokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "comment"
  | "number"
  | "type"
  | "operator"
  | "property"
  | "punctuation";

export interface SyntaxToken {
  text: string;
  kind: SyntaxTokenKind;
}
