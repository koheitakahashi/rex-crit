-- rex-crit: GitHub PR-like interactive TUI diff viewer & inline review extension for Rex
-- Compatible with Rex 1.0.1 Lua configuration API

local M = {}

local LABEL = "rex-crit"
local HOME = os.getenv("HOME") or ""

local AUX_BLOCK_LABELS = {
  ["rex-crit"] = true,
  ["rex-kanban"] = true,
  ["rex-kanban-sidebar"] = true,
  ["rex-mashima"] = true,
}

-- Remember the last resolved repo cwd / agent pane per window so reopening
-- rex-crit (e.g. switching to branch mode while focused on rex-crit) preserves them.
local last_target_by_window = {}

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
  local path = raw
  if path:sub(1, 7) == "file://" then
    -- Strip file://[hostname] prefix while keeping leading slash
    path = path:gsub("^file://[^/]*", "")
    path = percent_decode(path)
    if path == "" then
      return nil
    end
  end
  if #path > 1 then
    path = path:gsub("/+$", "")
  end
  if path == "" then
    return nil
  end
  return path
end

local function is_home_dir(path)
  if type(path) ~= "string" or path == "" or HOME == "" then
    return false
  end
  local norm_home = normalize_pwd(HOME)
  return norm_home ~= nil and normalize_pwd(path) == norm_home
end

local function extract_cwd_from_process(proc)
  if type(proc) ~= "table" then
    return nil
  end
  if type(proc.foreground) == "table" then
    local cwd = normalize_pwd(proc.foreground.cwd)
    if cwd then
      return cwd
    end
  end
  if type(proc.ancestors) == "table" then
    for _, anc in ipairs(proc.ancestors) do
      if type(anc) == "table" then
        local cwd = normalize_pwd(anc.cwd)
        if cwd then
          return cwd
        end
      end
    end
  end
  if type(proc.child) == "table" then
    local cwd = normalize_pwd(proc.child.cwd)
    if cwd then
      return cwd
    end
  end
  return nil
end

local function extract_cwd_from_pwd(res)
  if type(res) == "table" then
    return normalize_pwd(res.pwd or res.path or res.cwd or res.dir or res.url)
  end
  if type(res) == "string" then
    return normalize_pwd(res)
  end
  return nil
end

local function call_terminal_method(session_id, block_id, method, allow_focused_fallback)
  if type(session_id) == "string" and session_id ~= "" and type(block_id) == "string" and block_id ~= "" then
    if type(rex.call) == "function" then
      local ok, res = pcall(rex.call, "block.method", {
        session_id = session_id,
        block_id = block_id,
        method = method,
      })
      if ok and res ~= nil then
        return res
      end
      if not allow_focused_fallback then
        return nil
      end
    end
  end
  if allow_focused_fallback and rex.block and type(rex.block.call) == "function" then
    local ok, res = pcall(rex.block.call, "com.superlogical.terminal", method)
    if ok and res ~= nil then
      return res
    end
  end
  return nil
end

-- Resolve a terminal block's actual working directory.
-- Prefer `process` (live OS cwd of foreground/ancestor/child processes) because
-- `pwd` only returns OSC 7 reports, which are empty in shells/TUIs without OSC 7.
local function get_block_cwd(session_id, block_id, allow_focused_fallback)
  local proc = call_terminal_method(session_id, block_id, "process", allow_focused_fallback)
  local proc_cwd = extract_cwd_from_process(proc)
  if proc_cwd then
    return proc_cwd
  end
  local pwd = call_terminal_method(session_id, block_id, "pwd", allow_focused_fallback)
  return extract_cwd_from_pwd(pwd)
end

local function collect_window_blocks(win)
  local out = {}
  if type(win) ~= "table" then
    return out
  end
  local seen = {}
  if type(win.layers) == "table" then
    for _, layer in ipairs(win.layers) do
      if type(layer.blocks) == "table" then
        for _, blk in ipairs(layer.blocks) do
          if type(blk) == "table" and type(blk.block_id) == "string" and not seen[blk.block_id] then
            seen[blk.block_id] = true
            table.insert(out, {
              block_id = blk.block_id,
              label = blk.label,
              kind = layer.kind,
            })
          end
        end
      end
    end
  end
  if type(win.blocks) == "table" then
    for _, blk in ipairs(win.blocks) do
      if type(blk) == "table" and type(blk.block_id) == "string" and not seen[blk.block_id] then
        seen[blk.block_id] = true
        table.insert(out, {
          block_id = blk.block_id,
          label = blk.label,
          kind = "tiled",
        })
      end
    end
  end
  return out
end

local function window_contains_block(win, block_id)
  if type(block_id) ~= "string" or block_id == "" then
    return false
  end
  for _, blk in ipairs(collect_window_blocks(win)) do
    if blk.block_id == block_id then
      return true
    end
  end
  return false
end

