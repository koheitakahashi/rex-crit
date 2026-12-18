import path from "node:path";
import type { SyntaxToken, SyntaxTokenKind } from "../types.js";

export type Language =
  | "typescript"
  | "javascript"
  | "go"
  | "rust"
  | "ruby"
  | "python"
  | "lua"
  | "json"
  | "yaml"
  | "markdown"
  | "shell"
  | "css"
  | "html"
  | "plain";

interface LanguageSpec {
  keywords: Set<string>;
  types: Set<string>;
  lineComment?: string;
  blockComment?: [string, string];
  strings: string[];
  allowBacktick?: boolean;
}

const TS_JS_KEYWORDS = new Set([
  "abstract", "as", "async", "await", "break", "case", "catch", "class",
  "const", "continue", "debugger", "declare", "default", "delete", "do",
  "else", "enum", "export", "extends", "false", "finally", "for", "from",
  "function", "get", "if", "implements", "import", "in", "infer",
  "instanceof", "interface", "is", "keyof", "let", "module", "namespace",
  "new", "null", "of", "override", "package", "private", "protected",
  "public", "readonly", "return", "satisfies", "set", "static", "super",
  "switch", "this", "throw", "true", "try", "type", "typeof", "undefined",
  "var", "void", "while", "with", "yield",
]);

const TS_JS_TYPES = new Set([
  "Array", "Boolean", "Buffer", "Date", "Error", "Function", "Map",
  "Number", "Object", "Partial", "Pick", "Omit", "Promise", "Readonly",
  "Record", "RegExp", "Required", "Set", "String", "Symbol", "Unknown",
  "any", "bigint", "boolean", "never", "number", "object", "string",
  "symbol", "unknown",
]);

