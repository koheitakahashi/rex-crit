---
name: rex-crit
description: Inspect inline code review comments created with rex-crit, add agent replies or comments headlessly, and open a Rex diff review pane for the user. Use when the user asks to check rex-crit comments, address review feedback from rex-crit, or open a diff review pane in Rex.
---

# rex-crit Agent Workflow

`rex-crit` stores per-repository inline review comments and viewed-file state in `~/.rex-crit/reviews/<repo-id>.json` without dirtying the git working tree.

## Reading Review Comments

When the user asks you to address their `rex-crit` review comments (or pastes a review block from `rex-crit`):

```sh
# Structured Markdown (unresolved comments only)
rex-crit comments --markdown

# Machine-readable JSON
rex-crit comments --json

# Include resolved comments too
rex-crit comments --json --all

# Export in crit-compatible JSON format
rex-crit comments --crit
```

## Adding Comments or Replies Headlessly

```sh
# Add an inline comment on a single line or line range
rex-crit comment src/auth.ts:42 "Check null token case"
rex-crit comment src/auth.ts:42-50 "Consider extracting helper"

# Add a file-level comment
rex-crit comment src/auth.ts "Overall structure looks clean"

# Reply to an existing comment ID
rex-crit comment --reply-to c_ab12cd34 "Fixed in the latest edit by adding a guard clause."
```

## Opening rex-crit in a Rex Split Pane

If you are running inside Rex (`$REX_BLOCK` is set) and the user asks you to show the diff for review:

```sh
rex split -b "$REX_BLOCK" --split=right -- rex-crit --cwd "$(pwd)" --agent "$REX_BLOCK"
```

When the user finishes reviewing and presses `S` (or `Ctrl+s`) in `rex-crit`, their unresolved comments are pasted directly back into your Rex pane with file paths, line ranges, code snippets, and comment bodies.

## Clearing Review State

After all feedback has been resolved and committed:

```sh
rex-crit clear
```
