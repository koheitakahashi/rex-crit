import fs from "node:fs";
import path from "node:path";
import { loadDiffDataset } from "../git/loader.js";
import { formatReviewMarkdown } from "../review/formatter.js";
import { dispatchReviewToAgent } from "../review/rex-bridge.js";
import {
  addCommentToState,
  addReplyToState,
  deleteCommentFromState,
  editCommentInState,
  loadReviewState,
  saveReviewState,
  toggleCommentResolved,
  toggleFileViewed,
} from "../review/store.js";
import type {
  CommentSide,
  DiffDataset,
  DiffLoadOptions,
  DiffMode,
  ReviewComment,
  ReviewState,
  ThemeName,
  ViewMode,
} from "../types.js";
import {
  ALT_SCREEN_OFF,
  ALT_SCREEN_ON,
  BRACKETED_PASTE_OFF,
  BRACKETED_PASTE_ON,
  CURSOR_HIDE,
  CURSOR_SHOW,
  MOUSE_OFF,
  MOUSE_ON,
  SYNC_END,
  SYNC_START,
  moveTo,
} from "./ansi.js";
import { parseInputChunk, type InputEvent, type KeyEvent, type MouseEvent } from "./input.js";
import {
  getRowLineRef,
  getRowSearchText,
  type DisplayRow,
} from "./layout.js";
import {
  computeMetrics,
  renderFrame,
  type ComputedMetrics,
  type OverlayState,
  type RenderState,
} from "./renderer.js";

export interface TuiAppOptions {
  loadOptions: DiffLoadOptions;
  initialViewMode: ViewMode;
  initialTheme: ThemeName;
  agentBlockId?: string;
  sessionId?: string;
  watch?: boolean;
}

function resolveGitDirSync(repoRoot: string): string {
  const dotGit = path.join(repoRoot, ".git");
  try {
    const stat = fs.statSync(dotGit);
    if (stat.isDirectory()) return dotGit;
    if (stat.isFile()) {
      const content = fs.readFileSync(dotGit, "utf8");
      const match = content.match(/^gitdir:\s*(.+)$/m);
      if (match?.[1]) {
        return path.resolve(repoRoot, match[1].trim());
      }
    }
  } catch {
    // Fallback to default .git path
  }
  return dotGit;
}

const CYCLE_MODES: DiffMode[] = ["working", "staged", "unstaged", "branch"];

export class RexCritApp {
  private readonly loadOptions: DiffLoadOptions;
  private readonly watchEnabled: boolean;
  private readonly sessionId?: string;
  private state: RenderState;
  private metrics: ComputedMetrics;
  private watchers: fs.FSWatcher[] = [];
  private refreshTimer: NodeJS.Timeout | null = null;
  private toastTimer: NodeJS.Timeout | null = null;
  private isRefreshing = false;
  private running = false;
  private resolveExit: (() => void) | null = null;
  private prevLines: string[] = [];
  private prevWidth = 0;
  private prevHeight = 0;
  private inEventBatch = false;
  private drawPending = false;

  constructor(dataset: DiffDataset, review: ReviewState, options: TuiAppOptions) {
    this.loadOptions = { ...options.loadOptions };
    this.watchEnabled = options.watch !== false && options.loadOptions.mode !== "pr";
    this.sessionId = options.sessionId;

    const width = process.stdout.columns || 120;
    const height = process.stdout.rows || 36;

    this.state = {
      width,
      height,
      dataset,
      review,
      viewMode: options.initialViewMode,
      theme: options.initialTheme,
      sidebarVisible: true,
      focus: "diff",
      collapsedFiles: new Set<string>(),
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
      agentBlockId: options.agentBlockId,
    };

    this.metrics = computeMetrics(this.state);
    this.syncSidebarToCurrentFile();
  }

  public async run(): Promise<void> {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error("rex-crit TUI requires an interactive TTY. Use 'rex-crit render' or 'rex-crit comments' for non-TTY output.");
    }

    this.running = true;
    process.stdout.write(ALT_SCREEN_ON + CURSOR_HIDE + MOUSE_ON + BRACKETED_PASTE_ON);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");

    const onData = (chunk: string) => {
      const events = parseInputChunk(chunk);
      if (events.length === 0) return;
      void (async () => {
        this.inEventBatch = true;
        this.drawPending = false;
        try {
          for (const ev of events) {
            if (!this.running) break;
            await this.handleEvent(ev);
          }
        } finally {
          this.inEventBatch = false;
          if (this.drawPending && this.running) {
            this.drawPending = false;
            this.flushDraw();
          }
        }
      })();
    };

