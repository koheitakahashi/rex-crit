-- rex-crit: GitHub PR-like interactive TUI diff viewer & inline review extension for Rex
-- Compatible with Rex 1.0.1 Lua configuration API

local M = {}

local LABEL = "rex-crit"

local DEFAULT_OPTS = {
  bin = "rex-crit",
  key = "ctrl+alt+cmd+c",
  float_key = "ctrl+alt+cmd+shift+c",
  mode = "split", -- "split" | "float"
  direction = "horizontal", -- "horizontal" | "vertical"
  side = "after", -- "before" | "after"
  ratio = 0.55,
  bounds = { 0.04, 0.04, 0.92, 0.92 },
  view = "auto", -- "auto" | "split" | "unified"
  theme = "dark", -- "dark" | "light"
}

local function merge_opts(user_opts)
  local out = {}
  for k, v in pairs(DEFAULT_OPTS) do
    out[k] = v
  end
  if type(user_opts) == "table" then
    for k, v in pairs(user_opts) do
      out[k] = v
    end
  end
  return out
end

local function percent_decode(str)
  return (str:gsub("%%(%x%x)", function(hex)
    return string.char(tonumber(hex, 16))
  end))
end

local function normalize_pwd(raw)
  if type(raw) ~= "string" or raw == "" then
    return nil
  end
  if raw:sub(1, 7) == "file://" then
    -- Strip file://[hostname] prefix while keeping leading slash
    local path = raw:gsub("^file://[^/]*", "")
    path = percent_decode(path)
    if path ~= "" then
      return path
    end
    return nil
  end
  return raw
end

local function get_focused_pwd()
  local ok, res = pcall(rex.block.call, "com.superlogical.terminal", "pwd")
  if not ok or res == nil then
    return nil
  end
  if type(res) == "table" then
    return normalize_pwd(res.pwd)
  end
  if type(res) == "string" then
    return normalize_pwd(res)
  end
  return nil
end

local function find_crit_block_in_window(win)
  if type(win) ~= "table" then
    return nil
  end
  if type(win.layers) == "table" then
    for _, layer in ipairs(win.layers) do
      if type(layer.blocks) == "table" then
        for _, blk in ipairs(layer.blocks) do
          if blk.label == LABEL and blk.block_id then
            return blk.block_id
          end
        end
      end
    end
  end
  if type(win.blocks) == "table" then
    for _, blk in ipairs(win.blocks) do
      if blk.label == LABEL and blk.block_id then
        return blk.block_id
      end
    end
  end
  return nil
end

local function find_existing_crit_block(ctx)
  local ok, view = pcall(rex.session.view, {})
  if not ok or type(view) ~= "table" or type(view.windows) ~= "table" then
    return nil
  end

  local target_win_id = (type(ctx) == "table" and ctx.window_id) or view.active_window_id
  if target_win_id then
    for _, win in ipairs(view.windows) do
      if win.window_id == target_win_id then
        return find_crit_block_in_window(win)
      end
    end
  end

  -- Fallback: check first window if active_window_id wasn't present
  if view.windows[1] then
    return find_crit_block_in_window(view.windows[1])
  end
  return nil
end

local function close_crit_block(block_id)
  if not block_id then
    return false
  end
  local ok = pcall(function()
    rex.block(block_id):close({})
  end)
  return ok
end

local function build_command(opts, cwd, agent_block_id, extra_args)
  local cmd = { opts.bin }

  if opts.view == "split" then
    table.insert(cmd, "--split")
  elseif opts.view == "unified" then
    table.insert(cmd, "--unified")
  elseif opts.view == "auto" then
    table.insert(cmd, "--view")
    table.insert(cmd, "auto")
  end

  if opts.theme == "light" or opts.theme == "dark" then
    table.insert(cmd, "--theme")
    table.insert(cmd, opts.theme)
  end

  if cwd and cwd ~= "" then
    table.insert(cmd, "--cwd")
    table.insert(cmd, cwd)
  end

  if agent_block_id and agent_block_id ~= "" then
    table.insert(cmd, "--agent")
    table.insert(cmd, agent_block_id)
  end

  if type(extra_args) == "table" then
    for _, a in ipairs(extra_args) do
      table.insert(cmd, a)
    end
  end

  return cmd
end

local function spawn_crit(opts, ctx, mode_override, extra_args)
  local cwd = get_focused_pwd()
  local agent_block_id = type(ctx) == "table" and ctx.block_id or nil
  local cmd = build_command(opts, cwd, agent_block_id, extra_args)

  local block_opts = {
    command = cmd,
    shell = "none",
  }
  if cwd and cwd ~= "" then
    block_opts.cwd = cwd
  end

  local layout = rex.layout.block({
    flavor = "com.superlogical.terminal.shell",
    label = LABEL,
    options = block_opts,
  })

  local open_mode = mode_override or opts.mode
  if open_mode == "float" then
    rex.session.new_layer({
      bounds = opts.bounds,
      layout = layout,
      focus = true,
    })
  else
    -- ratio in session.new_split is the fraction given to the `before` side.
    -- When placing rex-crit on `after`, give `before` (1 - opts.ratio) so rex-crit gets opts.ratio.
    local before_ratio = opts.side == "after" and (1 - opts.ratio) or opts.ratio
    if before_ratio <= 0.05 or before_ratio >= 0.95 then
      before_ratio = 0.5
    end
    rex.session.new_split({
      direction = opts.direction,
      side = opts.side,
      ratio = before_ratio,
      layout = layout,
      focus = true,
    })
  end