local function get_target_window_and_session(ctx)
  local view_args = {}
  if type(ctx) == "table" and type(ctx.session_id) == "string" and ctx.session_id ~= "" then
    view_args.session_id = ctx.session_id
  end
  local ok, view = pcall(rex.session.view, view_args)
  if not ok or type(view) ~= "table" then
    local fallback_sid = (type(ctx) == "table" and ctx.session_id) or rex.session_id
    return nil, fallback_sid
  end

  local session_id = (type(ctx) == "table" and type(ctx.session_id) == "string" and ctx.session_id ~= "" and ctx.session_id)
    or (type(view.session_id) == "string" and view.session_id ~= "" and view.session_id)
    or rex.session_id

  if type(view.windows) ~= "table" then
    return nil, session_id
  end

  -- 1. Prefer the window that actually contains ctx.block_id
  local ctx_block_id = type(ctx) == "table" and ctx.block_id or nil
  if type(ctx_block_id) == "string" and ctx_block_id ~= "" then
    for _, win in ipairs(view.windows) do
      if window_contains_block(win, ctx_block_id) then
        return win, session_id
      end
    end
  end

  -- 2. Otherwise match ctx.window_id or view.active_window_id
  local target_win_id = (type(ctx) == "table" and ctx.window_id) or view.active_window_id
  if target_win_id then
    for _, win in ipairs(view.windows) do
      if win.window_id == target_win_id then
        return win, session_id
      end
    end
  end

  -- 3. Fallback to first window
  return view.windows[1], session_id
end

local function resolve_launch_context(ctx)
  local win, session_id = get_target_window_and_session(ctx)
  local win_id = type(win) == "table" and win.window_id or (type(ctx) == "table" and ctx.window_id) or nil
  local blocks = collect_window_blocks(win)
  local blocks_by_id = {}
  local existing_id = nil

  for _, blk in ipairs(blocks) do
    blocks_by_id[blk.block_id] = blk
    if not existing_id and blk.label == LABEL then
      existing_id = blk.block_id
    end
  end

  local focused_id = (type(ctx) == "table" and type(ctx.block_id) == "string" and ctx.block_id ~= "" and ctx.block_id)
    or (type(win) == "table" and win.focused_block_id)
    or (type(rex.block_id) == "string" and rex.block_id ~= "" and rex.block_id)
    or nil

  local focused_blk = focused_id and blocks_by_id[focused_id] or nil
  local focused_is_crit = (focused_id ~= nil and focused_id == existing_id)
    or (focused_blk ~= nil and focused_blk.label == LABEL)
  local focused_is_aux = focused_is_crit or (focused_blk ~= nil and AUX_BLOCK_LABELS[focused_blk.label] == true)

  local cached = win_id and last_target_by_window[win_id] or nil
  local cwd = nil
  local agent_block_id = nil
  local anchor_block_id = nil

  -- 1. If focused block is a normal terminal/agent pane, use its live process cwd directly
  if focused_id and not focused_is_aux then
    cwd = get_block_cwd(session_id, focused_id, true)
    agent_block_id = focused_id
    if not focused_blk or focused_blk.kind == "tiled" then
      anchor_block_id = focused_id
    end
  end

  -- 2. If focused on rex-crit itself, preserve its cwd (or cached window cwd) before closing it
  if not cwd and focused_is_crit and focused_id then
    cwd = get_block_cwd(session_id, focused_id, true)
  end
  if not cwd and cached and cached.cwd then
    cwd = cached.cwd
  end

  -- 3. Fallback: scan non-auxiliary blocks in the same window (preferring a non-$HOME repo cwd)
  local fallback_home_cwd = nil
  local fallback_agent = nil
  local fallback_anchor = nil

  for _, blk in ipairs(blocks) do
    if blk.block_id ~= existing_id and not AUX_BLOCK_LABELS[blk.label] then
      if not fallback_agent then
        fallback_agent = blk.block_id
      end
      if not fallback_anchor and blk.kind == "tiled" then
        fallback_anchor = blk.block_id
      end
      if not cwd then
        local cand_cwd = get_block_cwd(session_id, blk.block_id, false)
        if cand_cwd then
          if not is_home_dir(cand_cwd) then
            cwd = cand_cwd
            if not agent_block_id then
              agent_block_id = blk.block_id
            end
            if not anchor_block_id and blk.kind == "tiled" then
              anchor_block_id = blk.block_id
            end
          elseif not fallback_home_cwd then
            fallback_home_cwd = cand_cwd
          end
        end
      end
    end
  end

  if not cwd then
    cwd = fallback_home_cwd
  end

  -- 4. Last-resort direct call on focused terminal if session.view had no blocks
  if not cwd and not focused_id then
    cwd = get_block_cwd(nil, nil, true)
  end

  -- Preserve previous agent block when reopening from rex-crit / sidebar
  if not agent_block_id and cached and cached.agent_block_id and cached.agent_block_id ~= existing_id then
    local cached_blk = blocks_by_id[cached.agent_block_id]
    if cached_blk then
      agent_block_id = cached.agent_block_id
      if not anchor_block_id and cached_blk.kind == "tiled" then
        anchor_block_id = cached.agent_block_id
      end
    end
  end
  if not agent_block_id then
    agent_block_id = fallback_agent
  end
  if not anchor_block_id then
    anchor_block_id = fallback_anchor
  end

  if win_id and (cwd or agent_block_id) then
    last_target_by_window[win_id] = {
      cwd = cwd or (cached and cached.cwd) or nil,
      agent_block_id = agent_block_id or (cached and cached.agent_block_id) or nil,
    }
  end

  return {
    session_id = session_id,
    window_id = win_id,
    existing_id = existing_id,
    cwd = cwd,
    agent_block_id = agent_block_id,
    anchor_block_id = anchor_block_id,
  }
