import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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
});
