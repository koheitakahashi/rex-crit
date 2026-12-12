import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execCommand } from "../git/exec.js";

export interface DispatchResult {
  ok: boolean;
  method: "rex" | "clipboard" | "none";
  message: string;
}

export function resolveRexBinary(): string {
  if (process.env.REX_BIN && fs.existsSync(process.env.REX_BIN)) {
    return process.env.REX_BIN;
  }
  const macAppBin = path.join(
    os.homedir(),
    "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex",
  );
  if (fs.existsSync(macAppBin)) {
    return macAppBin;
  }
  return "rex";
}

export async function copyToClipboard(text: string): Promise<{ ok: boolean; error?: string }> {
  const candidates: Array<[string, string[]]> =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : [
          ["wl-copy", []],
          ["xclip", ["-selection", "clipboard"]],
          ["xsel", ["--clipboard", "--input"]],
        ];

  for (const [cmd, args] of candidates) {
    const res = await execCommand(cmd, args, { input: text, timeoutMs: 5000 });
    if (res.exitCode === 0) {
      return { ok: true };
    }
  }
  return { ok: false, error: "Clipboard utility (pbcopy/wl-copy/xclip) unavailable" };
}

/**
 * Paste review text directly into a Rex agent block using `rex api call block.event`.
 * Passes `-s <sessionOrBlockId>` so Rex resolves the owning session automatically.
 */
export async function sendToRexAgent(
  blockId: string,
  text: string,
  sessionId?: string,
): Promise<{ ok: boolean; error?: string }> {
  const rexBin = resolveRexBinary();
  const payload: Record<string, unknown> = {
    block_id: blockId,
    event: {
      type: "paste",
      payload: { text },
    },
  };
  if (sessionId) {
    payload.session_id = sessionId;
  }

  const args = ["api", "call", "-s", sessionId || blockId, "block.event", JSON.stringify(payload)];
  const res = await execCommand(rexBin, args, { timeoutMs: 10_000 });
  if (res.exitCode !== 0) {
    return {
      ok: false,
      error: res.stderr.trim() || res.stdout.trim() || `rex exited with code ${res.exitCode}`,
    };
  }
  return { ok: true };
}

export async function dispatchReviewToAgent(
  markdown: string,
  options: { agentBlockId?: string; sessionId?: string } = {},
): Promise<DispatchResult> {
  if (options.agentBlockId) {
    const sent = await sendToRexAgent(options.agentBlockId, markdown, options.sessionId);
    if (sent.ok) {
      return {
        ok: true,
        method: "rex",
        message: `Sent review to Rex agent pane (${options.agentBlockId})`,
      };
    }
    // Fallback to clipboard so the user never loses their review
    const clip = await copyToClipboard(markdown);
    if (clip.ok) {
      return {
        ok: true,
        method: "clipboard",
        message: `Rex send failed (${sent.error}); copied to clipboard instead`,
      };
    }
    return {
      ok: false,
      method: "none",
      message: `Failed to send to Rex (${sent.error}) and clipboard unavailable`,
    };
  }

  const clip = await copyToClipboard(markdown);
  if (clip.ok) {
    return {
      ok: true,
      method: "clipboard",
      message: "Copied structured review Markdown to clipboard (pbcopy)",
    };
  }
  return {
    ok: false,
    method: "none",
    message: clip.error || "Failed to copy to clipboard",
  };
}
