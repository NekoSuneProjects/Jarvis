import { runProcess } from "../utils/process.js";

/**
 * Runs a Windows PowerShell script. Values go in through environment
 * variables ($env:JARVIS_*) and never into the script text, so nothing a user
 * or the AI says can turn into code.
 */
export async function powershell(
  script: string,
  options: { env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<string> {
  if (process.platform !== "win32") throw new Error("This needs Windows");
  const result = await runProcess(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `$ErrorActionPreference='Stop'; ${script}`,
    ],
    { env: options.env, timeoutMs: options.timeoutMs ?? 30000 },
  );
  if (result.code !== 0) {
    const message = result.stderr
      .split(/\r?\n/)
      .filter(
        (line) =>
          line.trim() &&
          !/^\s*(At line|\+|CategoryInfo|FullyQualifiedErrorId)/.test(line),
      )
      .join(" ")
      .trim();
    throw new Error(
      friendly(
        message ||
          result.stdout.trim() ||
          `PowerShell exited with ${result.code}`,
      ),
    );
  }
  return result.stdout.trim();
}

/** ConvertTo-Json gives an object for one result and an array for many. */
export async function powershellJson<T>(
  script: string,
  options: { env?: Record<string, string>; timeoutMs?: number } = {},
): Promise<T[]> {
  const out = await powershell(
    `${script} | ConvertTo-Json -Compress -Depth 4`,
    options,
  );
  if (!out) return [];
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function friendly(message: string): string {
  if (
    /access is denied|cannot open .* service|requires elevation|administrator/i.test(
      message,
    )
  ) {
    return `${message} (this needs Jarvis to run as administrator)`;
  }
  return message;
}