end

local function toggle_or_open(opts, ctx, mode_override, extra_args, force_reopen)
  local existing_id = find_existing_crit_block(ctx)
  if existing_id then
    close_crit_block(existing_id)
    if not force_reopen then
      return
    end
  end
  spawn_crit(opts, ctx, mode_override, extra_args)
end

function M.setup(user_opts)
  local opts = merge_opts(user_opts)

  rex.action({
    name = "crit",
    title = "Toggle rex-crit diff review",
    description = "Open or close rex-crit inline code review pane for the current directory",
    run = function(ctx)
      toggle_or_open(opts, ctx, nil, nil, false)
    end,
  })

  rex.action({
    name = "crit_float",
    title = "Toggle rex-crit (floating)",
    description = "Open or close rex-crit in a floating layer",
    run = function(ctx)
      toggle_or_open(opts, ctx, "float", nil, false)
    end,
  })

  rex.action({
    name = "crit_branch",
    title = "rex-crit: Review branch diff",
    description = "Open rex-crit comparing current branch against its merge-base with base branch",
    run = function(ctx)
      toggle_or_open(opts, ctx, nil, { "--branch" }, true)
    end,
  })

  rex.action({
    name = "crit_staged",
    title = "rex-crit: Review staged changes",
    description = "Open rex-crit for staged git changes (git diff --cached)",
    run = function(ctx)
      toggle_or_open(opts, ctx, nil, { "--staged" }, true)
    end,
  })

  rex.action({
    name = "crit_pr",
    title = "rex-crit: Review GitHub PR",
    description = "Prompt for a GitHub PR number or URL and open it in rex-crit",
    run = function(ctx)
      local pr = rex.ui.input({
        title = "GitHub PR number or URL",
        placeholder = "e.g. 123 or https://github.com/owner/repo/pull/123",
      })
      if type(pr) == "string" then
        pr = pr:match("^%s*(.-)%s*$")
        if pr ~= "" then
          toggle_or_open(opts, ctx, nil, { "--pr", pr }, true)
        end
      end
    end,
  })

  rex.action({
    name = "crit_pick_mode",
    title = "rex-crit: Pick diff mode",
    description = "Choose a review diff source (Working / Staged / Branch / GitHub PR)",
    run = function(ctx)
      local choice = rex.ui.pick({
        title = "rex-crit — Select Diff Source",
        items = {
          {
            id = "working",
            title = "Working changes",
            subtitle = "Staged, unstaged, and untracked files",
            icon = "doc.text",
          },
          {
            id = "staged",
            title = "Staged changes",
            subtitle = "git diff --cached",
            icon = "checkmark.circle",
          },
          {
            id = "unstaged",
            title = "Unstaged changes",
            subtitle = "git diff + untracked files",
            icon = "pencil",
          },
          {
            id = "branch",
            title = "Branch vs Base",
            subtitle = "merge-base..HEAD",
            icon = "arrow.triangle.branch",
          },
          {
            id = "pr",
            title = "GitHub Pull Request",
            subtitle = "Load PR diff via gh CLI (--pr)",
            icon = "arrow.triangle.pull",
          },
        },
      })
      if choice == nil then
        return
      end
      local id = type(choice) == "string" and choice or (type(choice) == "table" and choice.id) or nil
      if not id or id == "" then
        return
      end
      if id == "working" then
        toggle_or_open(opts, ctx, nil, nil, true)
      elseif id == "staged" then
        toggle_or_open(opts, ctx, nil, { "--staged" }, true)
      elseif id == "unstaged" then
        toggle_or_open(opts, ctx, nil, { "--unstaged" }, true)
      elseif id == "branch" then
        toggle_or_open(opts, ctx, nil, { "--branch" }, true)
      elseif id == "pr" then
        local pr = rex.ui.input({
          title = "GitHub PR number or URL",
          placeholder = "e.g. 123 or https://github.com/owner/repo/pull/123",
        })
        if type(pr) == "string" then
          pr = pr:match("^%s*(.-)%s*$")
          if pr ~= "" then
            toggle_or_open(opts, ctx, nil, { "--pr", pr }, true)
          end
        end
      end
    end,
  })

  if opts.key and opts.key ~= "" then
    rex.bind(opts.key, "crit")
  end
  if opts.float_key and opts.float_key ~= "" then
    rex.bind(opts.float_key, "crit_float")
  end

  return M
end

return M
