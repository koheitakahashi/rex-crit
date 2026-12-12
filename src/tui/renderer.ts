import { detectLanguage, highlightLine, type Language } from "../diff/highlight.js";
import { formatLocationLabel } from "../review/formatter.js";
import type {
  CommentSide,
  DiffDataset,
  DiffLine,
  ReviewComment,
  ReviewState,
  SyntaxTokenKind,
  ThemeName,
  ViewMode,
  WordDiffSpan,
} from "../types.js";
import { BOLD, DIM, ITALIC, RESET, bg, fg } from "./ansi.js";
import {
  buildDisplayRows,
  buildSidebarItems,
  type DisplayRow,
  type LayoutResult,
  type SidebarItem,
} from "./layout.js";
import { getTheme, type ThemePalette } from "./theme.js";
import {
  charDisplayWidth,
  displayWidth,
  expandTabs,
  fitToWidth,
  padLeft,
  padRight,
  truncateToWidth,
  wrapTextToWidth,
} from "./width.js";

export type OverlayState =
  | { kind: "help" }
  | {
      kind: "comment-editor";
      mode: "new" | "edit" | "reply";
      title: string;
      file: string;
      side: CommentSide;
      startLine: number | null;
      endLine: number | null;
      commentId?: string;
      codeSnippet?: string;
      text: string;
      cursorPos: number;
    }
  | {
      kind: "comment-list";
      selectedIndex: number;
      showResolved: boolean;
    };

export interface ToastMessage {
  text: string;
  kind: "info" | "success" | "warn" | "error";
}

export interface RenderState {
  width: number;
  height: number;
  dataset: DiffDataset;
  review: ReviewState;
  viewMode: ViewMode;
  theme: ThemeName;
  sidebarVisible: boolean;
  focus: "diff" | "sidebar";
  collapsedFiles: Set<string>;
  cursorRow: number;
  scrollRow: number;
  horizOffset: number;
  sidebarSelected: number;
  sidebarScroll: number;
  rangeAnchorRow: number | null;
  searchQuery: string;
  searchActive: boolean;
  toast: ToastMessage | null;
  overlay: OverlayState | null;
  agentBlockId?: string;
}

export interface ComputedMetrics {
  effectiveViewMode: ViewMode;
  showSidebar: boolean;
  sidebarWidth: number;
  diffWidth: number;
  bodyHeight: number;
  layout: LayoutResult;
  sidebarItems: SidebarItem[];
}

export function computeMetrics(state: RenderState): ComputedMetrics {
  const width = Math.max(40, state.width);
  const height = Math.max(10, state.height);
  const showSidebar = state.sidebarVisible && width >= 90;
  const sidebarWidth = showSidebar ? Math.min(34, Math.max(24, Math.floor(width * 0.24))) : 0;
  const diffWidth = showSidebar ? width - sidebarWidth - 1 : width;
  const effectiveViewMode: ViewMode =
    state.viewMode === "split" && width >= 100 && diffWidth >= 80 ? "split" : "unified";
  const bodyHeight = Math.max(1, height - 3); // 2 top bar rows + 1 bottom status bar

  const layout = buildDisplayRows({
    files: state.dataset.files,
    comments: state.review.comments,
    viewedFiles: state.review.viewedFiles,
    collapsedFiles: state.collapsedFiles,
    effectiveViewMode,
    diffAreaWidth: diffWidth,
  });

  const sidebarItems = buildSidebarItems(
    state.dataset.files,
    state.review.viewedFiles,
    state.review.comments,
  );

  return {
    effectiveViewMode,
    showSidebar,
    sidebarWidth,
    diffWidth,
    bodyHeight,
    layout,
    sidebarItems,
  };
}

interface StyledChar {
  ch: string;
  w: number;
  fgHex: string;
  bgHex: string;
  bold?: boolean;
}

