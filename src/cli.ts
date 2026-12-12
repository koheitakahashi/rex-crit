import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getRepoRoot, loadDiffDataset } from "./git/loader.js";
import { formatCritExport, formatLocationLabel, formatReviewMarkdown } from "./review/formatter.js";
import {
  addCommentToState,
  addReplyToState,
  clearReviewState,
  loadReviewState,
  parseCommentTarget,
  saveReviewState,
} from "./review/store.js";
import { RexCritApp } from "./tui/app.js";
import { renderFrame, type RenderState } from "./tui/renderer.js";
import type { CommentSide, DiffMode, ThemeName, ViewMode } from "./types.js";

const VERSION = "0.1.0";

const HELP_TEXT = `rex-crit v${VERSION} — GitHub PR-like TUI diff viewer & inline review for Rex

Usage:
  rex-crit [options] [path...]               Launch interactive TUI diff viewer
  rex-crit comments [options]                Output review comments (AI-agent friendly)
  rex-crit comment <file[:line[-end]]> <body> Add a review comment headlessly
  rex-crit clear [--cwd <dir>]               Clear stored review state for current repo
  rex-crit render [options] [path...]        Render a single TUI frame as ANSI output
  rex-crit setup [--config-dir <dir>]        Install lua/rex_crit.lua and print init.lua snippet

Diff Source Options:
  --staged                 Show staged changes (git diff --cached)
  --unstaged               Show unstaged + untracked changes
  --branch                 Show current branch diff vs merge-base with base branch
  --base <branch>          Override base branch for --branch (default: auto main/master)
  --range <base..head>     Show diff for an explicit commit range
  --pr <num|url>           Review a GitHub Pull Request via gh CLI

Display & Integration Options:
  --split                  Start in Split (side-by-side) diff view
  --unified                Start in Unified diff view
  --view <auto|split|unified>
                           Choose view mode (default: auto -> split when width >= 100)
  --theme <dark|light>     GitHub Dark (default) or GitHub Light theme
  --agent <block_id>       Target Rex block ID for sending comments via block.event paste
  --session <session_id>   Optional Rex session ID
  --cwd <dir>              Working directory / repository path
  --no-watch               Disable live filesystem auto-refresh

Subcommand Options:
  comments:  --json | --markdown | --crit | --all
  comment:   --side <old|new> | --reply-to <comment_id> | --author <name>
  render:    --width <N> | --height <M> | --no-sidebar
  setup:     --config-dir <dir> | --print

  -h, --help               Show this help
  -v, --version            Show version
`;

interface ParsedArgs {
  subcommand: "tui" | "comments" | "comment" | "clear" | "render" | "setup";
  positionals: string[];
  mode: DiffMode;
  baseBranch?: string;
  range?: string;
  pr?: string;
  view: "auto" | ViewMode;
  theme: ThemeName;
  agent?: string;
  session?: string;
  cwd: string;
  watch: boolean;
  json: boolean;
  markdown: boolean;
  crit: boolean;
  all: boolean;
  side?: CommentSide;
  replyTo?: string;
  author?: string;
  width?: number;
  height?: number;
  noSidebar: boolean;
  configDir?: string;
  printOnly: boolean;
  help: boolean;
  version: boolean;
}

const SUBCOMMANDS = new Set(["comments", "comment", "clear", "render", "setup"]);

