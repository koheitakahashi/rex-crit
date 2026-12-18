import fs from "node:fs/promises";
import path from "node:path";
import { parseUnifiedDiff } from "../diff/parser.js";
import type {
  DiffDataset,
  DiffFile,
  DiffLine,
  DiffLoadOptions,
  PullRequestMeta,
} from "../types.js";
import { execCommand } from "./exec.js";

const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const MAX_UNTRACKED_BYTES = 1024 * 1024 * 2; // 2MB

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return execCommand("git", ["-c", "core.quotepath=false", ...args], { cwd });
}

export async function getRepoRoot(cwd: string): Promise<string> {
  const res = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (res.exitCode !== 0 || !res.stdout.trim()) {
    throw new Error(`Not a git repository: ${cwd}${res.stderr ? ` (${res.stderr.trim()})` : ""}`);
  }
  return res.stdout.trim();
}

export async function hasHeadCommit(repoRoot: string): Promise<boolean> {
  const res = await runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
  return res.exitCode === 0;
}

export async function getCurrentBranch(repoRoot: string): Promise<string> {
  const sym = await runGit(repoRoot, ["symbolic-ref", "--short", "HEAD"]);
  if (sym.exitCode === 0 && sym.stdout.trim()) {
    return sym.stdout.trim();
  }
  const sha = await runGit(repoRoot, ["rev-parse", "--short", "HEAD"]);
  if (sha.exitCode === 0 && sha.stdout.trim()) {
    return `detached@${sha.stdout.trim()}`;
  }
  return "(initial)";
}