end

local function close_crit_block(block_id, session_id)
  if not block_id then
    return false
  end
  local args = { block_id = block_id }
  if type(session_id) == "string" and session_id ~= "" then
    args.session_id = session_id
  end
  if type(rex.call) == "function" then
    local ok, res = pcall(rex.call, "block.close", args)
    if ok and res ~= nil then
      return true
    end
  end
  return false
end

local function build_command(opts, cwd, agent_block_id, session_id, extra_args)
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

  if session_id and session_id ~= "" then
    table.insert(cmd, "--session")
    table.insert(cmd, session_id)
  end

  if type(extra_args) == "table" then
    for _, a in ipairs(extra_args) do
      table.insert(cmd, a)
    end
  end

  return cmd
end

local function spawn_crit(opts, target, mode_override, extra_args)
  local cwd = target and target.cwd or nil
  local agent_block_id = target and target.agent_block_id or nil
  local session_id = target and target.session_id or nil
  local cmd = build_command(opts, cwd, agent_block_id, session_id, extra_args)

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
    local layer_args = {
      bounds = opts.bounds,
      layout = layout,
      focus = true,
    }
    if target and type(target.window_id) == "string" and target.window_id ~= "" then
      layer_args.window_id = target.window_id
    end
    rex.session.new_layer(layer_args)
  else
    -- ratio in session.new_split is the fraction given to the `before` side.
    -- When placing rex-crit on `after`, give `before` (1 - opts.ratio) so rex-crit gets opts.ratio.
    local before_ratio = opts.side == "after" and (1 - opts.ratio) or opts.ratio
    if before_ratio <= 0.05 or before_ratio >= 0.95 then
      before_ratio = 0.5
    end
    local split_args = {
      direction = opts.direction,
      side = opts.side,
      ratio = before_ratio,
      layout = layout,
      focus = true,
    }
    if target and type(target.anchor_block_id) == "string" and target.anchor_block_id ~= "" and target.anchor_block_id ~= target.existing_id then
      split_args.anchor_id = target.anchor_block_id
    elseif target and type(target.window_id) == "string" and target.window_id ~= "" then
      split_args.window_id = target.window_id
    end
    rex.session.new_split(split_args)
  end
end

local function toggle_or_open(opts, ctx, mode_override, extra_args, force_reopen, pre_resolved_target)
  local target = pre_resolved_target or resolve_launch_context(ctx)
  if target.existing_id then
    close_crit_block(target.existing_id, target.session_id)
    if not force_reopen then
      return
    end
  end
  spawn_crit(opts, target, mode_override, extra_args)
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
      local target = resolve_launch_context(ctx)
      local pr = rex.ui.input({
        title = "GitHub PR number or URL",
        placeholder = "e.g. 123 or https://github.com/owner/repo/pull/123",
      })
      if type(pr) == "string" then
        pr = pr:match("^%s*(.-)%s*$")
        if pr ~= "" then
          toggle_or_open(opts, ctx, nil, { "--pr", pr }, true, target)
        end
      end
    end,
  })

  rex.action({
    name = "crit_pick_mode",
    title = "rex-crit: Pick diff mode",
    description = "Choose a review diff source (Working / Staged / Branch / GitHub PR)",
    run = function(ctx)
      local target = resolve_launch_context(ctx)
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
        toggle_or_open(opts, ctx, nil, nil, true, target)
      elseif id == "staged" then
        toggle_or_open(opts, ctx, nil, { "--staged" }, true, target)
      elseif id == "unstaged" then
        toggle_or_open(opts, ctx, nil, { "--unstaged" }, true, target)
      elseif id == "branch" then
        toggle_or_open(opts, ctx, nil, { "--branch" }, true, target)
      elseif id == "pr" then
        local pr = rex.ui.input({
          title = "GitHub PR number or URL",
          placeholder = "e.g. 123 or https://github.com/owner/repo/pull/123",
        })
        if type(pr) == "string" then
          pr = pr:match("^%s*(.-)%s*$")
          if pr ~= "" then
            toggle_or_open(opts, ctx, nil, { "--pr", pr }, true, target)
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