function buildCodeCells(
  rawText: string,
  lang: Language,
  theme: ThemePalette,
  baseBg: string,
  wordHighlightBg: string | null,
  wordSpans: WordDiffSpan[] | undefined,
  searchQuery: string,
): StyledChar[] {
  const text = expandTabs(rawText, 4);
  if (text.length === 0) return [];

  // Map UTF-16 code unit index -> syntax token kind
  const tokens = highlightLine(text, lang);
  const kindAt: SyntaxTokenKind[] = new Array(text.length).fill("plain");
  let offset = 0;
  for (const tok of tokens) {
    for (let k = 0; k < tok.text.length && offset + k < text.length; k++) {
      kindAt[offset + k] = tok.kind;
    }
    offset += tok.text.length;
  }

  // Map UTF-16 index -> word-diff changed flag (account for expanded tabs if any)
  const wordChanged: boolean[] = new Array(text.length).fill(false);
  if (wordHighlightBg && wordSpans && wordSpans.length > 0) {
    let pos = 0;
    for (const span of wordSpans) {
      const expanded = expandTabs(span.text, 4);
      if (span.changed) {
        for (let k = 0; k < expanded.length && pos + k < text.length; k++) {
          wordChanged[pos + k] = true;
        }
      }
      pos += expanded.length;
    }
  }

  // Search highlight matches (case-insensitive)
  const searchHit: boolean[] = new Array(text.length).fill(false);
  if (searchQuery.length > 0) {
    const lower = text.toLowerCase();
    const q = searchQuery.toLowerCase();
    let idx = lower.indexOf(q);
    while (idx !== -1) {
      for (let k = 0; k < q.length && idx + k < text.length; k++) {
        searchHit[idx + k] = true;
      }
      idx = lower.indexOf(q, idx + Math.max(1, q.length));
    }
  }

  const cells: StyledChar[] = [];
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const w = charDisplayWidth(cp);
    const kind = kindAt[i] ?? "plain";
    let fgHex = theme.syntax[kind] ?? theme.fg;
    let bgHex = baseBg;
    let bold = false;

    if (wordChanged[i] && wordHighlightBg) {
      bgHex = wordHighlightBg;
    }
    if (searchHit[i]) {
      bgHex = theme.searchMatchBg;
      fgHex = theme.searchMatchFg;
      bold = true;
    }

    cells.push({ ch, w, fgHex, bgHex, bold });
    i += ch.length;
  }

  return cells;
}

function renderStyledCodeSlice(
  cells: StyledChar[],
  startCol: number,
  maxCols: number,
  baseBg: string,
  defaultFg: string,
): string {
  if (maxCols <= 0) return "";
  let col = 0;
  let outCols = 0;
  let out = "";
  let curFg = "";
  let curBg = "";
  let curBold = false;

  const emit = (ch: string, f: string, b: string, isBold: boolean) => {
    if (f !== curFg || b !== curBg || isBold !== curBold) {
      out += `${RESET}${isBold ? BOLD : ""}${fg(f)}${bg(b)}`;
      curFg = f;
      curBg = b;
      curBold = isBold;
    }
    out += ch;
  };

  for (const cell of cells) {
    const nextCol = col + cell.w;
    if (nextCol <= startCol) {
      col = nextCol;
      continue;
    }
    if (col < startCol && nextCol > startCol) {
      const pad = Math.min(nextCol - startCol, maxCols - outCols);
      emit(" ".repeat(pad), defaultFg, baseBg, false);
      outCols += pad;
      col = nextCol;
      if (outCols >= maxCols) break;
      continue;
    }
    if (outCols + cell.w > maxCols) {
      const rem = maxCols - outCols;
      if (rem > 0) {
        emit(" ".repeat(rem), defaultFg, baseBg, false);
        outCols += rem;
      }
      break;
    }
    emit(cell.ch, cell.fgHex, cell.bgHex, Boolean(cell.bold));
    outCols += cell.w;
    col = nextCol;
    if (outCols >= maxCols) break;
  }

  if (outCols < maxCols) {
    emit(" ".repeat(maxCols - outCols), defaultFg, baseBg, false);
  }
  return out + RESET;
}

function formatProgressBar(done: number, total: number, width = 8): string {
  if (total <= 0) return `[${"░".repeat(width)}] 0/0`;
  const filled = Math.round((done / total) * width);
  return `[${"█".repeat(filled)}${"░".repeat(Math.max(0, width - filled))}] ${done}/${total} viewed`;
}

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return "";
  }
}

