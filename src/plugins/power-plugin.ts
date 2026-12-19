import { z } from "zod";
import { runProcess } from "../utils/process.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

type PowerCommand =
  | "lock"
  | "sleep"
  | "hibernate"
  | "signout"
  | "restart"
  | "shutdown"
  | "cancel";

async function exec(command: string, args: string[], what: string) {
  const result = await runProcess(command, args, { timeoutMs: 10000 });
  if (result.code !== 0)
    throw new Error(
      result.stderr.trim() || result.stdout.trim() || `${what} failed`,
    );
}

async function run(command: PowerCommand, delaySeconds = 0) {
  if (process.platform === "win32") {
    switch (command) {
      case "lock":
        return exec("rundll32.exe", ["user32.dll,LockWorkStation"], "Lock");
      case "sleep":
        return exec(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend",$false,$false)',
          ],
          "Sleep",
        );
      case "hibernate":
        return exec("shutdown.exe", ["/h"], "Hibernate");
      case "signout":
        return exec("shutdown.exe", ["/l"], "Sign out");
      case "cancel":
        return exec("shutdown.exe", ["/a"], "Cancelling the shutdown");
      default:
        return exec(
          "shutdown.exe",
          [command === "restart" ? "/r" : "/s", "/t", String(delaySeconds)],
          command,
        );
    }
  }

  if (process.platform === "darwin") {
    if (delaySeconds > 0 && (command === "restart" || command === "shutdown")) {
      return exec(
        "shutdown",
        [
          command === "restart" ? "-r" : "-h",
          `+${Math.ceil(delaySeconds / 60)}`,
        ],
        command,
      );
    }
    const scripts: Partial<Record<PowerCommand, string>> = {
      lock: 'tell application "System Events" to keystroke "q" using {control down, command down}',
      sleep: 'tell application "System Events" to sleep',
      hibernate: 'tell application "System Events" to sleep',
      signout: 'tell application "System Events" to log out',
      restart: 'tell application "System Events" to restart',
      shutdown: 'tell application "System Events" to shut down',
    };
    if (command === "cancel")
      return exec("killall", ["shutdown"], "Cancelling the shutdown");
    return exec("osascript", ["-e", scripts[command]!], command);
  }

  if (delaySeconds > 0 && (command === "restart" || command === "shutdown")) {
    return exec(
      "shutdown",
      [command === "restart" ? "-r" : "-h", `+${Math.ceil(delaySeconds / 60)}`],
      command,
    );
  }
  const args: Record<PowerCommand, string[]> = {
    lock: ["loginctl", "lock-session"],
    sleep: ["systemctl", "suspend"],
    hibernate: ["systemctl", "hibernate"],
    signout: ["loginctl", "terminate-user", process.env.USER ?? ""],
    restart: ["systemctl", "reboot"],
    shutdown: ["systemctl", "poweroff"],
    cancel: ["shutdown", "-c"],
  };
  const [bin, ...rest] = args[command];
  return exec(bin, rest, command);
}

export const powerPlugin: JarvisPlugin = {
  id: "power",
  name: "System Power",
  version: "0.2.0",
  description:
    "Permission-gated lock, sleep, hibernate, sign out, restart and shutdown.",
  tools: [
    ...(["lock", "sleep", "hibernate", "signout"] as const).map((command) =>
      defineTool({
        name: `system.power.${command}`,
        description: `${{ lock: "Lock", sleep: "Sleep", hibernate: "Hibernate", signout: "Sign out of" }[command]} the local computer.`,
        capability: "system.power",
        input: z.object({}),
        async execute() {
          await run(command);
          return { ok: true, command };
        },
      }),
    ),
    ...(["restart", "shutdown"] as const).map((command) =>
      defineTool({
        name: `system.power.${command}`,
        description: `${command === "restart" ? "Restart" : "Shut down"} the local computer, now or after a delay.`,
        capability: "system.power",
        input: z.object({
          delaySeconds: z.number().int().min(0).max(86400).default(0),
        }),
        async execute(value) {
          await run(command, value.delaySeconds);
          return { ok: true, command, delaySeconds: value.delaySeconds };
        },
      }),
    ),
    defineTool({
      name: "system.power.cancel",
      description: "Cancel a scheduled shutdown or restart.",
      capability: "system.power",
      input: z.object({}),
      async execute() {
        await run("cancel");
        return { ok: true };
      },
    }),
  ],
};
