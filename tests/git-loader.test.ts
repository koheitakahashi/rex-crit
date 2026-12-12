import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadDiffDataset } from "../src/git/loader.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

const tempDirs: string[] = [];

async function makeTempRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rex-crit-git-"));
  tempDirs.push(dir);
  git(dir, "init", "-b", "main");
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe("git diff loader", () => {
  it("handles initial repository without HEAD (staged + untracked)", async () => {
    const dir = await makeTempRepo();
    await fs.writeFile(path.join(dir, "staged.ts"), "export const a = 1;\n", "utf8");
    git(dir, "add", "staged.ts");
    await fs.writeFile(path.join(dir, "untracked.ts"), "export const b = 2;\n", "utf8");

    const ds = await loadDiffDataset({ cwd: dir, mode: "working" });
    expect(ds.branch).toBe("main");
    expect(ds.files.map((f) => f.path)).toEqual(["staged.ts", "untracked.ts"]);
    expect(ds.files.find((f) => f.path === "untracked.ts")?.status).toBe("?");
    expect(ds.totalAdditions).toBe(2);
  });

  it("loads working, staged, unstaged, branch, range, and path-filtered diffs", async () => {
    const dir = await makeTempRepo();
    await fs.mkdir(path.join(dir, "src"), { recursive: true });
    await fs.writeFile(path.join(dir, "src/a.ts"), "export const x = 1;\n", "utf8");
    await fs.writeFile(path.join(dir, "src/b.ts"), "export const y = 1;\n", "utf8");
    git(dir, "add", ".");
    git(dir, "commit", "-m", "initial");

    // Feature branch commit
    git(dir, "checkout", "-b", "feat/demo");
    await fs.writeFile(path.join(dir, "src/a.ts"), "export const x = 2;\nexport const z = 3;\n", "utf8");
    git(dir, "add", "src/a.ts");
    git(dir, "commit", "-m", "update a on branch");

    // Now make staged, unstaged, and untracked changes
    await fs.writeFile(path.join(dir, "src/b.ts"), "export const y = 20;\n", "utf8");
    git(dir, "add", "src/b.ts");
    await fs.writeFile(path.join(dir, "src/a.ts"), "export const x = 99;\nexport const z = 3;\n", "utf8");
    await fs.writeFile(path.join(dir, "notes.md"), "# Note\nhello\n", "utf8");

    const working = await loadDiffDataset({ cwd: dir, mode: "working" });
    expect(working.files.map((f) => f.path)).toEqual(["notes.md", "src/a.ts", "src/b.ts"]);

    const staged = await loadDiffDataset({ cwd: dir, mode: "staged" });
    expect(staged.files.map((f) => f.path)).toEqual(["src/b.ts"]);

    const unstaged = await loadDiffDataset({ cwd: dir, mode: "unstaged" });
    expect(unstaged.files.map((f) => f.path)).toEqual(["notes.md", "src/a.ts"]);

    const filtered = await loadDiffDataset({ cwd: dir, mode: "working", paths: ["src/a.ts"] });
    expect(filtered.files.map((f) => f.path)).toEqual(["src/a.ts"]);

    const branch = await loadDiffDataset({ cwd: dir, mode: "branch" });
    expect(branch.baseBranch).toBe("main");
    expect(branch.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(branch.totalAdditions).toBe(2);

    const range = await loadDiffDataset({ cwd: dir, mode: "range", range: "HEAD~1..HEAD" });
    expect(range.files.map((f) => f.path)).toEqual(["src/a.ts"]);
  });

  it("marks binary untracked files safely", async () => {
    const dir = await makeTempRepo();
    await fs.writeFile(path.join(dir, "image.bin"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
    const ds = await loadDiffDataset({ cwd: dir, mode: "working" });
    expect(ds.files).toHaveLength(1);
    expect(ds.files[0]!.isBinary).toBe(true);
    expect(ds.files[0]!.status).toBe("?");
  });
});