const SPECS: Record<Exclude<Language, "plain" | "json" | "yaml" | "markdown" | "html" | "css">, LanguageSpec> = {
  typescript: {
    keywords: TS_JS_KEYWORDS,
    types: TS_JS_TYPES,
    lineComment: "//",
    blockComment: ["/*", "*/"],
    strings: ['"', "'"],
    allowBacktick: true,
  },
  javascript: {
    keywords: TS_JS_KEYWORDS,
    types: TS_JS_TYPES,
    lineComment: "//",
    blockComment: ["/*", "*/"],
    strings: ['"', "'"],
    allowBacktick: true,
  },
  go: {
    keywords: new Set([
      "break", "case", "chan", "const", "continue", "default", "defer",
      "else", "fallthrough", "false", "for", "func", "go", "goto", "if",
      "import", "interface", "iota", "map", "nil", "package", "range",
      "return", "select", "struct", "switch", "true", "type", "var",
    ]),
    types: new Set([
      "any", "bool", "byte", "comparable", "complex64", "complex128",
      "error", "float32", "float64", "int", "int8", "int16", "int32",
      "int64", "rune", "string", "uint", "uint8", "uint16", "uint32",
      "uint64", "uintptr",
    ]),
    lineComment: "//",
    blockComment: ["/*", "*/"],
    strings: ['"', "'"],
    allowBacktick: true,
  },
  rust: {
    keywords: new Set([
      "as", "async", "await", "break", "const", "continue", "crate", "dyn",
      "else", "enum", "extern", "false", "fn", "for", "if", "impl", "in",
      "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return",
      "self", "Self", "static", "struct", "super", "trait", "true", "type",
      "unsafe", "use", "where", "while",
    ]),
    types: new Set([
      "bool", "char", "f32", "f64", "i8", "i16", "i32", "i64", "i128",
      "isize", "str", "u8", "u16", "u32", "u64", "u128", "usize",
      "Box", "Option", "Result", "String", "Vec", "HashMap", "HashSet",
      "Arc", "Rc", "Some", "None", "Ok", "Err",
    ]),
    lineComment: "//",
    blockComment: ["/*", "*/"],
    strings: ['"'],
  },
  ruby: {
    keywords: new Set([
      "BEGIN", "END", "alias", "and", "begin", "break", "case", "class",
      "def", "defined?", "do", "else", "elsif", "end", "ensure", "false",
      "for", "if", "in", "module", "next", "nil", "not", "or", "private",
      "protected", "public", "raise", "redo", "require", "require_relative",
      "rescue", "retry", "return", "self", "super", "then", "true", "undef",
      "unless", "until", "when", "while", "yield",
    ]),
    types: new Set([
      "Array", "BasicObject", "Class", "Enumerable", "Exception", "FalseClass",
      "File", "Float", "Hash", "Integer", "IO", "Kernel", "Module",
      "NilClass", "Numeric", "Object", "Proc", "Range", "Regexp",
      "StandardError", "String", "Struct", "Symbol", "Time", "TrueClass",
    ]),
    lineComment: "#",
    strings: ['"', "'"],
  },
  python: {
    keywords: new Set([
      "False", "None", "True", "and", "as", "assert", "async", "await",
      "break", "class", "continue", "def", "del", "elif", "else", "except",
      "finally", "for", "from", "global", "if", "import", "in", "is",
      "lambda", "match", "case", "nonlocal", "not", "or", "pass", "raise",
      "return", "try", "while", "with", "yield",
    ]),
    types: new Set([
      "Any", "Callable", "Dict", "Iterable", "List", "Optional", "Sequence",
      "Set", "Tuple", "Union", "bool", "bytes", "dict", "float", "int",
      "list", "object", "set", "str", "tuple", "type",
    ]),
    lineComment: "#",
    strings: ['"', "'"],
  },
  lua: {
    keywords: new Set([
      "and", "break", "do", "else", "elseif", "end", "false", "for",
      "function", "goto", "if", "in", "local", "nil", "not", "or",
      "repeat", "return", "then", "true", "until", "while",
    ]),
    types: new Set([
      "assert", "error", "ipairs", "next", "pairs", "pcall", "print",
      "require", "select", "setmetatable", "tonumber", "tostring", "type",
      "xpcall", "string", "table", "math", "os", "io", "rex",
    ]),
    lineComment: "--",
    strings: ['"', "'"],
  },
  shell: {
    keywords: new Set([
      "case", "do", "done", "elif", "else", "esac", "export", "fi", "for",
      "function", "if", "in", "local", "readonly", "return", "select",
      "set", "shift", "then", "unset", "until", "while", "exec", "exit",
      "true", "false",
    ]),
    types: new Set([
      "cd", "echo", "eval", "grep", "sed", "awk", "find", "git", "node",
      "npm", "cat", "chmod", "mkdir", "rm", "cp", "mv", "printf", "test",
    ]),
    lineComment: "#",
    strings: ['"', "'"],
    allowBacktick: true,
  },
};

const languageCache = new Map<string, Language>();
const highlightCache = new Map<string, SyntaxToken[]>();
const HIGHLIGHT_CACHE_MAX = 4096;

export function detectLanguage(filePath: string): Language {
  const cached = languageCache.get(filePath);
  if (cached !== undefined) return cached;
  const lang = detectLanguageUncached(filePath);
  if (languageCache.size >= 1024) languageCache.clear();
  languageCache.set(filePath, lang);
  return lang;
}

function detectLanguageUncached(filePath: string): Language {
  const base = path.basename(filePath).toLowerCase();
  if (base === "dockerfile" || base === "makefile" || base.endsWith(".sh") || base.endsWith(".zsh") || base.endsWith(".bash")) {
    return "shell";
  }
  if (base === "gemfile" || base === "rakefile") return "ruby";

  const ext = path.extname(base);
  switch (ext) {
    case ".ts":
    case ".tsx":
    case ".mts":
    case ".cts":
      return "typescript";
    case ".js":
    case ".jsx":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".go":
      return "go";
    case ".rs":
      return "rust";
    case ".rb":
    case ".rake":
    case ".gemspec":
      return "ruby";
    case ".py":
    case ".pyi":
      return "python";
    case ".lua":
      return "lua";
    case ".json":
    case ".jsonc":
      return "json";
    case ".yml":
    case ".yaml":
      return "yaml";
    case ".md":
    case ".markdown":
    case ".mdx":
      return "markdown";
    case ".css":
    case ".scss":
    case ".less":
      return "css";
    case ".html":
    case ".htm":
    case ".xml":
    case ".svg":
      return "html";
    default:
      return "plain";
  }
}