export function parseCliArgs(argv: string[]): ParsedArgs {
  const args: ParsedArgs = {
    subcommand: "tui",
    positionals: [],
    mode: "working",
    view: "auto",
    theme: "dark",
    cwd: process.cwd(),
    watch: true,
    json: false,
    markdown: false,
    crit: false,
    all: false,
    noSidebar: false,
    printOnly: false,
    help: false,
    version: false,
  };

  let endOfFlags = false;
  for (let idx = 0; idx < argv.length; idx++) {
    const tok = argv[idx]!;
    if (endOfFlags) {
      args.positionals.push(tok);
      continue;
    }
    if (tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (tok === "-h" || tok === "--help") {
      args.help = true;
    } else if (tok === "-v" || tok === "--version") {
      args.version = true;
    } else if (tok === "--staged") {
      args.mode = "staged";
    } else if (tok === "--unstaged") {
      args.mode = "unstaged";
    } else if (tok === "--branch") {
      args.mode = "branch";
    } else if (tok === "--base") {
      args.baseBranch = argv[++idx];
      if (args.mode === "working") args.mode = "branch";
    } else if (tok.startsWith("--base=")) {
      args.baseBranch = tok.slice("--base=".length);
      if (args.mode === "working") args.mode = "branch";
    } else if (tok === "--range") {
      args.mode = "range";
      args.range = argv[++idx];
    } else if (tok.startsWith("--range=")) {
      args.mode = "range";
      args.range = tok.slice("--range=".length);
    } else if (tok === "--pr") {
      args.mode = "pr";
      args.pr = argv[++idx];
    } else if (tok.startsWith("--pr=")) {
      args.mode = "pr";
      args.pr = tok.slice("--pr=".length);
    } else if (tok === "--split") {
      args.view = "split";
    } else if (tok === "--unified") {
      args.view = "unified";
    } else if (tok === "--view") {
      const v = argv[++idx];
      if (v === "split" || v === "unified" || v === "auto") args.view = v;
    } else if (tok.startsWith("--view=")) {
      const v = tok.slice("--view=".length);
      if (v === "split" || v === "unified" || v === "auto") args.view = v;
    } else if (tok === "--theme") {
      const t = argv[++idx];
      if (t === "dark" || t === "light") args.theme = t;
    } else if (tok.startsWith("--theme=")) {
      const t = tok.slice("--theme=".length);
      if (t === "dark" || t === "light") args.theme = t;
    } else if (tok === "--agent") {
      args.agent = argv[++idx];
    } else if (tok.startsWith("--agent=")) {
      args.agent = tok.slice("--agent=".length);
    } else if (tok === "--session") {
      args.session = argv[++idx];
    } else if (tok.startsWith("--session=")) {
      args.session = tok.slice("--session=".length);
    } else if (tok === "--cwd") {
      args.cwd = argv[++idx] ?? args.cwd;
    } else if (tok.startsWith("--cwd=")) {
      args.cwd = tok.slice("--cwd=".length);
    } else if (tok === "--no-watch") {
      args.watch = false;
    } else if (tok === "--json") {
      args.json = true;
    } else if (tok === "--markdown" || tok === "--md") {
      args.markdown = true;
    } else if (tok === "--crit") {
      args.crit = true;
    } else if (tok === "--all") {
      args.all = true;
    } else if (tok === "--side") {
      const s = argv[++idx];
      if (s === "old" || s === "new" || s === "file") args.side = s;
    } else if (tok.startsWith("--side=")) {
      const s = tok.slice("--side=".length);
      if (s === "old" || s === "new" || s === "file") args.side = s;
    } else if (tok === "--reply-to") {
      args.replyTo = argv[++idx];
    } else if (tok.startsWith("--reply-to=")) {
      args.replyTo = tok.slice("--reply-to=".length);
    } else if (tok === "--author") {
      args.author = argv[++idx];
    } else if (tok.startsWith("--author=")) {
      args.author = tok.slice("--author=".length);
    } else if (tok === "--width") {
      args.width = Number(argv[++idx]);
    } else if (tok.startsWith("--width=")) {
      args.width = Number(tok.slice("--width=".length));
    } else if (tok === "--height") {
      args.height = Number(argv[++idx]);
    } else if (tok.startsWith("--height=")) {
      args.height = Number(tok.slice("--height=".length));
    } else if (tok === "--no-sidebar") {
      args.noSidebar = true;
    } else if (tok === "--config-dir") {
      args.configDir = argv[++idx];
    } else if (tok.startsWith("--config-dir=")) {
      args.configDir = tok.slice("--config-dir=".length);
    } else if (tok === "--print") {
      args.printOnly = true;
    } else if (tok.startsWith("-")) {
      throw new Error(`Unknown option: ${tok}`);
    } else if (args.subcommand === "tui" && args.positionals.length === 0 && SUBCOMMANDS.has(tok)) {
      args.subcommand = tok as ParsedArgs["subcommand"];
    } else {
      args.positionals.push(tok);
    }
  }

  return args;
}

async function resolveRepoRootOrCwd(cwd: string): Promise<string> {
  try {
    return await getRepoRoot(cwd);
  } catch {
    return path.resolve(cwd);
  }
}

async function runCommentsCommand(args: ParsedArgs): Promise<number> {
  const repoRoot = await resolveRepoRootOrCwd(args.cwd);
  const state = await loadReviewState(repoRoot);
  const filtered = args.all ? state.comments : state.comments.filter((c) => !c.resolved);

  if (args.crit) {
    process.stdout.write(JSON.stringify(formatCritExport(state), null, 2) + "\n");
    return 0;
  }
  if (args.json) {
    process.stdout.write(
      JSON.stringify(
        {
          repoRoot: state.repoRoot,
          repoId: state.repoId,
          viewedFiles: Object.keys(state.viewedFiles).filter((k) => state.viewedFiles[k]),
          comments: filtered,
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }

  if (args.markdown) {
    process.stdout.write(
      formatReviewMarkdown(filtered, {
        includeResolved: args.all,
      }),
    );
    return 0;
  }

  if (filtered.length === 0) {
    process.stdout.write("No review comments.\n");
    return 0;
  }

  for (const c of filtered) {
    const status = c.resolved ? "[resolved]" : "[open]";
    process.stdout.write(`${c.id} ${status} ${formatLocationLabel(c)} (${c.author})\n  ${c.body}\n`);
    for (const r of c.replies) {
      process.stdout.write(`    ↳ ${r.author}: ${r.body}\n`);
    }
  }
  return 0;
}

async function runCommentCommand(args: ParsedArgs): Promise<number> {
  const repoRoot = await resolveRepoRootOrCwd(args.cwd);
  const state = await loadReviewState(repoRoot);

  if (args.replyTo) {
    const body = args.positionals.join(" ").trim();
    if (!body) {
      throw new Error("Usage: rex-crit comment --reply-to <comment_id> <body>");
    }
    const reply = addReplyToState(state, args.replyTo, body, args.author);
    if (!reply) {
      throw new Error(`Comment not found: ${args.replyTo}`);
    }
    await saveReviewState(state);
    process.stdout.write(`Added reply ${reply.id} to ${args.replyTo}\n`);
    return 0;
  }

  const target = args.positionals[0];
  const body = args.positionals.slice(1).join(" ").trim();
  if (!target || !body) {
    throw new Error("Usage: rex-crit comment <file>:<line[-end]> <body>");
  }

  const parsed = parseCommentTarget(target, args.side);
  const created = addCommentToState(state, {
    file: parsed.file,
    side: parsed.side,
    startLine: parsed.startLine,
    endLine: parsed.endLine,
    body,
    author: args.author,
  });
  await saveReviewState(state);
  process.stdout.write(`Added comment ${created.id} at ${formatLocationLabel(created)}\n`);
  return 0;
}

async function runClearCommand(args: ParsedArgs): Promise<number> {
  const repoRoot = await resolveRepoRootOrCwd(args.cwd);
  const removed = await clearReviewState(repoRoot);
  process.stdout.write(
    removed
      ? `Cleared rex-crit review state for ${repoRoot}\n`
      : `No stored rex-crit review state for ${repoRoot}\n`,
  );
  return 0;
}

async function runRenderCommand(args: ParsedArgs): Promise<number> {
  const dataset = await loadDiffDataset({
    cwd: args.cwd,
    mode: args.mode,
    baseBranch: args.baseBranch,
    range: args.range,
    pr: args.pr,
    paths: args.positionals.length > 0 ? args.positionals : undefined,
  });
  const review = await loadReviewState(dataset.repoRoot);

  const width = args.width && args.width > 0 ? args.width : process.stdout.columns || 120;
  const height = args.height && args.height > 0 ? args.height : process.stdout.rows || 34;
  const viewMode: ViewMode =
    args.view === "auto" ? (width >= 100 ? "split" : "unified") : args.view;

  const state: RenderState = {
    width,
    height,
    dataset,
    review,
    viewMode,
    theme: args.theme,
    sidebarVisible: !args.noSidebar,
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
    agentBlockId: args.agent,
  };

  const { lines } = renderFrame(state);
  process.stdout.write(lines.join("\n") + "\n");
  return 0;
}

async function runSetupCommand(args: ParsedArgs): Promise<number> {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const pkgRoot = path.resolve(selfDir, "..");
  const binPath = path.join(pkgRoot, "bin", "rex-crit");
  const luaSrc = path.join(pkgRoot, "lua", "rex_crit.lua");
  const rawConfigDir = args.configDir
    ? args.configDir
    : process.env.XDG_CONFIG_HOME
      ? path.join(process.env.XDG_CONFIG_HOME, "rex")
      : path.join(os.homedir(), ".config", "rex");
  const configDir = path.resolve(rawConfigDir);
  const targetLuaDir = path.join(configDir, "lua");
  const targetLuaFile = path.join(targetLuaDir, "rex_crit.lua");

  if (!args.printOnly) {
    await fsp.mkdir(targetLuaDir, { recursive: true });
    await fsp.copyFile(luaSrc, targetLuaFile);
    process.stdout.write(`Installed Lua module to ${targetLuaFile}\n\n`);
  }

  const snippet = `-- Add to ${path.join(configDir, "init.lua")}
package.path = "${targetLuaDir}/?.lua;" .. package.path
require("rex_crit").setup({
  bin = "${binPath}",
  key = "ctrl+alt+cmd+c",
  float_key = "ctrl+alt+cmd+shift+c",
  mode = "split",
  ratio = 0.55,
  view = "auto",
  theme = "dark",
})
`;

  process.stdout.write(snippet);
  return 0;
}

async function runTuiCommand(args: ParsedArgs): Promise<number> {
  const dataset = await loadDiffDataset({
    cwd: args.cwd,
    mode: args.mode,
    baseBranch: args.baseBranch,
    range: args.range,
    pr: args.pr,
    paths: args.positionals.length > 0 ? args.positionals : undefined,
  });
  const review = await loadReviewState(dataset.repoRoot);
  const cols = process.stdout.columns || 120;
  const initialViewMode: ViewMode =
    args.view === "auto" ? (cols >= 100 ? "split" : "unified") : args.view;

  const app = new RexCritApp(dataset, review, {
    loadOptions: {
      cwd: args.cwd,
      mode: args.mode,
      baseBranch: args.baseBranch,
      range: args.range,
      pr: args.pr,
      paths: args.positionals.length > 0 ? args.positionals : undefined,
    },
    initialViewMode,
    initialTheme: args.theme,
    agentBlockId: args.agent,
    sessionId: args.session,
    watch: args.watch,
  });

  await app.run();
  return 0;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  try {
    const args = parseCliArgs(argv);
    if (args.help) {
      process.stdout.write(HELP_TEXT);
      return 0;
    }
    if (args.version) {
      process.stdout.write(`rex-crit ${VERSION}\n`);
      return 0;
    }

    switch (args.subcommand) {
      case "comments":
        return await runCommentsCommand(args);
      case "comment":
        return await runCommentCommand(args);
      case "clear":
        return await runClearCommand(args);
      case "render":
        return await runRenderCommand(args);
      case "setup":
        return await runSetupCommand(args);
      case "tui":
        return await runTuiCommand(args);
    }
  } catch (err) {
    process.stderr.write(`rex-crit: ${(err as Error).message}\n`);
    return 1;
  }
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().then((code) => {
    process.exitCode = code;
  });
}