function renderTopBar(state: RenderState, theme: ThemePalette, metrics: ComputedMetrics): [string, string] {
  const { width, dataset, review } = state;
  const totalFiles = dataset.files.length;
  const viewedCount = dataset.files.filter((f) => review.viewedFiles[f.path]).length;
  const unresolvedCount = review.comments.filter((c) => !c.resolved).length;

  // Row 1: Repo/PR title + mode badge + stats + viewed progress + comment count
  const modeLabel =
    dataset.mode === "pr"
      ? `PR #${dataset.pr?.number ?? ""}`
      : dataset.mode === "branch"
        ? `branch vs ${dataset.baseBranch ?? "main"}`
        : dataset.mode === "range"
          ? `range ${dataset.rangeSpec ?? ""}`
          : dataset.mode;

  const leftTitle = dataset.pr
    ? ` ${dataset.repoName}  #${dataset.pr.number} ${dataset.pr.title}`
    : ` ${dataset.repoName}  ⎇ ${dataset.branch}`;

  const viewBadge = metrics.effectiveViewMode === "split" ? "SPLIT" : "UNIFIED";
  const rightPlain =
    ` ${totalFiles} files  +${dataset.totalAdditions} -${dataset.totalDeletions}  ` +
    `${formatProgressBar(viewedCount, totalFiles, 6)}  ` +
    `💬 ${unresolvedCount}  [${viewBadge}] `;

  const rightW = displayWidth(rightPlain);
  const badgeText = ` ${modeLabel} `;
  const badgeW = displayWidth(badgeText);
  const leftBudget = Math.max(10, width - rightW - badgeW - 2);
  const fittedLeft = truncateToWidth(leftTitle, leftBudget);
  const leftUsed = displayWidth(fittedLeft);
  const gap = Math.max(1, width - leftUsed - badgeW - rightW - 1);

  const row1 =
    `${bg(theme.headerBg)}${fg(theme.headerFg)}${BOLD}${fittedLeft}${RESET}` +
    `${bg(theme.headerBg)} ${bg(theme.badgeBg)}${fg(theme.accent)}${BOLD}${badgeText}${RESET}` +
    `${bg(theme.headerBg)}${" ".repeat(gap)}` +
    `${fg(theme.mutedFg)}${totalFiles} files  ` +
    `${fg(theme.addSignFg)}${BOLD}+${dataset.totalAdditions}${RESET}${bg(theme.headerBg)} ` +
    `${fg(theme.delSignFg)}${BOLD}-${dataset.totalDeletions}${RESET}${bg(theme.headerBg)}  ` +
    `${fg(viewedCount === totalFiles && totalFiles > 0 ? theme.viewedFg : theme.mutedFg)}${formatProgressBar(viewedCount, totalFiles, 6)}  ` +
    `${fg(unresolvedCount > 0 ? theme.warningFg : theme.mutedFg)}💬 ${unresolvedCount}  ` +
    `${fg(theme.accent)}[${viewBadge}] ${RESET}`;

  // Row 2: Thin divider with active file / PR metadata or filter hint
  const currentRow = metrics.layout.rows[state.cursorRow];
  const activeFile =
    currentRow && "file" in currentRow && currentRow.file ? currentRow.file.path : "";
  const agentTag = state.agentBlockId ? `⚡ agent:${truncateToWidth(state.agentBlockId, 20)}` : "📋 clipboard";
  const subLeft = activeFile ? ` ${activeFile}` : " No changes detected";
  const subRight = `${agentTag} `;
  const subGap = Math.max(1, width - displayWidth(subLeft) - displayWidth(subRight));
  const row2 =
    `${bg(theme.headerBg)}${fg(theme.mutedFg)}${truncateToWidth(subLeft, Math.max(4, width - displayWidth(subRight) - 1))}` +
    `${" ".repeat(subGap)}${fg(theme.accent)}${subRight}${RESET}`;

  return [row1, row2];
}

function renderSidebarLine(
  item: SidebarItem | undefined,
  width: number,
  isSelected: boolean,
  isFocused: boolean,
  theme: ThemePalette,
): string {
  const rowBg = isSelected ? (isFocused ? theme.selectBg : theme.sidebarActiveBg) : theme.sidebarBg;
  if (!item) {
    return `${bg(theme.sidebarBg)}${" ".repeat(width)}${RESET}`;
  }

  if (item.kind === "dir") {
    const indent = " ".repeat(Math.min(item.depth * 2, 8));
    const text = fitToWidth(` ${indent}▾ ${item.label}`, width);
    return `${bg(rowBg)}${fg(theme.mutedFg)}${text}${RESET}`;
  }

  const file = item.file!;
  const statusColor =
    file.status === "A" || file.status === "?"
      ? theme.addSignFg
      : file.status === "D"
        ? theme.delSignFg
        : file.status === "R" || file.status === "C"
          ? theme.accent
          : theme.warningFg;

  const indent = " ".repeat(Math.min(item.depth * 2, 8));
  const viewedMark = item.viewed ? "✓" : " ";
  const commentBadge = item.commentCount && item.commentCount > 0 ? ` [${item.commentCount}]` : "";
  const stats = `+${file.additions} -${file.deletions}`;
  const rightMeta = `${commentBadge} ${stats} `;
  const rightW = displayWidth(rightMeta);
  const prefixPlain = ` ${viewedMark} ${file.status} ${indent}`;
  const prefixW = displayWidth(prefixPlain);
  const nameBudget = Math.max(4, width - prefixW - rightW);
  const fittedName = fitToWidth(item.label, nameBudget);
  const used = prefixW + displayWidth(fittedName) + rightW;
  const pad = Math.max(0, width - used);

  const nameColor = item.viewed ? theme.mutedFg : theme.fg;

  return (
    `${bg(rowBg)}` +
    ` ${fg(item.viewed ? theme.viewedFg : theme.mutedFg)}${viewedMark} ` +
    `${fg(statusColor)}${BOLD}${file.status}${RESET}${bg(rowBg)} ` +
    `${indent}${fg(nameColor)}${isSelected ? BOLD : ""}${fittedName}${RESET}${bg(rowBg)}` +
    `${" ".repeat(pad)}` +
    `${fg(theme.warningFg)}${commentBadge}${RESET}${bg(rowBg)} ` +
    `${fg(theme.addSignFg)}+${file.additions}${RESET}${bg(rowBg)} ` +
    `${fg(theme.delSignFg)}-${file.deletions} ${RESET}`
  );
}

