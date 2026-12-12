import type { SyntaxTokenKind, ThemeName } from "../types.js";

export interface ThemePalette {
  name: ThemeName;
  bg: string;
  fg: string;
  mutedFg: string;
  headerBg: string;
  headerFg: string;
  sidebarBg: string;
  sidebarActiveBg: string;
  border: string;
  borderFocus: string;
  accent: string;
  badgeBg: string;
  badgeFg: string;
  fileHeaderBg: string;
  fileHeaderFg: string;
  gutterBg: string;
  gutterFg: string;
  gutterAddBg: string;
  gutterDelBg: string;
  addBg: string;
  addWordBg: string;
  addSignFg: string;
  delBg: string;
  delWordBg: string;
  delSignFg: string;
  hunkBg: string;
  hunkFg: string;
  selectBg: string;
  rangeBg: string;
  searchMatchBg: string;
  searchMatchFg: string;
  commentBg: string;
  commentHeaderBg: string;
  commentBorder: string;
  commentFg: string;
  resolvedFg: string;
  resolvedBg: string;
  viewedFg: string;
  warningFg: string;
  statusBarBg: string;
  statusBarFg: string;
  modalBg: string;
  modalBorder: string;
  syntax: Record<SyntaxTokenKind, string>;
}

export const GITHUB_DARK: ThemePalette = {
  name: "dark",
  bg: "#0d1117",
  fg: "#e6edf3",
  mutedFg: "#8b949e",
  headerBg: "#161b22",
  headerFg: "#f0f6fc",
  sidebarBg: "#161b22",
  sidebarActiveBg: "#21262d",
  border: "#30363d",
  borderFocus: "#58a6ff",
  accent: "#58a6ff",
  badgeBg: "#21262d",
  badgeFg: "#c9d1d9",
  fileHeaderBg: "#161b22",
  fileHeaderFg: "#f0f6fc",
  gutterBg: "#0d1117",
  gutterFg: "#6e7681",
  gutterAddBg: "#163526",
  gutterDelBg: "#3d1d21",
  addBg: "#12261e",
  addWordBg: "#1f4f38",
  addSignFg: "#3fb950",
  delBg: "#2c1619",
  delWordBg: "#5c2229",
  delSignFg: "#f85149",
  hunkBg: "#162436",
  hunkFg: "#79c0ff",
  selectBg: "#1f2937",
  rangeBg: "#25344d",
  searchMatchBg: "#9e6a03",
  searchMatchFg: "#ffffff",
  commentBg: "#161b22",
  commentHeaderBg: "#1c2128",
  commentBorder: "#388bfd",
  commentFg: "#e6edf3",
  resolvedFg: "#3fb950",
  resolvedBg: "#12261e",
  viewedFg: "#3fb950",
  warningFg: "#d29922",
  statusBarBg: "#161b22",
  statusBarFg: "#8b949e",
  modalBg: "#161b22",
  modalBorder: "#58a6ff",
  syntax: {
    plain: "#e6edf3",
    keyword: "#ff7b72",
    string: "#a5d6ff",
    comment: "#8b949e",
    number: "#79c0ff",
    type: "#ffa657",
    operator: "#ff7b72",
    property: "#79c0ff",
    punctuation: "#c9d1d9",
  },
};

export const GITHUB_LIGHT: ThemePalette = {
  name: "light",
  bg: "#ffffff",
  fg: "#1f2328",
  mutedFg: "#656d76",
  headerBg: "#f6f8fa",
  headerFg: "#1f2328",
  sidebarBg: "#f6f8fa",
  sidebarActiveBg: "#eaeef2",
  border: "#d0d7de",
  borderFocus: "#0969da",
  accent: "#0969da",
  badgeBg: "#eaeef2",
  badgeFg: "#1f2328",
  fileHeaderBg: "#f6f8fa",
  fileHeaderFg: "#1f2328",
  gutterBg: "#ffffff",
  gutterFg: "#6e7781",
  gutterAddBg: "#ccffd8",
  gutterDelBg: "#ffd7d5",
  addBg: "#e6ffec",
  addWordBg: "#abf2bc",
  addSignFg: "#1a7f37",
  delBg: "#ffebe9",
  delWordBg: "#ffc1ba",
  delSignFg: "#cf222e",
  hunkBg: "#ddf4ff",
  hunkFg: "#0969da",
  selectBg: "#eaeef2",
  rangeBg: "#dbeafe",
  searchMatchBg: "#fff8c5",
  searchMatchFg: "#1f2328",
  commentBg: "#f6f8fa",
  commentHeaderBg: "#eaeef2",
  commentBorder: "#0969da",
  commentFg: "#1f2328",
  resolvedFg: "#1a7f37",
  resolvedBg: "#dafbe1",
  viewedFg: "#1a7f37",
  warningFg: "#9a6700",
  statusBarBg: "#f6f8fa",
  statusBarFg: "#57606a",
  modalBg: "#ffffff",
  modalBorder: "#0969da",
  syntax: {
    plain: "#1f2328",
    keyword: "#cf222e",
    string: "#0a3069",
    comment: "#6e7781",
    number: "#0550ae",
    type: "#953800",
    operator: "#cf222e",
    property: "#0550ae",
    punctuation: "#24292f",
  },
};

export function getTheme(name: ThemeName): ThemePalette {
  return name === "light" ? GITHUB_LIGHT : GITHUB_DARK;
}
