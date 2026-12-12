import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/cli.js";
import { stripAnsi } from "../src/tui/width.js";

const BIN_PATH = path.resolve(import.meta.dirname, "../bin/rex-crit");
const tempDirs: string[] = [];

function runBin(args: string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync(BIN_PATH, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("rex-crit CLI wrapper & subcommands", () => {
  it("prints help and version via bin/rex-crit", () => {
    const help = runBin(["--help"]);
    expect(help).toContain("rex-crit");
    expect(help).toContain("--agent");
    expect(help).toContain("comments");

    const ver = runBin(["--version"]);
    expect(ver.trim()).toMatch(/^rex-crit \d+\.\d+\.\d+$/);
  });

  it("supports comment, comments (--json/--markdown/--crit), render, setup --print, and clear", async () => {
    const tmpRepo = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-cli-repo-"));
    const tmpStore = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-cli-store-"));
    tempDirs.push(tmpRepo, tmpStore);

    execFileSync("git", ["init", "-b", "main"], { cwd: tmpRepo });
    await fs.writeFile(path.join(tmpRepo, "demo.ts"), "export const v = 1;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: tmpRepo });
    execFileSync("git", ["commit", "-m", "init"], {
      cwd: tmpRepo,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "t@e.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "t@e.com",
      },
    });
    await fs.writeFile(path.join(tmpRepo, "demo.ts"), "export const v = 2;\n", "utf8");

    const env = { REX_CRIT_DIR: tmpStore };

    const addOut = runBin(["comment", "demo.ts:1", "数値の意味をコメントで書いてください", "--cwd", tmpRepo], env);
    expect(addOut).toContain("Added comment");

    const jsonOut = JSON.parse(runBin(["comments", "--json", "--cwd", tmpRepo], env)) as {
      comments: Array<{ file: string; body: string }>;
    };
    expect(jsonOut.comments).toHaveLength(1);
    expect(jsonOut.comments[0]!.body).toContain("数値の意味");

    const mdOut = runBin(["comments", "--markdown", "--cwd", tmpRepo], env);
    expect(mdOut).toContain("### `demo.ts:L1`");

    const critOut = JSON.parse(runBin(["comments", "--crit", "--cwd", tmpRepo], env)) as {
      source: string;
      files: Record<string, { comments: unknown[] }>;
    };
    expect(critOut.source).toBe("rex-crit");
    expect(critOut.files["demo.ts"]?.comments).toHaveLength(1);

    const rendered = runBin(["render", "--width", "120", "--height", "24", "--split", "--cwd", tmpRepo], env);
    const plain = stripAnsi(rendered);
    expect(plain).toContain("demo.ts");
    expect(plain).toContain("[SPLIT]");
    expect(plain).toContain("数値の意味");

    const setupOut = runBin(["setup", "--print"], env);
    expect(setupOut).toContain('require("rex_crit").setup');

    const clearOut = runBin(["clear", "--cwd", tmpRepo], env);
    expect(clearOut).toContain("Cleared rex-crit review state");
  });

  it("recognizes subcommands placed after flags (e.g. --range HEAD~1..HEAD render --split)", async () => {
    const parsedRender = parseCliArgs(["--range", "HEAD~1..HEAD", "render", "--split", "--width", "110"]);
    expect(parsedRender.subcommand).toBe("render");
    expect(parsedRender.mode).toBe("range");
    expect(parsedRender.range).toBe("HEAD~1..HEAD");
    expect(parsedRender.view).toBe("split");
    expect(parsedRender.width).toBe(110);
    expect(parsedRender.positionals).toEqual([]);

    const parsedComments = parseCliArgs(["--cwd", "/tmp/x", "comments", "--json"]);
    expect(parsedComments.subcommand).toBe("comments");
    expect(parsedComments.cwd).toBe("/tmp/x");
    expect(parsedComments.json).toBe(true);

    // After `--`, a token matching a subcommand name remains a file path positional
    const parsedLiteral = parseCliArgs(["--", "render"]);
    expect(parsedLiteral.subcommand).toBe("tui");
    expect(parsedLiteral.positionals).toEqual(["render"]);

    // End-to-end execution via bin/rex-crit
    const tmpRepo = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-cli-order-"));
    const tmpStore = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-cli-order-store-"));
    tempDirs.push(tmpRepo, tmpStore);

    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "t@e.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "t@e.com",
    };
    execFileSync("git", ["init", "-b", "main"], { cwd: tmpRepo });
    await fs.writeFile(path.join(tmpRepo, "app.ts"), "export const n = 1;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: tmpRepo });
    execFileSync("git", ["commit", "-m", "c1"], { cwd: tmpRepo, env: gitEnv });
    await fs.writeFile(path.join(tmpRepo, "app.ts"), "export const n = 2;\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: tmpRepo });
    execFileSync("git", ["commit", "-m", "c2"], { cwd: tmpRepo, env: gitEnv });

    const rendered = runBin(
      ["--cwd", tmpRepo, "--range", "HEAD~1..HEAD", "render", "--split", "--width", "120", "--height", "20"],
      { REX_CRIT_DIR: tmpStore },
    );
    const plain = stripAnsi(rendered);
    expect(plain).toContain("range HEAD~1..HEAD");
    expect(plain).toContain("[SPLIT]");
    expect(plain).toContain("app.ts");
  });
});
