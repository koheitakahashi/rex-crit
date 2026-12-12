import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveRexBinary } from "../src/review/rex-bridge.js";

const LUA_DIR = path.resolve(import.meta.dirname, "../lua");
const BIN_PATH = path.resolve(import.meta.dirname, "../bin/rex-crit");

function findLuaInterpreter(): string | null {
  for (const candidate of ["/opt/homebrew/bin/luajit", "/usr/local/bin/luajit", "/opt/homebrew/bin/lua", "/usr/bin/lua"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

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

  it("resolves cwd via terminal process when pwd is empty, handles reopen/close, and preserves branch cwd", async () => {
    const luaBin = findLuaInterpreter();
    if (!luaBin) {
      return;
    }

    const harness = `
package.path = "${LUA_DIR}/?.lua;" .. package.path

local actions = {}
local splits = {}
local closes = {}
local methods = {}
local pick_result = nil
local session_view = nil
local on_pick = nil

_G.rex = {
  action = function(spec) actions[spec.name] = spec end,
  bind = function() end,
  layout = {
    block = function(def) return { block = def } end,
  },
  ui = {
    pick = function()
      if on_pick then on_pick() end
      return pick_result
    end,
    input = function() return "" end,
  },
  session = {
    view = function() return session_view end,
    new_split = function(args) table.insert(splits, args) end,
    new_layer = function(args) table.insert(splits, args) end,
  },
  block = {
    call = function() return {} end,
  },
  call = function(name, args)
    if name == "block.close" then
      table.insert(closes, args)
      return { block_id = args.block_id }
    end
    if name == "block.method" then
      local by_block = methods[args.block_id]
      if by_block and by_block[args.method] ~= nil then
        return by_block[args.method]
      end
      return {}
    end
    return nil
  end,
}

local function find_flag(cmd, flag)
  for i = 1, #cmd do
    if cmd[i] == flag then return cmd[i + 1] end
  end
  return nil
end

local function has_arg(cmd, val)
  for i = 1, #cmd do
    if cmd[i] == val then return true end
  end
  return false
end

local mod = require("rex_crit")
mod.setup({ bin = "/bin/rex-crit" })

-- Case 1: pwd is empty ({}), process.foreground.cwd has repo path -> crit_branch uses repo cwd
session_view = {
  session_id = "session:1",
  active_window_id = "win:1",
  windows = {
    {
      window_id = "win:1",
      focused_block_id = "blk:agent",
      layers = {
        {
          kind = "tiled",
          blocks = {
            { block_id = "blk:agent", label = "shell" },
          },
        },
      },
    },
  },
}
methods["blk:agent"] = {
  pwd = {},
  process = {
    foreground = { name = "agy", cwd = "/Users/dev/repo-a" },
    ancestors = { { name = "zsh", cwd = "/Users/dev/repo-a" } },
  },
}

actions.crit_branch.run({ session_id = "session:1", block_id = "blk:agent" })
assert(#splits == 1, "expected 1 split")
local s1 = splits[1]
assert(s1.layout.block.options.cwd == "/Users/dev/repo-a", "block cwd mismatch: " .. tostring(s1.layout.block.options.cwd))
assert(find_flag(s1.layout.block.options.command, "--cwd") == "/Users/dev/repo-a", "--cwd mismatch")
assert(find_flag(s1.layout.block.options.command, "--agent") == "blk:agent", "--agent mismatch")
assert(find_flag(s1.layout.block.options.command, "--session") == "session:1", "--session mismatch")
assert(has_arg(s1.layout.block.options.command, "--branch"), "expected --branch")
assert(s1.anchor_id == "blk:agent", "expected anchor_id blk:agent")

-- Case 2: Reopen crit_branch while focused on existing rex-crit block
-- Should close existing rex-crit via block.close, preserve repo cwd and agent block (NOT pass closed crit block as --agent)
session_view.windows[1].focused_block_id = "blk:crit"
table.insert(session_view.windows[1].layers[1].blocks, { block_id = "blk:crit", label = "rex-crit" })
methods["blk:crit"] = {
  pwd = {},
  process = { child = { name = "node", cwd = "/Users/dev/repo-a" } },
}

actions.crit_branch.run({ session_id = "session:1", block_id = "blk:crit" })
assert(#closes == 1, "expected 1 block.close call")
assert(closes[1].block_id == "blk:crit", "expected blk:crit closed")
assert(closes[1].session_id == "session:1", "expected session_id on block.close")
assert(#splits == 2, "expected 2nd split")
local s2 = splits[2]
assert(s2.layout.block.options.cwd == "/Users/dev/repo-a", "reopen cwd mismatch")
assert(find_flag(s2.layout.block.options.command, "--agent") == "blk:agent", "reopen agent mismatch")
assert(s2.anchor_id == "blk:agent", "reopen anchor mismatch")

-- Case 3: Ancestor fallback + file:// pwd fallback
session_view = {
  session_id = "session:2",
  active_window_id = "win:2",
  windows = {
    {
      window_id = "win:2",
      focused_block_id = "blk:sudo",
      layers = {
        { kind = "tiled", blocks = { { block_id = "blk:sudo", label = "shell" } } },
      },
    },
  },
}
methods["blk:sudo"] = {
  pwd = {},
  process = {
    foreground = { name = "sudo" },
    ancestors = { { name = "zsh", cwd = "/Users/dev/worktree-1/" } },
  },
}
actions.crit_branch.run({ session_id = "session:2", block_id = "blk:sudo" })
local s3 = splits[3]
assert(s3.layout.block.options.cwd == "/Users/dev/worktree-1", "ancestor cwd mismatch: " .. tostring(s3.layout.block.options.cwd))

-- Case 4: Focused on auxiliary block (rex-kanban-sidebar with no cwd) -> picks non-$HOME sibling repo
local home = os.getenv("HOME") or "/Users/home"
session_view = {
  session_id = "session:3",
  active_window_id = "win:3",
  windows = {
    {
      window_id = "win:3",
      focused_block_id = "blk:sidebar",
      layers = {
        {
          kind = "tiled",
          blocks = {
            { block_id = "blk:sidebar", label = "rex-kanban-sidebar" },
            { block_id = "blk:home", label = "shell" },
            { block_id = "blk:repo", label = "shell" },
          },
        },
      },
    },
  },
}
methods["blk:sidebar"] = { pwd = {}, process = { foreground = { name = "login" } } }
methods["blk:home"] = { pwd = {}, process = { foreground = { name = "zsh", cwd = home } } }
methods["blk:repo"] = { pwd = {}, process = { foreground = { name = "agy", cwd = "/Users/dev/cepage" } } }

actions.crit_branch.run({ session_id = "session:3", block_id = "blk:sidebar" })
local s4 = splits[4]
assert(s4.layout.block.options.cwd == "/Users/dev/cepage", "sidebar fallback cwd mismatch: " .. tostring(s4.layout.block.options.cwd))
assert(find_flag(s4.layout.block.options.command, "--agent") == "blk:repo", "sidebar fallback agent mismatch")

-- Case 5: crit_pick_mode resolves cwd BEFORE rex.ui.pick modal runs
session_view = {
  session_id = "session:4",
  active_window_id = "win:4",
  windows = {
    {
      window_id = "win:4",
      focused_block_id = "blk:pick",
      layers = {
        { kind = "tiled", blocks = { { block_id = "blk:pick", label = "shell" } } },
      },
    },
  },
}
methods["blk:pick"] = {
  pwd = { pwd = "file://localhost/Users/dev/my%20repo/" },
  process = {},
}
pick_result = "branch"
on_pick = function()
  -- Even if focus changes during picker, pre-resolved target must be used
  methods["blk:pick"] = { pwd = {}, process = {} }
end
actions.crit_pick_mode.run({ session_id = "session:4", block_id = "blk:pick" })
local s5 = splits[5]
assert(s5.layout.block.options.cwd == "/Users/dev/my repo", "pick_mode cwd mismatch: " .. tostring(s5.layout.block.options.cwd))
assert(has_arg(s5.layout.block.options.command, "--branch"), "pick_mode expected --branch")

print("LUA_BEHAVIOR_OK")
`;

    const tmpScript = path.join(os.tmpdir(), `test-rex-crit-behavior-${process.pid}-${Date.now()}.lua`);
    await fsp.writeFile(tmpScript, harness, "utf8");
    try {
      const out = execFileSync(luaBin, [tmpScript], { encoding: "utf8" });
      expect(out.trim()).toBe("LUA_BEHAVIOR_OK");
    } finally {
      await fsp.rm(tmpScript, { force: true });
    }
  });
});