function pushToken(tokens: SyntaxToken[], text: string, kind: SyntaxTokenKind): void {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    tokens.push({ text, kind });
  }
}

function highlightJson(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === "/" && line[i + 1] === "/") {
      pushToken(tokens, line.slice(i), "comment");
      break;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\" && j + 1 < line.length) {
          j += 2;
          continue;
        }
        if (line[j] === '"') {
          j++;
          break;
        }
        j++;
      }
      const str = line.slice(i, j);
      const rest = line.slice(j).trimStart();
      pushToken(tokens, str, rest.startsWith(":") ? "property" : "string");
      i = j;
      continue;
    }
    if (/[0-9-]/.test(ch) && /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.test(line.slice(i))) {
      const m = line.slice(i).match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/)!;
      pushToken(tokens, m[0], "number");
      i += m[0].length;
      continue;
    }
    const kw = line.slice(i).match(/^(true|false|null)\b/);
    if (kw) {
      pushToken(tokens, kw[0], "keyword");
      i += kw[0].length;
      continue;
    }
    pushToken(tokens, ch, /[{}[\]:,]/.test(ch) ? "punctuation" : "plain");
    i++;
  }
  return tokens;
}

function highlightYaml(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const trimmed = line.trimStart();
  if (trimmed.startsWith("#")) {
    return [{ text: line, kind: "comment" }];
  }
  const keyMatch = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(:)(\s*)(.*)$/);
  if (keyMatch) {
    if (keyMatch[1]) pushToken(tokens, keyMatch[1], "plain");
    pushToken(tokens, keyMatch[2]!, "property");
    pushToken(tokens, keyMatch[3]!, "punctuation");
    if (keyMatch[4]) pushToken(tokens, keyMatch[4], "plain");
    const val = keyMatch[5] ?? "";
    if (val.length > 0) {
      if (val.startsWith("#")) {
        pushToken(tokens, val, "comment");
      } else if (/^(true|false|null|~)\b/.test(val)) {
        pushToken(tokens, val, "keyword");
      } else if (/^-?\d+(\.\d+)?$/.test(val.trim())) {
        pushToken(tokens, val, "number");
      } else {
        pushToken(tokens, val, "string");
      }
    }
    return tokens;
  }
  return [{ text: line, kind: "plain" }];
}

function highlightMarkdown(line: string): SyntaxToken[] {
  if (/^\s*#{1,6}\s/.test(line)) {
    return [{ text: line, kind: "keyword" }];
  }
  if (/^\s*```/.test(line)) {
    return [{ text: line, kind: "comment" }];
  }
  if (/^\s*>\s?/.test(line)) {
    return [{ text: line, kind: "comment" }];
  }
  const tokens: SyntaxToken[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      const end = line.indexOf("`", i + 1);
      if (end !== -1) {
        pushToken(tokens, line.slice(i, end + 1), "string");
        i = end + 1;
        continue;
      }
    }
    if (line.startsWith("**", i)) {
      const end = line.indexOf("**", i + 2);
      if (end !== -1) {
        pushToken(tokens, line.slice(i, end + 2), "type");
        i = end + 2;
        continue;
      }
    }
    pushToken(tokens, line[i]!, "plain");
    i++;
  }
  return tokens;
}

