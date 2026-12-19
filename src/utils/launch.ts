import { spawn } from "node:child_process";

/** Starts a program that outlives Jarvis. Rejects if it cannot be started. */
export function launchDetached(
  command: string,
  args: string[] = [],
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      shell: false,
      windowsHide: true,
    });
    // Without this listener a missing program would take down the whole process.
    child.on("error", (error) =>
      reject(new Error(`Could not start ${command}: ${error.message}`)),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export function openUrl(url: string): Promise<void> {
  if (process.platform === "win32") {
    return launchDetached("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
  }
  return launchDetached(process.platform === "darwin" ? "open" : "xdg-open", [
    url,
  ]);
}