function renderUnifiedDiffLine(
  line: DiffLine,
  lang: Language,
  width: number,
  horizOffset: number,
  isSelected: boolean,
  isInRange: boolean,
  searchQuery: string,
  theme: ThemePalette,
): string {
  const gutterW = 11; // " 1234 1234 "
  const signW = 2; // "+ "
  const codeW = Math.max(1, width - gutterW - signW);

  const oldStr = line.oldLine !== null ? padLeft(String(line.oldLine), 4) : "    ";
  const newStr = line.newLine !== null ? padLeft(String(line.newLine), 4) : "    ";

  let rowBg = theme.bg;
  let gutterBg = theme.gutterBg;
  let sign = " ";
  let signFg = theme.mutedFg;
  let wordBg: string | null = null;

  if (line.type === "add") {
    rowBg = theme.addBg;
    gutterBg = theme.gutterAddBg;
    sign = "+";
    signFg = theme.addSignFg;
    wordBg = theme.addWordBg;
  } else if (line.type === "del") {
    rowBg = theme.delBg;
    gutterBg = theme.gutterDelBg;
    sign = "-";
    signFg = theme.delSignFg;
    wordBg = theme.delWordBg;
  } else if (line.type === "meta") {
    rowBg = theme.bg;
    sign = "\\";
  }

  if (isInRange) {
    rowBg = theme.rangeBg;
    gutterBg = theme.rangeBg;
  }
  if (isSelected) {
    rowBg = theme.selectBg;
    gutterBg = theme.selectBg;
  }

  const gutter = `${bg(gutterBg)}${fg(theme.gutterFg)} ${oldStr} ${newStr} ${RESET}`;
  const signPart = `${bg(rowBg)}${fg(signFg)}${BOLD}${sign}${RESET}${bg(rowBg)} ${RESET}`;

  if (line.type === "meta") {
    const metaText = fitToWidth(line.content, codeW);
    return `${gutter}${signPart}${bg(rowBg)}${fg(theme.mutedFg)}${ITALIC}${metaText}${RESET}`;
  }

  const cells = buildCodeCells(line.content, lang, theme, rowBg, wordBg, line.wordSpans, searchQuery);
  const codePart = renderStyledCodeSlice(cells, horizOffset, codeW, rowBg, theme.fg);
  return `${gutter}${signPart}${codePart}`;
}

function renderSplitHalf(
  line: DiffLine | null,
  side: "left" | "right",
  lang: Language,
  halfWidth: number,
  horizOffset: number,
  isSelected: boolean,
  isInRange: boolean,
  searchQuery: string,
  theme: ThemePalette,
): string {
  const gutterW = 6; // " 1234 "
  const signW = 2; // "+ "
  const codeW = Math.max(1, halfWidth - gutterW - signW);

  if (!line) {
    const emptyBg = isSelected ? theme.selectBg : isInRange ? theme.rangeBg : theme.headerBg;
    return `${bg(emptyBg)}${fg(theme.border)}${" ".repeat(halfWidth)}${RESET}`;
  }

  const lineNum = side === "left" ? line.oldLine : line.newLine;
  const numStr = lineNum !== null ? padLeft(String(lineNum), 4) : "    ";

  let rowBg = theme.bg;
  let gutterBg = theme.gutterBg;
  let sign = " ";
  let signFg = theme.mutedFg;
  let wordBg: string | null = null;

  if (line.type === "add") {
    rowBg = theme.addBg;
    gutterBg = theme.gutterAddBg;
    sign = "+";
    signFg = theme.addSignFg;
    wordBg = theme.addWordBg;
  } else if (line.type === "del") {
    rowBg = theme.delBg;
    gutterBg = theme.gutterDelBg;
    sign = "-";
    signFg = theme.delSignFg;
    wordBg = theme.delWordBg;
  }

  if (isInRange) {
    rowBg = theme.rangeBg;
    gutterBg = theme.rangeBg;
  }
  if (isSelected) {
    rowBg = theme.selectBg;
    gutterBg = theme.selectBg;
  }

  const gutter = `${bg(gutterBg)}${fg(theme.gutterFg)} ${numStr} ${RESET}`;
  const signPart = `${bg(rowBg)}${fg(signFg)}${BOLD}${sign}${RESET}${bg(rowBg)} ${RESET}`;
  const cells = buildCodeCells(line.content, lang, theme, rowBg, wordBg, line.wordSpans, searchQuery);
  const codePart = renderStyledCodeSlice(cells, horizOffset, codeW, rowBg, theme.fg);
  return `${gutter}${signPart}${codePart}`;
}