export async function detectBaseBranch(repoRoot: string): Promise<string> {
  const originHead = await runGit(repoRoot, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead.exitCode === 0 && originHead.stdout.trim()) {
    const ref = originHead.stdout.trim();
    const short = ref.replace(/^origin\//, "");
    const localCheck = await runGit(repoRoot, ["rev-parse", "--verify", short]);
    if (localCheck.exitCode === 0) return short;
    return ref;
  }

  for (const candidate of ["main", "master", "origin/main", "origin/master"]) {
    const check = await runGit(repoRoot, ["rev-parse", "--verify", candidate]);
    if (check.exitCode === 0) return candidate;
  }

  return "main";
}

function isBinaryBuffer(buf: Buffer): boolean {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

async function buildUntrackedFileDiff(repoRoot: string, relPath: string): Promise<DiffFile | null> {
  const absPath = path.join(repoRoot, relPath);
  let stat;
  try {
    stat = await fs.stat(absPath);
  } catch {
    return null;
  }
  if (!stat.isFile()) return null;

  if (stat.size > MAX_UNTRACKED_BYTES) {
    return {
      path: relPath,
      oldPath: relPath,
      status: "?",
      additions: 0,
      deletions: 0,
      isBinary: true,
      isUntracked: true,
      hunks: [],
    };
  }

  let buf: Buffer;
  try {
    buf = await fs.readFile(absPath);
  } catch {
    return null;
  }

  if (isBinaryBuffer(buf)) {
    return {
      path: relPath,
      oldPath: relPath,
      status: "?",
      additions: 0,
      deletions: 0,
      isBinary: true,
      isUntracked: true,
      hunks: [],
    };
  }

  const text = buf.toString("utf8").replace(/\r\n/g, "\n");
  if (text.length === 0) {
    return {
      path: relPath,
      oldPath: relPath,
      status: "?",
      additions: 0,
      deletions: 0,
      isBinary: false,
      isUntracked: true,
      hunks: [],
    };
  }

  const rawLines = text.split("\n");
  const hadTrailingNewline = text.endsWith("\n");
  if (hadTrailingNewline) rawLines.pop();

  const lines: DiffLine[] = rawLines.map((content, idx) => ({
    type: "add",
    content,
    oldLine: null,
    newLine: idx + 1,
  }));

  return {
    path: relPath,
    oldPath: relPath,
    status: "?",
    additions: lines.length,
    deletions: 0,
    isBinary: false,
    isUntracked: true,
    hunks: [
      {
        header: `@@ -0,0 +1,${lines.length} @@ (untracked file)`,
        oldStart: 0,
        oldCount: 0,
        newStart: 1,
        newCount: lines.length,
        section: "(untracked file)",
        lines,
      },
    ],
  };
}

async function listUntrackedFiles(repoRoot: string, paths?: string[]): Promise<DiffFile[]> {
  const args = ["ls-files", "--others", "--exclude-standard", "-z"];
  if (paths && paths.length > 0) {
    args.push("--", ...paths);
  }
  const res = await runGit(repoRoot, args);
  if (res.exitCode !== 0 || !res.stdout) return [];

  const relPaths = res.stdout.split("\0").filter(Boolean);
  const files: DiffFile[] = [];
  const CONCURRENCY = 16;
  for (let i = 0; i < relPaths.length; i += CONCURRENCY) {
    const batch = relPaths.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((relPath) => buildUntrackedFileDiff(repoRoot, relPath)));
    for (const df of results) {
      if (df) files.push(df);
    }
  }
  return files;
}

function filterFilesByPaths(files: DiffFile[], paths?: string[]): DiffFile[] {
  if (!paths || paths.length === 0) return files;
  const normalized = paths.map((p) => p.replace(/^\.\//, "").replace(/\/+$/, ""));
  return files.filter((f) =>
    normalized.some(
      (p) =>
        f.path === p ||
        f.oldPath === p ||
        f.path.startsWith(`${p}/`) ||
        f.oldPath.startsWith(`${p}/`),
    ),
  );
}

async function loadPullRequestDiff(
  cwd: string,
  prRef: string,
  paths?: string[],
): Promise<{ pr: PullRequestMeta; files: DiffFile[] }> {
  const [viewRes, diffRes] = await Promise.all([
    execCommand(
      "gh",
      [
        "pr",
        "view",
        prRef,
        "--json",
        "number,title,body,url,state,author,baseRefName,headRefName,labels,additions,deletions",
      ],
      { cwd },
    ),
    execCommand("gh", ["pr", "diff", prRef], { cwd }),
  ]);
  if (viewRes.exitCode !== 0) {
    throw new Error(`gh pr view failed: ${viewRes.stderr.trim() || viewRes.stdout.trim()}`);
  }
  if (diffRes.exitCode !== 0) {
    throw new Error(`gh pr diff failed: ${diffRes.stderr.trim() || diffRes.stdout.trim()}`);
  }

  const raw = JSON.parse(viewRes.stdout) as {
    number: number;
    title: string;
    body?: string;
    url: string;
    state: string;
    author?: { login?: string };
    baseRefName?: string;
    headRefName?: string;
    labels?: Array<{ name: string }>;
    additions?: number;
    deletions?: number;
  };

  const pr: PullRequestMeta = {
    number: raw.number,
    title: raw.title,
    body: raw.body ?? "",
    url: raw.url,
    state: raw.state,
    author: raw.author?.login ?? "unknown",
    baseRefName: raw.baseRefName ?? "main",
    headRefName: raw.headRefName ?? "",
    labels: (raw.labels ?? []).map((l) => l.name),
    additions: raw.additions,
    deletions: raw.deletions,
  };

  const files = filterFilesByPaths(parseUnifiedDiff(diffRes.stdout), paths);
  return { pr, files };
}

export async function loadDiffDataset(options: DiffLoadOptions): Promise<DiffDataset> {
  let resolvedCwd = path.resolve(options.cwd);
  try {
    resolvedCwd = await fs.realpath(resolvedCwd);
  } catch {
    // Keep path.resolve if path cannot be realpath'd
  }

  if (options.mode === "pr") {
    if (!options.pr) {
      throw new Error("--pr requires a PR number or URL");
    }
    let repoRoot = resolvedCwd;
    try {
      repoRoot = await getRepoRoot(resolvedCwd);
    } catch {
      // Allow PR view by URL even outside a git repo
    }
    const { pr, files } = await loadPullRequestDiff(repoRoot, options.pr, options.paths);
    const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
    const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);
    return {
      repoRoot,
      repoName: path.basename(repoRoot),
      branch: pr.headRefName || `pr#${pr.number}`,
      mode: "pr",
      baseBranch: pr.baseRefName,
      pr,
      files,
      totalAdditions,
      totalDeletions,
      loadedAt: new Date().toISOString(),
    };
  }

  const repoRoot = await getRepoRoot(resolvedCwd);
  const repoName = path.basename(repoRoot);
  const [branch, headExists] = await Promise.all([
    getCurrentBranch(repoRoot),
    hasHeadCommit(repoRoot),
  ]);

  // Convert user path specs relative to repoRoot when cwd is a subdirectory
  const relPaths =
    options.paths && options.paths.length > 0
      ? options.paths.map((p) => {
          const abs = path.resolve(resolvedCwd, p);
          const rel = path.relative(repoRoot, abs);
          return rel === "" ? "." : rel;
        })
      : undefined;

  const baseFlags = ["diff", "--no-color", "--no-ext-diff", "-M"];
  const pathSuffix = relPaths && relPaths.length > 0 ? ["--", ...relPaths] : [];

  let files: DiffFile[] = [];
  let baseBranch: string | undefined;
  let rangeSpec: string | undefined;

  if (options.mode === "working") {
    const targetRef = headExists ? "HEAD" : EMPTY_TREE_SHA;
    const [diffRes, allUntracked] = await Promise.all([
      runGit(repoRoot, [...baseFlags, targetRef, ...pathSuffix]),
      listUntrackedFiles(repoRoot, relPaths),
    ]);
    if (diffRes.exitCode !== 0 && diffRes.stderr.trim()) {
      throw new Error(`git diff failed: ${diffRes.stderr.trim()}`);
    }
    const tracked = parseUnifiedDiff(diffRes.stdout);
    const trackedPaths = new Set(tracked.map((f) => f.path));
    const untracked = allUntracked.filter((u) => !trackedPaths.has(u.path));
    files = [...tracked, ...untracked];
  } else if (options.mode === "staged") {
    const diffRes = await runGit(repoRoot, [...baseFlags, "--cached", ...pathSuffix]);
    if (diffRes.exitCode !== 0 && diffRes.stderr.trim()) {
      throw new Error(`git diff --cached failed: ${diffRes.stderr.trim()}`);
    }
    files = parseUnifiedDiff(diffRes.stdout);
  } else if (options.mode === "unstaged") {
    const [diffRes, allUntracked] = await Promise.all([
      runGit(repoRoot, [...baseFlags, ...pathSuffix]),
      listUntrackedFiles(repoRoot, relPaths),
    ]);
    if (diffRes.exitCode !== 0 && diffRes.stderr.trim()) {
      throw new Error(`git diff failed: ${diffRes.stderr.trim()}`);
    }
    const tracked = parseUnifiedDiff(diffRes.stdout);
    const trackedPaths = new Set(tracked.map((f) => f.path));
    const untracked = allUntracked.filter((u) => !trackedPaths.has(u.path));
    files = [...tracked, ...untracked];
  } else if (options.mode === "branch") {
    baseBranch = options.baseBranch || (await detectBaseBranch(repoRoot));
    if (!headExists) {
      files = [];
    } else {
      const mbRes = await runGit(repoRoot, ["merge-base", baseBranch, "HEAD"]);
      if (mbRes.exitCode !== 0 || !mbRes.stdout.trim()) {
        throw new Error(
          `Could not find merge-base between '${baseBranch}' and HEAD${mbRes.stderr ? `: ${mbRes.stderr.trim()}` : ""}`,
        );
      }
      const mergeBase = mbRes.stdout.trim();
      const diffRes = await runGit(repoRoot, [...baseFlags, mergeBase, "HEAD", ...pathSuffix]);
      if (diffRes.exitCode !== 0 && diffRes.stderr.trim()) {
        throw new Error(`git diff failed: ${diffRes.stderr.trim()}`);
      }
      files = parseUnifiedDiff(diffRes.stdout);
    }
  } else if (options.mode === "range") {
    if (!options.range) {
      throw new Error("--range requires a revision range like base..head");
    }
    rangeSpec = options.range;
    const diffRes = await runGit(repoRoot, [...baseFlags, rangeSpec, ...pathSuffix]);
    if (diffRes.exitCode !== 0) {
      throw new Error(`git diff ${rangeSpec} failed: ${diffRes.stderr.trim()}`);
    }
    files = parseUnifiedDiff(diffRes.stdout);
  }

  files.sort((a, b) => a.path.localeCompare(b.path));

  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

  return {
    repoRoot,
    repoName,
    branch,
    mode: options.mode,
    baseBranch,
    rangeSpec,
    files,
    totalAdditions,
    totalDeletions,
    loadedAt: new Date().toISOString(),
  };
}
