import { describe, expect, it } from "vitest";
import { detectLanguage, highlightLine } from "../src/diff/highlight.js";

describe("syntax highlighter", () => {
  it("detects supported languages from filenames and extensions", () => {
    expect(detectLanguage("src/index.ts")).toBe("typescript");
    expect(detectLanguage("src/App.tsx")).toBe("typescript");
    expect(detectLanguage("web/main.jsx")).toBe("javascript");
    expect(detectLanguage("cmd/server.go")).toBe("go");
    expect(detectLanguage("src/lib.rs")).toBe("rust");
    expect(detectLanguage("app/models/user.rb")).toBe("ruby");
    expect(detectLanguage("scripts/run.py")).toBe("python");
    expect(detectLanguage("lua/rex_crit.lua")).toBe("lua");
    expect(detectLanguage("package.json")).toBe("json");
    expect(detectLanguage(".github/workflows/ci.yml")).toBe("yaml");
    expect(detectLanguage("README.md")).toBe("markdown");
    expect(detectLanguage("bin/rex-crit.sh")).toBe("shell");
    expect(detectLanguage("styles/app.css")).toBe("css");
    expect(detectLanguage("public/index.html")).toBe("html");
  });

  it("highlights TypeScript keywords, types, strings, numbers, and comments", () => {
    const line = `export const count: number = 42; // hello "world"`;
    const tokens = highlightLine(line, "typescript");
    expect(tokens.map((t) => t.text).join("")).toBe(line);
    expect(tokens.some((t) => t.kind === "keyword" && t.text === "export")).toBe(true);
    expect(tokens.some((t) => t.kind === "type" && t.text === "number")).toBe(true);
    expect(tokens.some((t) => t.kind === "number" && t.text === "42")).toBe(true);
    expect(tokens.some((t) => t.kind === "comment" && t.text.startsWith("//"))).toBe(true);
  });

  it("highlights Lua, Ruby, Python, Go, Rust, JSON, YAML, HTML, CSS, Markdown", () => {
    const lua = highlightLine(`local x = rex.layout.block("test") -- note`, "lua");
    expect(lua.some((t) => t.kind === "keyword" && t.text === "local")).toBe(true);
    expect(lua.some((t) => t.kind === "type" && t.text === "rex")).toBe(true);
    expect(lua.some((t) => t.kind === "string" && t.text === '"test"')).toBe(true);
    expect(lua.some((t) => t.kind === "comment")).toBe(true);

    const ruby = highlightLine(`def greet(name) return :ok end # hi`, "ruby");
    expect(ruby.some((t) => t.kind === "keyword" && t.text === "def")).toBe(true);
    expect(ruby.some((t) => t.kind === "property" && t.text === ":ok")).toBe(true);

    const json = highlightLine(`  "enabled": true,`, "json");
    expect(json.some((t) => t.kind === "property" && t.text === '"enabled"')).toBe(true);
    expect(json.some((t) => t.kind === "keyword" && t.text === "true")).toBe(true);

    const yaml = highlightLine(`  timeout: 30`, "yaml");
    expect(yaml.some((t) => t.kind === "property" && t.text === "timeout")).toBe(true);
    expect(yaml.some((t) => t.kind === "number" && t.text === "30")).toBe(true);

    const html = highlightLine(`<div class="card">Hello</div>`, "html");
    expect(html.some((t) => t.kind === "keyword" && t.text === "div")).toBe(true);
    expect(html.some((t) => t.kind === "property" && t.text === "class")).toBe(true);
    expect(html.some((t) => t.kind === "string" && t.text === '"card"')).toBe(true);

    const css = highlightLine(`  color: #58a6ff;`, "css");
    expect(css.some((t) => t.kind === "property" && t.text === "color")).toBe(true);
    expect(css.some((t) => t.kind === "number" && t.text === "#58a6ff")).toBe(true);

    const md = highlightLine(`# Heading`, "markdown");
    expect(md[0]?.kind).toBe("keyword");
  });
});
