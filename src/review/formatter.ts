import path from "node:path";
import type { DiffDataset, ReviewComment, ReviewState } from "../types.js";

export function formatLocationLabel(comment: ReviewComment): string {
  if (comment.side === "file" || comment.startLine === null) {
    return `${comment.file} (file)`;
  }
  const lineRange =
    comment.endLine !== null && comment.endLine !== comment.startLine
      ? `L${comment.startLine}-L${comment.endLine}`
      : `L${comment.startLine}`;
  const sideTag = comment.side === "old" ? " [old]" : "";
  return `${comment.file}:${lineRange}${sideTag}`;
}

function guessFenceLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase().slice(1);
  const map: Record<string, string> = {
    ts: "ts",
    tsx: "tsx",
    js: "js",
    jsx: "jsx",
    mjs: "js",
    cjs: "js",
    go: "go",
    rs: "rust",
    rb: "ruby",
    py: "python",
    lua: "lua",
    json: "json",
    yml: "yaml",
    yaml: "yaml",
    md: "markdown",
    sh: "sh",
    zsh: "sh",
    css: "css",
    html: "html",
  };
  return map[ext] ?? "";
}

export interface FormatMarkdownOptions {
  includeResolved?: boolean;
  dataset?: Pick<DiffDataset, "repoName" | "branch" | "mode" | "pr">;
  title?: string;
}

export function formatReviewMarkdown(
  comments: ReviewComment[],
  options: FormatMarkdownOptions = {},
): string {
  const selected = options.includeResolved
    ? comments
    : comments.filter((c) => !c.resolved);

  if (selected.length === 0) {
    return "No unresolved review comments.";
  }

  const lines: string[] = [];
  const headerTitle = options.title || "Code Review Comments (rex-crit)";
  lines.push(`## ${headerTitle}`);

  if (options.dataset) {
    const metaParts: string[] = [];
    metaParts.push(`Repo: \`${options.dataset.repoName}\``);
    if (options.dataset.pr) {
      metaParts.push(`PR: #${options.dataset.pr.number} ${options.dataset.pr.title}`);
    } else {
      metaParts.push(`Branch: \`${options.dataset.branch}\``);
    }
    metaParts.push(`Mode: \`${options.dataset.mode}\``);
    lines.push(metaParts.join(" | "));
  }

  lines.push("");

  // Group by file while preserving stable order
  const byFile = new Map<string, ReviewComment[]>();
  for (const c of selected) {
    const list = byFile.get(c.file) ?? [];
    list.push(c);
    byFile.set(c.file, list);
  }

  for (const [file, fileComments] of byFile) {
    const sorted = [...fileComments].sort((a, b) => {
      const aLine = a.startLine ?? 0;
      const bLine = b.startLine ?? 0;
      return aLine - bLine;
    });
    const fenceLang = guessFenceLanguage(file);

    for (const c of sorted) {
      const loc = formatLocationLabel(c);
      const statusBadge = c.resolved ? " [Resolved]" : "";
      lines.push(`### \`${loc}\`${statusBadge}`);

      if (c.codeSnippet && c.codeSnippet.trim().length > 0) {
        lines.push(`\`\`\`${fenceLang}`);
        lines.push(c.codeSnippet);
        lines.push("```");
      }

      lines.push(c.body);

      if (c.replies.length > 0) {
        lines.push("");
        for (const r of c.replies) {
          lines.push(`> **${r.author}**: ${r.body}`);
        }
      }
      lines.push("");
    }
  }

  lines.push("Please address these review comments.");
  return lines.join("\n").trimEnd() + "\n";
}

export interface CritCompatibleComment {
  id: string;
  start_line: number;
  end_line: number;
  side: "old" | "new" | "file";
  body: string;
  author: string;
  resolved: boolean;
  created_at: string;
  updated_at: string;
  replies: Array<{
    id: string;
    author: string;
    body: string;
    created_at: string;
  }>;
}

export interface CritCompatibleExport {
  version: 1;
  source: "rex-crit";
  repo_root: string;
  updated_at: string;
  viewed_files: string[];
  files: Record<string, { comments: CritCompatibleComment[] }>;
}

/**
 * Export review state into a crit-compatible JSON structure.
 */
export function formatCritExport(state: ReviewState): CritCompatibleExport {
  const files: Record<string, { comments: CritCompatibleComment[] }> = {};
  for (const c of state.comments) {
    const entry = files[c.file] ?? { comments: [] };
    entry.comments.push({
      id: c.id,
      start_line: c.startLine ?? 0,
      end_line: c.endLine ?? c.startLine ?? 0,
      side: c.side,
      body: c.body,
      author: c.author,
      resolved: c.resolved,
      created_at: c.createdAt,
      updated_at: c.updatedAt,
      replies: c.replies.map((r) => ({
        id: r.id,
        author: r.author,
        body: r.body,
        created_at: r.createdAt,
      })),
    });
    files[c.file] = entry;
  }

  return {
    version: 1,
    source: "rex-crit",
    repo_root: state.repoRoot,
    updated_at: state.updatedAt,
    viewed_files: Object.entries(state.viewedFiles)
      .filter(([, viewed]) => viewed)
      .map(([file]) => file)
      .sort(),
    files,
  };
}
