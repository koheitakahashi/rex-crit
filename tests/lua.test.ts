import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRexBinary } from "../src/review/rex-bridge.js";

const LUA_DIR = path.resolve(import.meta.dirname, "../lua");
const BIN_PATH = path.resolve(import.meta.dirname, "../bin/rex-crit");

describe("lua/rex_crit.lua Rex configuration check", () => {
  it("loads cleanly in rex config check with 6 actions, 2 bindings, and zero diagnostics", async () => {
    const rexBin = resolveRexBinary();
    const rexAvailable = fs.existsSync(rexBin);
    if (!rexAvailable) {
      // If running in an environment without Rex installed, at least verify Lua file exists
      const src = await fsp.readFile(path.join(LUA_DIR, "rex_crit.lua"), "utf8");
      expect(src).toContain("function M.setup");
      return;
    }

    const tmpFile = path.join(os.tmpdir(), `test-rex-crit-init-${process.pid}-${Date.now()}.lua`);
    const initLua = [
      `package.path = "${LUA_DIR}/?.lua;" .. package.path`,
      `require("rex_crit").setup({`,
      `  bin = "${BIN_PATH}",`,
      `  key = "ctrl+alt+cmd+c",`,
      `  float_key = "ctrl+alt+cmd+shift+c",`,
      `  mode = "split",`,
      `  ratio = 0.55,`,
      `  view = "auto",`,
      `  theme = "dark",`,
      `})`,
      "",
    ].join("\n");

    await fsp.writeFile(tmpFile, initLua, "utf8");
    try {
      const stdout = execFileSync(rexBin, ["config", "check", "--json", tmpFile], {
        encoding: "utf8",
      });
      const report = JSON.parse(stdout) as {
        bindings: number;
        actions: Array<{ name: string }>;
        diagnostics: unknown[];
      };

      expect(report.diagnostics).toEqual([]);
      expect(report.bindings).toBe(2);
      const names = report.actions.map((a) => a.name).sort();
      expect(names).toEqual([
        "crit",
        "crit_branch",
        "crit_float",
        "crit_pick_mode",
        "crit_pr",
        "crit_staged",
      ]);

      // Verify rex.ui.pick items follow Rex 1.0.1 schema (title / subtitle / icon, not label)
      const luaSrc = await fsp.readFile(path.join(LUA_DIR, "rex_crit.lua"), "utf8");
      const pickBlock = luaSrc.slice(luaSrc.indexOf("rex.ui.pick("), luaSrc.indexOf("if choice == nil"));
      expect(pickBlock).toContain('title = "Working changes"');
      expect(pickBlock).toContain('subtitle = "git diff --cached"');
      expect(pickBlock).toContain('icon = "arrow.triangle.branch"');
      expect(pickBlock).not.toContain("label =");
    } finally {
      await fsp.rm(tmpFile, { force: true });
    }
  });
});