function renderDiffRow(
  row: DisplayRow | undefined,
  rowIndex: number,
  state: RenderState,
  width: number,
  theme: ThemePalette,
): string {
  if (!row) {
    return `${bg(theme.bg)}${" ".repeat(width)}${RESET}`;
  }

  const isSelected = state.focus === "diff" && rowIndex === state.cursorRow;
  const isInRange =
    state.rangeAnchorRow !== null &&
    rowIndex >= Math.min(state.rangeAnchorRow, state.cursorRow) &&
    rowIndex <= Math.max(state.rangeAnchorRow, state.cursorRow);

  if (row.kind === "spacer") {
    return `${bg(theme.bg)}${" ".repeat(width)}${RESET}`;
  }

  if (row.kind === "file-header") {
    const f = row.file;
    const hdrBg = isSelected ? theme.selectBg : theme.fileHeaderBg;
    const arrow = row.collapsed ? "▸" : "▾";
    const statusColor =
      f.status === "A" || f.status === "?"
        ? theme.addSignFg
        : f.status === "D"
          ? theme.delSignFg
          : f.status === "R"
            ? theme.accent
            : theme.warningFg;
    const pathLabel = f.status === "R" ? `${f.oldPath} → ${f.path}` : f.path;
    const viewedBadge = row.viewed ? "[✓ Viewed]" : "[  View  ]";
    const commentBadge = row.commentCount > 0 ? ` 💬${row.commentCount}` : "";
    const stats = `+${f.additions} -${f.deletions}`;
    const rightPlain = `${commentBadge}  ${stats}  ${viewedBadge} `;
    const rightW = displayWidth(rightPlain);
    const leftPrefix = ` ${arrow} ${f.status} `;
    const pathBudget = Math.max(8, width - displayWidth(leftPrefix) - rightW);
    const fittedPath = fitToWidth(pathLabel, pathBudget);
    const pad = Math.max(0, width - displayWidth(leftPrefix) - displayWidth(fittedPath) - rightW);

    return (
      `${bg(hdrBg)}${fg(theme.accent)} ${arrow} ` +
      `${fg(statusColor)}${BOLD}${f.status}${RESET}${bg(hdrBg)} ` +
      `${fg(theme.fileHeaderFg)}${BOLD}${fittedPath}${RESET}${bg(hdrBg)}` +
      `${" ".repeat(pad)}` +
      `${fg(theme.warningFg)}${commentBadge}${RESET}${bg(hdrBg)}  ` +
      `${fg(theme.addSignFg)}+${f.additions}${RESET}${bg(hdrBg)} ` +
      `${fg(theme.delSignFg)}-${f.deletions}${RESET}${bg(hdrBg)}  ` +
      `${fg(row.viewed ? theme.viewedFg : theme.mutedFg)}${row.viewed ? BOLD : ""}${viewedBadge} ${RESET}`
    );
  }

  if (row.kind === "file-notice") {
    const lineBg = isSelected ? theme.selectBg : theme.bg;
    const text = fitToWidth(`   ${row.text}`, width);
    return `${bg(lineBg)}${fg(theme.mutedFg)}${ITALIC}${text}${RESET}`;
  }

  if (row.kind === "hunk-header") {
    const lineBg = isSelected ? theme.selectBg : theme.hunkBg;
    const text = fitToWidth(`  ${row.hunk.header}`, width);
    return `${bg(lineBg)}${fg(theme.hunkFg)}${BOLD}${text}${RESET}`;
  }

  if (row.kind === "unified-line") {
    const lang = detectLanguage(row.file.path);
    return renderUnifiedDiffLine(
      row.line,
      lang,
      width,
      state.horizOffset,
      isSelected,
      isInRange,
      state.searchQuery,
      theme,
    );
  }

  if (row.kind === "split-line") {
    const lang = detectLanguage(row.file.path);
    const leftW = Math.floor((width - 1) / 2);
    const rightW = width - 1 - leftW;
    const leftStr = renderSplitHalf(
      row.left,
      "left",
      lang,
      leftW,
      state.horizOffset,
      isSelected,
      isInRange,
      state.searchQuery,
      theme,
    );
    const rightStr = renderSplitHalf(
      row.right,
      "right",
      lang,
      rightW,
      state.horizOffset,
      isSelected,
      isInRange,
      state.searchQuery,
      theme,
    );
    const div = `${bg(theme.bg)}${fg(theme.border)}│${RESET}`;
    return `${leftStr}${div}${rightStr}`;
  }

  if (row.kind === "comment-card") {
    const margin = 4;
    const innerW = Math.max(20, width - margin * 2 - 2);
    const borderColor = isSelected
      ? theme.accent
      : row.comment.resolved
        ? theme.resolvedFg
        : theme.commentBorder;
    const cardBg = isSelected ? theme.selectBg : theme.commentBg;
    const padL = `${bg(theme.bg)}${" ".repeat(margin)}`;
    const padR = `${bg(theme.bg)}${" ".repeat(Math.max(0, width - margin - innerW - 2))}${RESET}`;

    if (row.part === "top") {
      return `${padL}${fg(borderColor)}╭${"─".repeat(innerW)}╮${padR}`;
    }
    if (row.part === "bottom") {
      return `${padL}${fg(borderColor)}╰${"─".repeat(innerW)}╯${padR}`;
    }
    if (row.part === "header") {
      const hdrBg = isSelected ? theme.selectBg : theme.commentHeaderBg;
      const loc = formatLocationLabel(row.comment);
      const time = formatShortTime(row.comment.createdAt);
      const badge = row.comment.resolved ? " [✓ Resolved]" : " [Open]";
      const left = ` 💬 ${row.comment.author} · ${loc}`;
      const right = `${time}${badge} `;
      const budget = Math.max(6, innerW - displayWidth(right));
      const fittedLeft = fitToWidth(left, budget);
      const gap = Math.max(0, innerW - displayWidth(fittedLeft) - displayWidth(right));
      return (
        `${padL}${fg(borderColor)}│${RESET}` +
        `${bg(hdrBg)}${fg(theme.headerFg)}${BOLD}${fittedLeft}${RESET}` +
        `${bg(hdrBg)}${" ".repeat(gap)}${fg(theme.mutedFg)}${time}` +
        `${fg(row.comment.resolved ? theme.resolvedFg : theme.warningFg)}${BOLD}${badge} ${RESET}` +
        `${fg(borderColor)}${bg(theme.bg)}│${padR}`
      );
    }
    if (row.part === "reply-sep") {
      const label = ` ↳ ${row.replyAuthor ?? "reply"} · ${formatShortTime(row.replyDate ?? "")} `;
      const line = fitToWidth(label, innerW);
      return (
        `${padL}${fg(borderColor)}├${RESET}` +
        `${bg(cardBg)}${fg(theme.accent)}${line}${RESET}` +
        `${fg(borderColor)}${bg(theme.bg)}┤${padR}`
      );
    }
    const content = fitToWidth(` ${row.text ?? ""}`, innerW);
    return (
      `${padL}${fg(borderColor)}│${RESET}` +
      `${bg(cardBg)}${fg(theme.commentFg)}${content}${RESET}` +
      `${fg(borderColor)}${bg(theme.bg)}│${padR}`
    );
  }

  return `${bg(theme.bg)}${" ".repeat(width)}${RESET}`;
}