function highlightHtml(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  while (i < line.length) {
    if (line.startsWith("<!--", i)) {
      const end = line.indexOf("-->", i + 4);
      const slice = end === -1 ? line.slice(i) : line.slice(i, end + 3);
      pushToken(tokens, slice, "comment");
      i += slice.length;
      continue;
    }
    if (line[i] === "<") {
      const tagMatch = line.slice(i).match(/^<\/?([A-Za-z][A-Za-z0-9:-]*)/);
      if (tagMatch) {
        pushToken(tokens, tagMatch[0].startsWith("</") ? "</" : "<", "punctuation");
        pushToken(tokens, tagMatch[1]!, "keyword");
        i += tagMatch[0].length;
        continue;
      }
    }
    if (line[i] === '"' || line[i] === "'") {
      const quote = line[i]!;
      let j = i + 1;
      while (j < line.length && line[j] !== quote) j++;
      if (j < line.length) j++;
      pushToken(tokens, line.slice(i, j), "string");
      i = j;
      continue;
    }
    if (line[i] === ">" || line.startsWith("/>", i)) {
      const s = line.startsWith("/>", i) ? "/>" : ">";
      pushToken(tokens, s, "punctuation");
      i += s.length;
      continue;
    }
    const attrMatch = line.slice(i).match(/^([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?==)/);
    if (attrMatch) {
      pushToken(tokens, attrMatch[1]!, "property");
      i += attrMatch[1]!.length;
      continue;
    }
    pushToken(tokens, line[i]!, "plain");
    i++;
  }
  return tokens;
}

function highlightCss(line: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const trimmed = line.trimStart();
  if (trimmed.startsWith("/*") || trimmed.startsWith("*")) {
    return [{ text: line, kind: "comment" }];
  }
  const propMatch = line.match(/^(\s*)([a-zA-Z-]+)(:)(\s*)(.*)$/);
  if (propMatch) {
    if (propMatch[1]) pushToken(tokens, propMatch[1], "plain");
    pushToken(tokens, propMatch[2]!, "property");
    pushToken(tokens, propMatch[3]!, "punctuation");
    if (propMatch[4]) pushToken(tokens, propMatch[4], "plain");
    const val = propMatch[5] ?? "";
    const parts = val.split(/(#[0-9a-fA-F]{3,8}|\b\d+(?:\.\d+)?(?:px|rem|em|vh|vw|%|ms|s)?\b)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^#[0-9a-fA-F]{3,8}$/.test(part) || /^\d/.test(part)) {
        pushToken(tokens, part, "number");
      } else {
        pushToken(tokens, part, "string");
      }
    }
    return tokens;
  }
  return [{ text: line, kind: trimmed.endsWith("{") ? "keyword" : "plain" }];
}

const RE_RUBY_SYM = /:[A-Za-z_][A-Za-z0-9_]*[?!]?/y;
const RE_DECORATOR = /@[A-Za-z_][A-Za-z0-9_.]*/y;
const RE_NUMBER = /(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/y;
const RE_IDENT = /[A-Za-z_$][A-Za-z0-9_$]*[?!]?/y;
const RE_SHELL_VAR = /\$(?:\{[A-Za-z0-9_]+\}|[A-Za-z0-9_@*#?$!]+)/y;
const RE_PASCAL = /^[A-Z][A-Za-z0-9_]*$/;

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
}

function isIdentPart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 36
  );
}

function isWordChar(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95;
}

function isPascalCase(word: string): boolean {
  const len = word.length;
  if (len <= 1) return false;
  const first = word.charCodeAt(0);
  if (first < 65 || first > 90) return false;
  for (let i = 1; i < len; i++) {
    const c = word.charCodeAt(i);
    if (!isWordChar(c)) return false;
  }
  return true;
}

function highlightCodeLine(line: string, spec: LanguageSpec, lang: Language): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const len = line.length;
  const hasDouble = spec.strings.includes('"');
  const hasSingle = spec.strings.includes("'");
  const hasBacktick = Boolean(spec.allowBacktick);
  const lineComment = spec.lineComment;
  const lc0 = lineComment ? lineComment.charCodeAt(0) : -1;
  const blockComment = spec.blockComment;
  const bc0 = blockComment ? blockComment[0].charCodeAt(0) : -1;
  let i = 0;

  while (i < len) {
    const code = line.charCodeAt(i);

    // Fast skip for whitespace runs
    if (code === 32 || code === 9) {
      let j = i + 1;
      while (j < len && (line.charCodeAt(j) === 32 || line.charCodeAt(j) === 9)) j++;
      pushToken(tokens, line.slice(i, j), "plain");
      i = j;
      continue;
    }

    // Line comments
    if (code === lc0 && lineComment && line.startsWith(lineComment, i)) {
      pushToken(tokens, line.slice(i), "comment");
      break;
    }

    // Block comments (single-line portion)
    if (code === bc0 && blockComment && line.startsWith(blockComment[0], i)) {
      const end = line.indexOf(blockComment[1], i + blockComment[0].length);
      if (end === -1) {
        pushToken(tokens, line.slice(i), "comment");
        break;
      }
      const slice = line.slice(i, end + blockComment[1].length);
      pushToken(tokens, slice, "comment");
      i += slice.length;
      continue;
    }

    // Identifiers / keywords / types (most common token in code)
    if (isIdentStart(code)) {
      if (lang === "shell" && code === 36) {
        RE_SHELL_VAR.lastIndex = i;
        const m = RE_SHELL_VAR.exec(line);
        if (m) {
          pushToken(tokens, m[0], "property");
          i += m[0].length;
          continue;
        }
      }
      let j = i + 1;
      while (j < len && isIdentPart(line.charCodeAt(j))) j++;
      if (j < len && (line.charCodeAt(j) === 63 || line.charCodeAt(j) === 33)) j++;
      const word = line.slice(i, j);
      if (spec.keywords.has(word)) {
        pushToken(tokens, word, "keyword");
      } else if (spec.types.has(word) || isPascalCase(word)) {
        pushToken(tokens, word, "type");
      } else {
        pushToken(tokens, word, "plain");
      }
      i = j;
      continue;
    }

    // Strings
    if ((code === 34 && hasDouble) || (code === 39 && hasSingle) || (code === 96 && hasBacktick)) {
      let j = i + 1;
      while (j < len) {
        const c = line.charCodeAt(j);
        if (c === 92 && j + 1 < len) {
          j += 2;
          continue;
        }
        if (c === code) {
          j++;
          break;
        }
        j++;
      }
      pushToken(tokens, line.slice(i, j), "string");
      i = j;
      continue;
    }

    // Numbers
    if (isAsciiDigit(code) && (i === 0 || !isWordChar(line.charCodeAt(i - 1)))) {
      RE_NUMBER.lastIndex = i;
      const m = RE_NUMBER.exec(line);
      if (m) {
        pushToken(tokens, m[0], "number");
        i += m[0].length;
        continue;
      }
    }

    // Ruby symbols (:foo)
    if (lang === "ruby" && code === 58) {
      RE_RUBY_SYM.lastIndex = i;
      const m = RE_RUBY_SYM.exec(line);
      if (m) {
        pushToken(tokens, m[0], "property");
        i += m[0].length;
        continue;
      }
    }

    // Decorators / attributes
    if ((lang === "python" || lang === "typescript") && code === 64) {
      RE_DECORATOR.lastIndex = i;
      const m = RE_DECORATOR.exec(line);
      if (m) {
        pushToken(tokens, m[0], "type");
        i += m[0].length;
        continue;
      }
    }

    pushToken(tokens, line[i]!, "plain");
    i++;
  }

  return tokens;
}

export function highlightLine(line: string, lang: Language): SyntaxToken[] {
  if (!line) return [];
  if (lang === "plain") return [{ text: line, kind: "plain" }];

  const cacheKey = `${lang}\0${line}`;
  const cached = highlightCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let result: SyntaxToken[];
  switch (lang) {
    case "json":
      result = highlightJson(line);
      break;
    case "yaml":
      result = highlightYaml(line);
      break;
    case "markdown":
      result = highlightMarkdown(line);
      break;
    case "html":
      result = highlightHtml(line);
      break;
    case "css":
      result = highlightCss(line);
      break;
    default:
      result = highlightCodeLine(line, SPECS[lang], lang);
      break;
  }

  if (highlightCache.size >= HIGHLIGHT_CACHE_MAX) {
    highlightCache.clear();
  }
  highlightCache.set(cacheKey, result);
  return result;
}
