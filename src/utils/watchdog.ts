import { execFile } from "node:child_process";

/**
 * Tells systemd that Jarvis started, and keeps telling it Jarvis is alive. If the event
 * loop hangs, the pings stop and systemd restarts the service (WatchdogSec in the unit).
 * Does nothing outside systemd.
 */
export function startSystemdWatchdog(env: NodeJS.ProcessEnv = process.env, notify = systemdNotify): { stop(): void; intervalMs: number | null } {
  if (!env.NOTIFY_SOCKET) return { stop() {}, intervalMs: null };
  notify(["--ready", `--status=Jarvis is running`]);
  const usec = Number(env.WATCHDOG_USEC ?? 0);
  if (!usec) return { stop() {}, intervalMs: null };
  // Ping at half the timeout, as systemd recommends.
  const intervalMs = Math.max(1000, Math.floor(usec / 1000 / 2));
  const timer = setInterval(() => notify(["WATCHDOG=1"]), intervalMs);
  timer.unref();
  return {
    intervalMs,
    stop() {
      clearInterval(timer);
      notify(["--stopping"]);
    }
  };
}

function systemdNotify(args: string[]) {
  execFile("systemd-notify", args, () => {});
}