function renderStatusBar(state: RenderState, theme: ThemePalette): string {
  const { width } = state;

  if (state.searchActive) {
    const prompt = ` /${state.searchQuery}█   (Enter: jump, Esc: cancel)`;
    return `${bg(theme.statusBarBg)}${fg(theme.accent)}${BOLD}${fitToWidth(prompt, width)}${RESET}`;
  }

  if (state.toast) {
    const color =
      state.toast.kind === "error"
        ? theme.delSignFg
        : state.toast.kind === "success"
          ? theme.addSignFg
          : state.toast.kind === "warn"
            ? theme.warningFg
            : theme.accent;
    const text = ` ${state.toast.text}`;
    return `${bg(theme.statusBarBg)}${fg(color)}${BOLD}${fitToWidth(text, width)}${RESET}`;
  }

  if (state.rangeAnchorRow !== null) {
    const rangeMsg = " VISUAL RANGE — j/k: extend selection  c: comment on range  Esc: cancel";
    return `${bg(theme.rangeBg)}${fg(theme.headerFg)}${BOLD}${fitToWidth(rangeMsg, width)}${RESET}`;
  }

  const hints =
    " j/k:scroll  }/{:file  ]/[:hunk  Tab:focus  s:split  v:viewed  c/V/C:comment  L:list  S:send  /:search  m:mode  t:theme  ?:help  q:quit";
  return `${bg(theme.statusBarBg)}${fg(theme.statusBarFg)}${fitToWidth(hints, width)}${RESET}`;
}

function overlayBoxLines(
  baseLines: string[],
  boxLines: string[],
  boxWidth: number,
  totalWidth: number,
  totalHeight: number,
  theme: ThemePalette,
): string[] {
  const out = [...baseLines];
  const boxHeight = boxLines.length;
  const top = Math.max(1, Math.floor((totalHeight - boxHeight) / 2));
  const left = Math.max(0, Math.floor((totalWidth - boxWidth) / 2));

  for (let i = 0; i < boxHeight; i++) {
    const rowIdx = top + i;
    if (rowIdx >= 0 && rowIdx < out.length) {
      // Pad left & right cleanly with dimmed backdrop
      const rightPad = Math.max(0, totalWidth - left - boxWidth);
      out[rowIdx] =
        `${bg(theme.bg)}${" ".repeat(left)}${RESET}` +
        boxLines[i]! +
        `${bg(theme.bg)}${" ".repeat(rightPad)}${RESET}`;
    }
  }
  return out;
}