    const onResize = () => {
      this.state.width = process.stdout.columns || 120;
      this.state.height = process.stdout.rows || 36;
      this.prevLines = [];
      this.clampPositions();
      this.flushDraw();
    };

    const onSignal = () => {
      this.quit();
    };

    process.stdin.on("data", onData);
    process.stdout.on("resize", onResize);
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    if (this.watchEnabled) {
      this.startWatchers();
    }

    this.draw();

    try {
      await new Promise<void>((resolve) => {
        this.resolveExit = resolve;
      });
    } finally {
      this.stopWatchers();
      if (this.toastTimer) clearTimeout(this.toastTimer);
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
      process.stdin.off("data", onData);
      process.stdout.off("resize", onResize);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      if (process.stdin.isTTY) {
        try {
          process.stdin.setRawMode(false);
        } catch {
          // ignore
        }
      }
      process.stdin.pause();
      process.stdout.write(BRACKETED_PASTE_OFF + MOUSE_OFF + CURSOR_SHOW + ALT_SCREEN_OFF);
    }
  }

  private quit(): void {
    if (!this.running) return;
    this.running = false;
    this.resolveExit?.();
  }

  private showToast(text: string, kind: "info" | "success" | "warn" | "error" = "info", durationMs = 3200): void {
    this.state.toast = { text, kind };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.state.toast = null;
      if (this.running) this.draw();
    }, durationMs);
  }

  private draw(): void {
    if (this.inEventBatch) {
      this.drawPending = true;
      return;
    }
    this.flushDraw();
  }

  private flushDraw(): void {
    const { lines, metrics } = renderFrame(this.state);
    this.metrics = metrics;

    const fullRedraw =
      this.prevLines.length !== lines.length ||
      this.prevWidth !== this.state.width ||
      this.prevHeight !== this.state.height;

    let buf = SYNC_START;
    let changed = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (fullRedraw || this.prevLines[i] !== line) {
        buf += moveTo(i + 1, 1) + line;
        changed++;
      }
    }
    buf += SYNC_END;

    this.prevLines = lines;
    this.prevWidth = this.state.width;
    this.prevHeight = this.state.height;

    if (changed > 0) {
      process.stdout.write(buf);
    }
  }

  private clampPositions(): void {
    this.metrics = computeMetrics(this.state);
    const maxRow = Math.max(0, this.metrics.layout.rows.length - 1);
    this.state.cursorRow = Math.max(0, Math.min(this.state.cursorRow, maxRow));
    const maxScroll = Math.max(0, this.metrics.layout.rows.length - this.metrics.bodyHeight);
    if (this.state.cursorRow < this.state.scrollRow) {
      this.state.scrollRow = this.state.cursorRow;
    } else if (this.state.cursorRow >= this.state.scrollRow + this.metrics.bodyHeight) {
      this.state.scrollRow = this.state.cursorRow - this.metrics.bodyHeight + 1;
    }
    this.state.scrollRow = Math.max(0, Math.min(this.state.scrollRow, maxScroll));

    const maxSb = Math.max(0, this.metrics.sidebarItems.length - 1);
    this.state.sidebarSelected = Math.max(0, Math.min(this.state.sidebarSelected, maxSb));
    if (this.state.sidebarSelected < this.state.sidebarScroll) {
      this.state.sidebarScroll = this.state.sidebarSelected;
    } else if (this.state.sidebarSelected >= this.state.sidebarScroll + this.metrics.bodyHeight) {
      this.state.sidebarScroll = this.state.sidebarSelected - this.metrics.bodyHeight + 1;
    }
  }

  private syncSidebarToCurrentFile(): void {
    const row = this.metrics.layout.rows[this.state.cursorRow];
    if (!row || !("fileIndex" in row)) return;
    const sbIdx = this.metrics.sidebarItems.findIndex(
      (item) => item.kind === "file" && item.fileIndex === row.fileIndex,
    );
    if (sbIdx !== -1) {
      this.state.sidebarSelected = sbIdx;
      if (sbIdx < this.state.sidebarScroll) {
        this.state.sidebarScroll = sbIdx;
      } else if (sbIdx >= this.state.sidebarScroll + this.metrics.bodyHeight) {
        this.state.sidebarScroll = sbIdx - this.metrics.bodyHeight + 1;
      }
    }
  }

  private startWatchers(): void {
    const root = this.state.dataset.repoRoot;
    const scheduleRefresh = () => {
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
      this.refreshTimer = setTimeout(() => {
        void this.refreshDiff(true);
      }, 450);
    };

    const watchPath = (target: string, ignoreGitSubpath: boolean) => {
      try {
        const w = fs.watch(target, (_event, filename) => {
          if (ignoreGitSubpath && filename && (filename === ".git" || filename.startsWith(".git/"))) {
            return;
          }
          scheduleRefresh();
        });
        w.on("error", () => {
          // Ignore watcher errors on transient files
        });
        this.watchers.push(w);
      } catch {
        // Ignore unsupported watch targets
      }
    };

    const gitDir = resolveGitDirSync(root);
    watchPath(root, true);
    watchPath(path.join(gitDir, "index"), false);
    watchPath(path.join(gitDir, "HEAD"), false);
  }

  private stopWatchers(): void {
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    this.watchers = [];
  }

  private async refreshDiff(silent = false): Promise<void> {
    if (this.isRefreshing) return;
    this.isRefreshing = true;
    try {
      const [dataset, review] = await Promise.all([
        loadDiffDataset(this.loadOptions),
        loadReviewState(this.state.dataset.repoRoot),
      ]);
      this.state.dataset = dataset;
      this.state.review = review;
      this.clampPositions();
      if (!silent) {
        this.showToast(`Refreshed (${dataset.files.length} files, +${dataset.totalAdditions} -${dataset.totalDeletions})`, "info");
      }
      if (this.running) this.draw();
    } catch (err) {
      if (!silent) {
        this.showToast(`Refresh failed: ${(err as Error).message}`, "error");
        if (this.running) this.draw();
      }
    } finally {
      this.isRefreshing = false;
    }
  }

  private async handleEvent(ev: InputEvent): Promise<void> {
    if (!this.running) return;
    if (ev.type === "paste") {
      if (this.state.overlay?.kind === "comment-editor") {
        const ed = this.state.overlay;
        const clean = ev.text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        ed.text = ed.text.slice(0, ed.cursorPos) + clean + ed.text.slice(ed.cursorPos);
        ed.cursorPos += clean.length;
        this.draw();
      } else if (this.state.searchActive) {
        this.state.searchQuery += ev.text.replace(/[\r\n]/g, "");
        this.jumpSearch(1, true);
        this.draw();
      }
      return;
    }

    if (ev.type === "mouse") {
      this.handleMouse(ev);
      return;
    }

    await this.handleKey(ev);
  }

  private handleMouse(ev: MouseEvent): void {
    if (this.state.overlay) return;

    const inSidebar = this.metrics.showSidebar && ev.col <= this.metrics.sidebarWidth;

    if (ev.action === "wheel-up" || ev.action === "wheel-down") {
      const delta = ev.action === "wheel-up" ? -3 : 3;
      if (inSidebar) {
        const maxSb = Math.max(0, this.metrics.sidebarItems.length - 1);
        this.state.sidebarSelected = Math.max(0, Math.min(maxSb, this.state.sidebarSelected + delta));
        this.clampPositions();
      } else {
        this.moveCursor(delta);
      }
      this.draw();
      return;
    }

    if (ev.action === "press" && ev.button === 0) {
      const bodyRow = ev.row - 3; // 1-based row; rows 1-2 are top bar
      if (bodyRow < 0 || bodyRow >= this.metrics.bodyHeight) return;

      if (inSidebar) {
        const idx = this.state.sidebarScroll + bodyRow;
        const item = this.metrics.sidebarItems[idx];
        if (item) {
          this.state.sidebarSelected = idx;
          if (item.kind === "file" && item.fileIndex !== undefined) {
            this.jumpToFile(item.fileIndex);
          }
          this.draw();
        }
      } else {
        const targetRow = this.state.scrollRow + bodyRow;
        if (targetRow >= 0 && targetRow < this.metrics.layout.rows.length) {
          this.state.focus = "diff";
          this.state.cursorRow = targetRow;
          this.syncSidebarToCurrentFile();
          this.draw();
        }
      }
    }
  }

  private async handleKey(key: KeyEvent): Promise<void> {
    if (key.ctrl && key.name === "c") {
      this.quit();
      return;
    }

    if (this.state.overlay) {
      await this.handleOverlayKey(key, this.state.overlay);
      return;
    }

    if (this.state.searchActive) {
      this.handleSearchKey(key);
      return;
    }

    // Cancel visual range mode on Escape
    if (key.name === "escape") {
      if (this.state.rangeAnchorRow !== null) {
        this.state.rangeAnchorRow = null;
        this.showToast("Cancelled range selection", "info");
        this.draw();
      } else if (this.state.searchQuery) {
        this.state.searchQuery = "";
        this.draw();
      }
      return;
    }

    // Global commands
    if (key.name === "q" && !key.ctrl && !key.alt) {
      this.quit();
      return;
    }
    if (key.name === "?") {
      this.state.overlay = { kind: "help" };
      this.draw();
      return;
    }
    if (key.name === "tab") {
      if (this.metrics.showSidebar) {
        this.state.focus = this.state.focus === "diff" ? "sidebar" : "diff";
      } else {
        this.state.sidebarVisible = true;
        this.state.focus = "sidebar";
      }
      this.draw();
      return;
    }
    if (key.name === "b" && !key.ctrl) {
      this.state.sidebarVisible = !this.state.sidebarVisible;
      if (!this.state.sidebarVisible) this.state.focus = "diff";
      this.clampPositions();
      this.draw();
      return;
    }
    if (key.name === "s" && !key.ctrl) {
      this.state.viewMode = this.state.viewMode === "split" ? "unified" : "split";
      this.clampPositions();
      const note =
        this.state.viewMode === "split" && this.metrics.effectiveViewMode === "unified"
          ? "Split requested (terminal < 100 cols, staying in Unified)"
          : `Switched to ${this.metrics.effectiveViewMode} view`;
      this.showToast(note, "info");
      this.draw();
      return;
    }
    if (key.name === "t" && !key.ctrl) {
      this.state.theme = this.state.theme === "dark" ? "light" : "dark";
      this.showToast(`Theme: GitHub ${this.state.theme === "dark" ? "Dark" : "Light"}`, "info");
      this.draw();
      return;
    }
    if (key.name === "m" && !key.ctrl) {
      if (this.loadOptions.mode === "pr" || this.loadOptions.mode === "range") {
        this.loadOptions.mode = "working";
      } else {
        const idx = CYCLE_MODES.indexOf(this.loadOptions.mode);
        this.loadOptions.mode = CYCLE_MODES[(idx + 1) % CYCLE_MODES.length]!;
      }
      this.state.cursorRow = 0;
      this.state.scrollRow = 0;
      await this.refreshDiff(false);
      return;
    }
    if ((key.name === "f" && !key.ctrl) || (key.ctrl && key.name === "l")) {
      await this.refreshDiff(false);
      return;
    }
    if (key.name === "S" || (key.ctrl && key.name === "s")) {
      await this.sendReviewToAgent();
      return;
    }
    if (key.name === "L") {
      this.state.overlay = {
        kind: "comment-list",
        selectedIndex: 0,
        showResolved: false,
      };
      this.draw();
      return;
    }
    if (key.name === "/") {
      this.state.searchActive = true;
      this.state.searchQuery = "";
      this.draw();
      return;
    }
    if (key.name === "n" && !key.ctrl) {
      this.jumpSearch(1, false);
      this.draw();
      return;
    }
    if (key.name === "N") {
      this.jumpSearch(-1, false);
      this.draw();
      return;
    }

    // Sidebar focused navigation
    if (this.state.focus === "sidebar") {
      await this.handleSidebarKey(key);
      return;
    }

    // Diff pane navigation & actions
    await this.handleDiffKey(key);
  }

  private async handleSidebarKey(key: KeyEvent): Promise<void> {
    const items = this.metrics.sidebarItems;
    if (items.length === 0) return;

    if (key.name === "j" || key.name === "down") {
      this.state.sidebarSelected = Math.min(items.length - 1, this.state.sidebarSelected + 1);
      this.clampPositions();
      this.draw();
    } else if (key.name === "k" || key.name === "up") {
      this.state.sidebarSelected = Math.max(0, this.state.sidebarSelected - 1);
      this.clampPositions();
      this.draw();
    } else if (key.name === "g") {
      this.state.sidebarSelected = 0;
      this.clampPositions();
      this.draw();
    } else if (key.name === "G") {
      this.state.sidebarSelected = items.length - 1;
      this.clampPositions();
      this.draw();
    } else if (key.name === "enter" || key.name === "l" || key.name === "right") {
      const item = items[this.state.sidebarSelected];
      if (item?.kind === "file" && item.fileIndex !== undefined) {
        this.jumpToFile(item.fileIndex);
        this.state.focus = "diff";
        this.draw();
      }
    } else if (key.name === "v") {
      const item = items[this.state.sidebarSelected];
      if (item?.kind === "file" && item.file) {
        const viewed = toggleFileViewed(this.state.review, item.file.path);
        await saveReviewState(this.state.review);
        this.showToast(`${item.file.path}: ${viewed ? "Marked viewed" : "Unmarked viewed"}`, "success");
        this.draw();
      }
    }
  }

  private async handleDiffKey(key: KeyEvent): Promise<void> {
    const half = Math.max(1, Math.floor(this.metrics.bodyHeight / 2));

    if (key.name === "j" || key.name === "down") {
      this.moveCursor(1);
    } else if (key.name === "k" || key.name === "up") {
      this.moveCursor(-1);
    } else if ((key.ctrl && key.name === "d") || key.name === "pagedown") {
      this.moveCursor(half);
    } else if ((key.ctrl && key.name === "u") || key.name === "pageup") {
      this.moveCursor(-half);
    } else if (key.name === "g" || key.name === "home") {
      this.state.cursorRow = 0;
      this.state.scrollRow = 0;
      this.syncSidebarToCurrentFile();
    } else if (key.name === "G" || key.name === "end") {
      this.state.cursorRow = Math.max(0, this.metrics.layout.rows.length - 1);
      this.clampPositions();
      this.syncSidebarToCurrentFile();
    } else if (key.name === "h" || key.name === "left") {
      this.state.horizOffset = Math.max(0, this.state.horizOffset - 4);
    } else if (key.name === "l" || key.name === "right") {
      this.state.horizOffset += 4;
    } else if (key.name === "}") {
      this.jumpRelativeFile(1);
    } else if (key.name === "{") {
      this.jumpRelativeFile(-1);
    } else if (key.name === "]") {
      this.jumpRelativeHunk(1);
    } else if (key.name === "[") {
      this.jumpRelativeHunk(-1);
    } else if (key.name === "z") {
      const file = this.getCurrentFile();
      if (file) {
        if (this.state.collapsedFiles.has(file.path)) {
          this.state.collapsedFiles.delete(file.path);
        } else {
          this.state.collapsedFiles.add(file.path);
        }
        this.clampPositions();
      }
    } else if (key.name === "v") {
      const file = this.getCurrentFile();
      if (file) {
        const viewed = toggleFileViewed(this.state.review, file.path);
        if (viewed) {
          this.state.collapsedFiles.add(file.path);
        } else {
          this.state.collapsedFiles.delete(file.path);
        }
        await saveReviewState(this.state.review);
        this.clampPositions();
        this.showToast(`${file.path}: ${viewed ? "✓ Viewed" : "Unviewed"}`, "success");
      }
    } else if (key.name === "V") {
      if (this.state.rangeAnchorRow === null) {
        this.state.rangeAnchorRow = this.state.cursorRow;
      } else {
        this.state.rangeAnchorRow = null;
      }
    } else if (key.name === "c") {
      this.openLineCommentEditor();
    } else if (key.name === "C") {
      const file = this.getCurrentFile();
      if (file) {
        this.state.overlay = {
          kind: "comment-editor",
          mode: "new",
          title: "New File Comment",
          file: file.path,
          side: "file",
          startLine: null,
          endLine: null,
          text: "",
          cursorPos: 0,
        };
      }
    } else if (key.name === "e") {
      const c = this.findActiveComment();
      if (c) {
        this.state.overlay = {
          kind: "comment-editor",
          mode: "edit",
          title: "Edit Comment",
          file: c.file,
          side: c.side,
          startLine: c.startLine,
          endLine: c.endLine,
          commentId: c.id,
          text: c.body,
          cursorPos: c.body.length,
        };
      } else {
        this.showToast("Move cursor onto a comment card or commented line to edit", "warn");
      }
    } else if (key.name === "R") {
      const c = this.findActiveComment();
      if (c) {
        this.state.overlay = {
          kind: "comment-editor",
          mode: "reply",
          title: `Reply to ${c.author}`,
          file: c.file,
          side: c.side,
          startLine: c.startLine,
          endLine: c.endLine,
          commentId: c.id,
          text: "",
          cursorPos: 0,
        };
      } else {
        this.showToast("Move cursor onto a comment card or commented line to reply", "warn");
      }
    } else if (key.name === "r") {
      const c = this.findActiveComment();
      if (c) {
        toggleCommentResolved(this.state.review, c.id);
        await saveReviewState(this.state.review);
        this.showToast(c.resolved ? "Marked comment resolved ✓" : "Reopened comment", "success");
      } else {
        this.showToast("Move cursor onto a comment card to toggle resolved", "warn");
      }
    } else if (key.name === "d") {
      const c = this.findActiveComment();
      if (c) {
        deleteCommentFromState(this.state.review, c.id);
        await saveReviewState(this.state.review);
        this.clampPositions();
        this.showToast("Deleted comment", "info");
      } else {
        this.showToast("Move cursor onto a comment card to delete", "warn");
      }
    }

    this.draw();
  }

  private handleSearchKey(key: KeyEvent): void {
    if (key.name === "escape") {
      this.state.searchActive = false;
      this.state.searchQuery = "";
    } else if (key.name === "enter") {
      this.state.searchActive = false;
      this.jumpSearch(1, true);
    } else if (key.name === "backspace") {
      this.state.searchQuery = Array.from(this.state.searchQuery).slice(0, -1).join("");
      this.jumpSearch(1, true);
    } else if (!key.ctrl && !key.alt && key.char) {
      this.state.searchQuery += key.char;
      this.jumpSearch(1, true);
    }
    this.draw();
  }

  private async handleOverlayKey(key: KeyEvent, overlay: OverlayState): Promise<void> {
    if (overlay.kind === "help") {
      if (key.name === "escape" || key.name === "q" || key.name === "?" || key.name === "enter") {
        this.state.overlay = null;
        this.draw();
      }
      return;
    }

    if (overlay.kind === "comment-editor") {
      if (key.name === "escape") {
        this.state.overlay = null;
        this.state.rangeAnchorRow = null;
        this.draw();
        return;
      }
      if (key.name === "enter" && (key.ctrl || key.alt)) {
        // Insert newline
        overlay.text = overlay.text.slice(0, overlay.cursorPos) + "\n" + overlay.text.slice(overlay.cursorPos);
        overlay.cursorPos += 1;
        this.draw();
        return;
      }
      if (key.name === "enter") {
        const trimmed = overlay.text.trim();
        if (trimmed.length === 0) {
          this.showToast("Comment cannot be empty", "warn");
          this.draw();
          return;
        }
        if (overlay.mode === "new") {
          addCommentToState(this.state.review, {
            file: overlay.file,
            side: overlay.side,
            startLine: overlay.startLine,
            endLine: overlay.endLine,
            body: trimmed,
            codeSnippet: overlay.codeSnippet,
          });
          this.showToast("Added review comment", "success");
        } else if (overlay.mode === "edit" && overlay.commentId) {
          editCommentInState(this.state.review, overlay.commentId, trimmed);
          this.showToast("Updated review comment", "success");
        } else if (overlay.mode === "reply" && overlay.commentId) {
          addReplyToState(this.state.review, overlay.commentId, trimmed);
          this.showToast("Added reply", "success");
        }
        await saveReviewState(this.state.review);
        this.state.overlay = null;
        this.state.rangeAnchorRow = null;
        this.clampPositions();
        this.draw();
        return;
      }
      if (key.name === "backspace") {
        if (overlay.cursorPos > 0) {
          const before = Array.from(overlay.text.slice(0, overlay.cursorPos));
          before.pop();
          const newBefore = before.join("");
          overlay.text = newBefore + overlay.text.slice(overlay.cursorPos);
          overlay.cursorPos = newBefore.length;
        }
        this.draw();
        return;
      }
      if (key.name === "left") {
        if (overlay.cursorPos > 0) {
          const chars = Array.from(overlay.text.slice(0, overlay.cursorPos));
          chars.pop();
          overlay.cursorPos = chars.join("").length;
        }
        this.draw();
        return;
      }
      if (key.name === "right") {
        if (overlay.cursorPos < overlay.text.length) {
          const cp = overlay.text.codePointAt(overlay.cursorPos)!;
          overlay.cursorPos += String.fromCodePoint(cp).length;
        }
        this.draw();
        return;
      }
      if (!key.ctrl && !key.alt && key.char) {
        overlay.text = overlay.text.slice(0, overlay.cursorPos) + key.char + overlay.text.slice(overlay.cursorPos);
        overlay.cursorPos += key.char.length;
        this.draw();
      }
      return;
    }

    if (overlay.kind === "comment-list") {
      const filtered = overlay.showResolved
        ? this.state.review.comments
        : this.state.review.comments.filter((c) => !c.resolved);

      if (key.name === "escape" || key.name === "q" || key.name === "L") {
        this.state.overlay = null;
        this.draw();
        return;
      }
      if (key.name === "a") {
        overlay.showResolved = !overlay.showResolved;
        overlay.selectedIndex = 0;
        this.draw();
        return;
      }
      if (key.name === "S" || (key.ctrl && key.name === "s")) {
        this.state.overlay = null;
        await this.sendReviewToAgent();
        this.draw();
        return;
      }
      if (filtered.length === 0) return;

      if (key.name === "j" || key.name === "down") {
        overlay.selectedIndex = Math.min(filtered.length - 1, overlay.selectedIndex + 1);
      } else if (key.name === "k" || key.name === "up") {
        overlay.selectedIndex = Math.max(0, overlay.selectedIndex - 1);
      } else if (key.name === "r") {
        const target = filtered[overlay.selectedIndex];
        if (target) {
          toggleCommentResolved(this.state.review, target.id);
          await saveReviewState(this.state.review);
          const nextLen = (
            overlay.showResolved
              ? this.state.review.comments
              : this.state.review.comments.filter((c) => !c.resolved)
          ).length;
          overlay.selectedIndex = Math.max(0, Math.min(overlay.selectedIndex, nextLen - 1));
        }
      } else if (key.name === "d") {
        const target = filtered[overlay.selectedIndex];
        if (target) {
          deleteCommentFromState(this.state.review, target.id);
          await saveReviewState(this.state.review);
          overlay.selectedIndex = Math.max(0, Math.min(overlay.selectedIndex, filtered.length - 2));
        }
      } else if (key.name === "enter") {
        const target = filtered[overlay.selectedIndex];
        if (target) {
          this.state.overlay = null;
          this.jumpToComment(target);
        }
      }
      this.draw();
    }
  }

  private moveCursor(delta: number): void {
    const maxRow = Math.max(0, this.metrics.layout.rows.length - 1);
    this.state.cursorRow = Math.max(0, Math.min(maxRow, this.state.cursorRow + delta));
    this.clampPositions();
    this.syncSidebarToCurrentFile();
  }

  private getCurrentFile() {
    const row = this.metrics.layout.rows[this.state.cursorRow];
    if (row && "file" in row) return row.file;
    return this.state.dataset.files[0];
  }

  private jumpToFile(fileIndex: number): void {
    const rowIdx = this.metrics.layout.fileRowIndex[fileIndex];
    if (rowIdx === undefined) return;
    this.state.cursorRow = rowIdx;
    this.state.scrollRow = rowIdx;
    this.clampPositions();
    this.syncSidebarToCurrentFile();
  }

  private jumpRelativeFile(dir: 1 | -1): void {
    const indices = this.metrics.layout.fileRowIndex;
    if (indices.length === 0) return;
    if (dir === 1) {
      const next = indices.find((idx) => idx > this.state.cursorRow);
      if (next !== undefined) {
        this.state.cursorRow = next;
        this.state.scrollRow = next;
      }
    } else {
      const prev = [...indices].reverse().find((idx) => idx < this.state.cursorRow);
      if (prev !== undefined) {
        this.state.cursorRow = prev;
        this.state.scrollRow = prev;
      }
    }
    this.clampPositions();
    this.syncSidebarToCurrentFile();
  }

  private jumpRelativeHunk(dir: 1 | -1): void {
    const indices = this.metrics.layout.hunkRowIndices;
    if (indices.length === 0) return;
    if (dir === 1) {
      const next = indices.find((idx) => idx > this.state.cursorRow);
      if (next !== undefined) {
        this.state.cursorRow = next;
        this.state.scrollRow = Math.max(0, next - 2);
      }
    } else {
      const prev = [...indices].reverse().find((idx) => idx < this.state.cursorRow);
      if (prev !== undefined) {
        this.state.cursorRow = prev;
        this.state.scrollRow = Math.max(0, prev - 2);
      }
    }
    this.clampPositions();
    this.syncSidebarToCurrentFile();
  }

  private jumpSearch(dir: 1 | -1, includeCurrent: boolean): void {
    const q = this.state.searchQuery.trim().toLowerCase();
    if (!q) return;
    const rows = this.metrics.layout.rows;
    if (rows.length === 0) return;
    const start = includeCurrent ? this.state.cursorRow : this.state.cursorRow + dir;
    for (let step = 0; step < rows.length; step++) {
      const idx = (start + step * dir + rows.length) % rows.length;
      const text = getRowSearchText(rows[idx]!).toLowerCase();
      if (text.includes(q)) {
        this.state.cursorRow = idx;
        this.state.scrollRow = Math.max(0, idx - Math.floor(this.metrics.bodyHeight / 3));
        this.clampPositions();
        this.syncSidebarToCurrentFile();
        return;
      }
    }
    this.showToast(`No matches for "${this.state.searchQuery}"`, "warn", 2000);
  }

  private jumpToComment(comment: ReviewComment): void {
    this.state.collapsedFiles.delete(comment.file);
    this.clampPositions();
    const idx = this.metrics.layout.rows.findIndex(
      (r) => r.kind === "comment-card" && r.comment.id === comment.id,
    );
    if (idx !== -1) {
      this.state.cursorRow = idx;
      this.state.scrollRow = Math.max(0, idx - 4);
      this.clampPositions();
      this.syncSidebarToCurrentFile();
    }
  }

  private findActiveComment(): ReviewComment | null {
    const row = this.metrics.layout.rows[this.state.cursorRow];
    if (!row) return null;
    if (row.kind === "comment-card") return row.comment;
    const ref = getRowLineRef(row);
    if (!ref) return null;
    return (
      this.state.review.comments.find(
        (c) =>
          c.file === ref.file &&
          (ref.side === "file"
            ? c.side === "file"
            : c.side === ref.side && (c.endLine === ref.line || c.startLine === ref.line)),
      ) ?? null
    );
  }

  private openLineCommentEditor(): void {
    const rows = this.metrics.layout.rows;
    if (this.state.rangeAnchorRow !== null) {
      const lo = Math.min(this.state.rangeAnchorRow, this.state.cursorRow);
      const hi = Math.max(this.state.rangeAnchorRow, this.state.cursorRow);
      const refs = rows
        .slice(lo, hi + 1)
        .map((r) => getRowLineRef(r))
        .filter((r): r is NonNullable<typeof r> => r !== null && r.line !== null);

      if (refs.length === 0) {
        this.state.rangeAnchorRow = null;
        this.showToast("Selected rows contain no commentable code lines", "warn");
        return;
      }
      const primaryFile = refs[0]!.file;
      const sameFile = refs.filter((r) => r.file === primaryFile);
      const side: CommentSide = sameFile.some((r) => r.side === "new") ? "new" : "old";
      const lineNums = sameFile.map((r) => r.line!).sort((a, b) => a - b);
      const snippet = sameFile.map((r) => r.code).join("\n");

      this.state.overlay = {
        kind: "comment-editor",
        mode: "new",
        title: "New Range Comment",
        file: primaryFile,
        side,
        startLine: lineNums[0]!,
        endLine: lineNums[lineNums.length - 1]!,
        codeSnippet: snippet,
        text: "",
        cursorPos: 0,
      };
      return;
    }

    const row: DisplayRow | undefined = rows[this.state.cursorRow];
    const ref = getRowLineRef(row);
    if (!ref) {
      this.showToast("Move cursor to a code line or file header to comment", "warn");
      return;
    }

    this.state.overlay = {
      kind: "comment-editor",
      mode: "new",
      title: ref.side === "file" ? "New File Comment" : "New Inline Comment",
      file: ref.file,
      side: ref.side,
      startLine: ref.line,
      endLine: ref.line,
      codeSnippet: ref.code || undefined,
      text: "",
      cursorPos: 0,
    };
  }

  private async sendReviewToAgent(): Promise<void> {
    const unresolved = this.state.review.comments.filter((c) => !c.resolved);
    let targets = unresolved;
    if (targets.length === 0) {
      const active = this.findActiveComment();
      if (active) {
        targets = [active];
      } else {
        this.showToast("No unresolved comments to send. Press 'c' to add one.", "warn");
        return;
      }
    }

    const markdown = formatReviewMarkdown(targets, {
      includeResolved: unresolved.length === 0,
      dataset: this.state.dataset,
    });

    const res = await dispatchReviewToAgent(markdown, {
      agentBlockId: this.state.agentBlockId,
      sessionId: this.sessionId,
    });
    this.showToast(res.message, res.ok ? "success" : "error", 4500);
  }
}
