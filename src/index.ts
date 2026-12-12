export * from "./types.js";
export { parseUnifiedDiff, attachWordDiffs } from "./diff/parser.js";
export { computeWordDiff, tokenizeForWordDiff } from "./diff/word-diff.js";
export { detectLanguage, highlightLine, type Language } from "./diff/highlight.js";
export {
  loadDiffDataset,
  getRepoRoot,
  getCurrentBranch,
  detectBaseBranch,
  hasHeadCommit,
} from "./git/loader.js";
export {
  computeRepoId,
  getReviewFilePath,
  loadReviewState,
  saveReviewState,
  clearReviewState,
  addCommentToState,
  editCommentInState,
  deleteCommentFromState,
  addReplyToState,
  toggleCommentResolved,
  toggleFileViewed,
  parseCommentTarget,
} from "./review/store.js";
export {
  formatLocationLabel,
  formatReviewMarkdown,
  formatCritExport,
} from "./review/formatter.js";
export {
  resolveRexBinary,
  copyToClipboard,
  sendToRexAgent,
  dispatchReviewToAgent,
} from "./review/rex-bridge.js";
export {
  displayWidth,
  truncateToWidth,
  fitToWidth,
  slicePlainByColumns,
  wrapTextToWidth,
  stripAnsi,
} from "./tui/width.js";
export { GITHUB_DARK, GITHUB_LIGHT, getTheme, type ThemePalette } from "./tui/theme.js";
export { buildDisplayRows, buildSidebarItems, buildSplitPairs } from "./tui/layout.js";
export { renderFrame, computeMetrics, type RenderState } from "./tui/renderer.js";
export { parseInputChunk, type InputEvent, type KeyEvent, type MouseEvent } from "./tui/input.js";
export { RexCritApp, type TuiAppOptions } from "./tui/app.js";
export { main, parseCliArgs } from "./cli.js";