function buildHelpBox(width: number, height: number, theme: ThemePalette): { lines: string[]; boxWidth: number } {
  const boxWidth = Math.min(76, Math.max(46, width - 6));
  const innerW = boxWidth - 2;
  const entries = [
    "Navigation",
    "  j / k, ↑ / ↓     Scroll / move cursor      Ctrl+d / u   Half page",
    "  g / G            Top / bottom              h / l        Pan left/right",
    "  } / {            Next / prev file          ] / [        Next / prev hunk",
    "  Tab              Toggle Sidebar / Diff     Enter        Jump to file",
    "  /  n  N          Search / next / prev      f / Ctrl+l   Refresh diff",
    "",
    "View & Review",
    "  s                Toggle Split / Unified    b            Toggle Sidebar",
    "  t                Toggle Dark / Light       m            Cycle diff mode",
    "  v                Toggle file Viewed        z            Fold / unfold file",
    "",
    "Inline Comments & Rex Agent",
    "  c                Comment on current line   V → j/k → c  Comment on range",
    "  C                File-level comment        e / d        Edit / delete",
    "  R / r            Reply / toggle Resolved   L            Comments overlay",
    "  S / Ctrl+s       Send review to Rex agent pane (or copy via pbcopy)",
    "  ? / Esc / q      Close help / quit",
  ];

  const maxBody = Math.max(6, height - 6);
  const clipped = entries.slice(0, maxBody);
  const lines: string[] = [];
  const title = " rex-crit — Keybindings & Help ";
  const titlePad = Math.max(0, innerW - displayWidth(title));
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}╭─${BOLD}${title}${RESET}${bg(theme.modalBg)}${fg(theme.modalBorder)}${"─".repeat(Math.max(0, titlePad - 1))}╮${RESET}`,
  );
  for (const e of clipped) {
    const isHeader = e.length > 0 && !e.startsWith(" ");
    lines.push(
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
        `${bg(theme.modalBg)}${fg(isHeader ? theme.accent : theme.fg)}${isHeader ? BOLD : ""}${fitToWidth(e, innerW)}${RESET}` +
        `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
    );
  }
  lines.push(`${bg(theme.modalBg)}${fg(theme.modalBorder)}╰${"─".repeat(innerW)}╯${RESET}`);
  return { lines, boxWidth };
}

function buildCommentEditorBox(
  overlay: Extract<OverlayState, { kind: "comment-editor" }>,
  width: number,
  height: number,
  theme: ThemePalette,
): { lines: string[]; boxWidth: number } {
  const boxWidth = Math.min(82, Math.max(44, width - 6));
  const innerW = boxWidth - 2;
  const textAreaW = innerW - 2;
  const maxLines = Math.max(4, Math.min(10, height - 10));

  // Show cursor marker at cursorPos
  const before = overlay.text.slice(0, overlay.cursorPos);
  const after = overlay.text.slice(overlay.cursorPos);
  const displayWithCursor = `${before}▎${after}`;
  const wrapped = wrapTextToWidth(displayWithCursor, textAreaW);
  const visible = wrapped.slice(-maxLines);

  const lines: string[] = [];
  const title = ` ${overlay.title} `;
  const titlePad = Math.max(0, innerW - displayWidth(title) - 1);
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}╭─${BOLD}${title}${RESET}${bg(theme.modalBg)}${fg(theme.modalBorder)}${"─".repeat(titlePad)}╮${RESET}`,
  );

  const target =
    overlay.side === "file" || overlay.startLine === null
      ? `${overlay.file} (file comment)`
      : overlay.endLine && overlay.endLine !== overlay.startLine
        ? `${overlay.file}:L${overlay.startLine}-L${overlay.endLine}`
        : `${overlay.file}:L${overlay.startLine}`;
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
      `${bg(theme.commentHeaderBg)}${fg(theme.mutedFg)}${fitToWidth(` ${target}`, innerW)}${RESET}` +
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
  );

  for (let i = 0; i < maxLines; i++) {
    const content = visible[i] ?? "";
    lines.push(
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
        `${bg(theme.bg)}${fg(theme.fg)} ${fitToWidth(content, textAreaW)} ${RESET}` +
        `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
    );
  }

  const footer = " Enter: save  Ctrl+J/Alt+Enter: newline  Esc: cancel ";
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
      `${bg(theme.commentHeaderBg)}${fg(theme.accent)}${fitToWidth(footer, innerW)}${RESET}` +
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
  );
  lines.push(`${bg(theme.modalBg)}${fg(theme.modalBorder)}╰${"─".repeat(innerW)}╯${RESET}`);
  return { lines, boxWidth };
}

