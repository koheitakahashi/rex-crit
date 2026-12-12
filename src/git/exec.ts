import { execFile } from "node:child_process";

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  timeoutMs?: number;
  maxBuffer?: number;
}

const DEFAULT_EXTRA_PATHS = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
];

export function buildAugmentedEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const basePath = process.env.PATH ?? "";
  const parts = basePath.split(":").filter(Boolean);
  for (const dir of DEFAULT_EXTRA_PATHS) {
    if (!parts.includes(dir)) parts.push(dir);
  }
  return {
    ...process.env,
    PATH: parts.join(":"),
    ...extra,
  };
}

export function execCommand(
  command: string,
  args: string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: buildAugmentedEnv(options.env),
        timeout: options.timeoutMs ?? 30_000,
        maxBuffer: options.maxBuffer ?? 50 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout: stdout ?? "", stderr: stderr ?? "", exitCode: 0 });
          return;
        }
        const code =
          typeof (error as NodeJS.ErrnoException & { code?: number | string }).code === "number"
            ? Number((error as unknown as { code: number }).code)
            : 1;
        resolve({
          stdout: stdout ?? "",
          stderr: stderr || error.message,
          exitCode: code,
        });
      },
    );

    if (child.stdin) {
      if (options.input !== undefined) {
        child.stdin.write(options.input);
      }
      child.stdin.end();
    }
  });
}