function buildCommentListBox(
  overlay: Extract<OverlayState, { kind: "comment-list" }>,
  comments: ReviewComment[],
  width: number,
  height: number,
  theme: ThemePalette,
): { lines: string[]; boxWidth: number } {
  const boxWidth = Math.min(88, Math.max(48, width - 6));
  const innerW = boxWidth - 2;
  const filtered = overlay.showResolved ? comments : comments.filter((c) => !c.resolved);
  const maxItems = Math.max(4, Math.min(14, height - 8));

  const lines: string[] = [];
  const title = ` Review Comments (${filtered.length}/${comments.length}) ${overlay.showResolved ? "[All]" : "[Unresolved]"} `;
  const titlePad = Math.max(0, innerW - displayWidth(title) - 1);
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}╭─${BOLD}${title}${RESET}${bg(theme.modalBg)}${fg(theme.modalBorder)}${"─".repeat(titlePad)}╮${RESET}`,
  );

  if (filtered.length === 0) {
    lines.push(
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
        `${bg(theme.modalBg)}${fg(theme.mutedFg)}${fitToWidth("  No comments yet. Press 'c' on a diff line to add one.", innerW)}${RESET}` +
        `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
    );
  } else {
    const startIdx = Math.max(0, Math.min(overlay.selectedIndex - Math.floor(maxItems / 2), filtered.length - maxItems));
    const slice = filtered.slice(startIdx, startIdx + maxItems);
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i]!;
      const absIdx = startIdx + i;
      const sel = absIdx === overlay.selectedIndex;
      const rowBg = sel ? theme.selectBg : theme.modalBg;
      const icon = c.resolved ? "✓" : "●";
      const iconFg = c.resolved ? theme.resolvedFg : theme.warningFg;
      const loc = formatLocationLabel(c);
      const summary = c.body.replace(/\s+/g, " ");
      const replies = c.replies.length > 0 ? ` (+${c.replies.length})` : "";
      const rowText = fitToWidth(` ${icon} ${loc}${replies} — ${summary}`, innerW);
      lines.push(
        `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
          `${bg(rowBg)}${fg(sel ? theme.headerFg : iconFg)}${sel ? BOLD : ""}${rowText}${RESET}` +
          `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
      );
    }
  }

  const footer = " Enter: jump  r: resolve  d: delete  a: toggle all  S: send  Esc: close ";
  lines.push(
    `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}` +
      `${bg(theme.commentHeaderBg)}${fg(theme.accent)}${fitToWidth(footer, innerW)}${RESET}` +
      `${bg(theme.modalBg)}${fg(theme.modalBorder)}│${RESET}`,
  );
  lines.push(`${bg(theme.modalBg)}${fg(theme.modalBorder)}╰${"─".repeat(innerW)}╯${RESET}`);
  return { lines, boxWidth };
}

/**
 * Pure frame renderer: renders the full TUI frame into exactly `state.height` lines.
 */
export function renderFrame(state: RenderState): { lines: string[]; metrics: ComputedMetrics } {
  const theme = getTheme(state.theme);
  const metrics = computeMetrics(state);
  const [top1, top2] = renderTopBar(state, theme, metrics);
  const lines: string[] = [top1, top2];

  const { showSidebar, sidebarWidth, diffWidth, bodyHeight, layout, sidebarItems } = metrics;
  const dividerChar = `${bg(theme.bg)}${fg(state.focus === "sidebar" ? theme.borderFocus : theme.border)}│${RESET}`;

  if (layout.rows.length === 0) {
    for (let r = 0; r < bodyHeight; r++) {
      const left = showSidebar ? `${bg(theme.sidebarBg)}${" ".repeat(sidebarWidth)}${RESET}${dividerChar}` : "";
      let msg = "";
      if (r === Math.floor(bodyHeight / 2) - 1) {
        msg = `No diff changes in '${state.dataset.mode}' mode.`;
      } else if (r === Math.floor(bodyHeight / 2)) {
        msg = "Press 'm' to switch diff mode (working / staged / unstaged / branch), or 'f' to refresh.";
      }
      const padLeftCount = Math.max(0, Math.floor((diffWidth - displayWidth(msg)) / 2));
      const centered = padRight(" ".repeat(padLeftCount) + truncateToWidth(msg, diffWidth), diffWidth);
      lines.push(`${left}${bg(theme.bg)}${fg(theme.mutedFg)}${centered}${RESET}`);
    }
  } else {
    for (let r = 0; r < bodyHeight; r++) {
      const diffRowIdx = state.scrollRow + r;
      const diffRow = layout.rows[diffRowIdx];
      const diffStr = renderDiffRow(diffRow, diffRowIdx, state, diffWidth, theme);

      if (showSidebar) {
        const sbIdx = state.sidebarScroll + r;
        const sbItem = sidebarItems[sbIdx];
        const sbStr = renderSidebarLine(
          sbItem,
          sidebarWidth,
          sbIdx === state.sidebarSelected,
          state.focus === "sidebar",
          theme,
        );
        lines.push(`${sbStr}${dividerChar}${diffStr}`);
      } else {
        lines.push(diffStr);
      }
    }
  }

  lines.push(renderStatusBar(state, theme));

  if (state.overlay) {
    let box: { lines: string[]; boxWidth: number };
    if (state.overlay.kind === "help") {
      box = buildHelpBox(state.width, state.height, theme);
    } else if (state.overlay.kind === "comment-editor") {
      box = buildCommentEditorBox(state.overlay, state.width, state.height, theme);
    } else {
      box = buildCommentListBox(state.overlay, state.review.comments, state.width, state.height, theme);
    }
    return {
      lines: overlayBoxLines(lines, box.lines, box.boxWidth, state.width, state.height, theme),
      metrics,
    };
  }

  return { lines, metrics };
}
