import { homedir, tmpdir } from "node:os";
import {
  mkdtempSync,
  copyFileSync,
  constants,
  existsSync,
  mkdirSync,
  appendFileSync,
  renameSync,
  cpSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const test = process.argv.includes("--smoke-test");
// Everything is found from this file, so "start with Windows" works from any folder.
const coreDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(coreDir, "..");
const cwd = join(appRoot, "ui");
const example = join(coreDir, ".env.example");

// Where settings (.env), memory, models and logs live:
//  - portable (portable.txt beside the launcher, as in the portable ZIP): in the app folder;
//  - installed: %APPDATA%\NekoSune Jarvis on Windows, ~/.local/share/nekosune-jarvis on Linux,
//    so they survive uninstalling and reinstalling. JARVIS_HOME chooses another folder.
const portable = existsSync(join(appRoot, "portable.txt"));
const home =
  process.env.JARVIS_HOME ||
  (portable
    ? coreDir
    : process.platform === "win32"
      ? join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "NekoSune Jarvis")
      : join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "nekosune-jarvis"));
const logs = portable || test ? join(appRoot, "logs") : join(home, "logs");
mkdirSync(logs, { recursive: true });
const log = join(logs, "core.log");

// An older install kept its settings and data in the app folder: bring them across once.
// The .env is copied (the original stays); data is moved, or copied if it cannot be moved.
if (!portable && home !== coreDir && !test) {
  mkdirSync(home, { recursive: true });
  try {
    if (!existsSync(join(home, ".env")) && existsSync(join(coreDir, ".env")))
      copyFileSync(join(coreDir, ".env"), join(home, ".env"), constants.COPYFILE_EXCL);
    if (!existsSync(join(home, "data")) && existsSync(join(coreDir, "data"))) {
      try {
        renameSync(join(coreDir, "data"), join(home, "data"));
      } catch {
        cpSync(join(coreDir, "data"), join(home, "data"), { recursive: true });
      }
    }
  } catch (error) {
    appendFileSync(log, `${new Date().toISOString()} Could not bring settings across: ${error.stack}\n`);
  }
}
let server;
let ui;
let tray;
let trayAction;
let exitCode = 1;
let quitting = false;
let resolveQuit;
const quit = new Promise((resolve) => (resolveQuit = resolve));
// The Jarvis UI: nekosune_jarvis_ui.exe on Windows, nekosune_jarvis_ui on Linux.
const program = join(cwd, process.platform === "win32" ? "nekosune_jarvis_ui.exe" : "nekosune_jarvis_ui");
let background = false; // true while a tray icon keeps the Core running without a window

/** Opens the Jarvis window, unless it is already open. */
function openUi() {
  if (ui && ui.exitCode === null && ui.signalCode === null) return;
  const child = (ui = spawn(program, [], { cwd, stdio: "inherit" }));
  child.once("exit", (code, signal) => {
    if (code) appendFileSync(log, `${new Date().toISOString()} The Jarvis window closed with code ${code} (0x${(code >>> 0).toString(16).toUpperCase()})${signal ? `, signal ${signal}` : ""}\n`);
    // With a tray icon, closing the window leaves Jarvis running in the background.
    if (!test && !quitting && !background) resolveQuit("closed");
  });
}

try {
  process.chdir(test ? mkdtempSync(resolve(tmpdir(), "jarvis-test-")) : home);
  if (!existsSync(".env"))
    copyFileSync(example, ".env", constants.COPYFILE_EXCL);
  const { config } = await import("./dist/config.js");

  // Already running (opened twice): show its window instead of starting a second Core.
  const running = test
    ? null
    : await fetch(`http://127.0.0.1:${config.port}/health`, { signal: AbortSignal.timeout(1500) })
        .then((response) => response.json())
        .catch(() => null);
  if (running?.service === "nekosune-jarvis") {
    const shown = await fetch(`http://127.0.0.1:${config.port}/api/v1/desktop/open`, { method: "POST", signal: AbortSignal.timeout(3000) })
      .then((response) => response.ok)
      .catch(() => false);
    if (!shown) spawn(program, [], { cwd, detached: true, stdio: "ignore" }).unref();
    exitCode = 0;
  } else {
    // The window opens straight away; its boot intro waits while the Core loads.
    openUi();
    const closed = once(ui, "exit");
    const { createAiProvider } = await import("./dist/ai/factory.js");
    const { createServer } = await import("./dist/server.js");
    server = await createServer(createAiProvider());
    // Opening Jarvis again while it runs asks this launcher to show the window (this PC only).
    server.post("/api/v1/desktop/open", async (request, reply) => {
      const address = request.socket.remoteAddress ?? "";
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address)) return reply.code(403).send({ ok: false });
      openUi();
      return { ok: true };
    });
    await server.listen({ host: config.host, port: config.port });

    if (test) {
      await Promise.race([
        delay(5000),
        closed.then(([code, signal]) => {
          const hex = typeof code === "number" ? ` 0x${(code >>> 0).toString(16).toUpperCase()}` : "";
          throw Error(`UI exited early (exit code ${code}${hex}${signal ? `, signal ${signal}` : ""})`);
        }),
      ]);
      const response = await fetch(`http://127.0.0.1:${config.port}/health`, {
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw Error(`Core health check failed (${response.status})`);
    } else {
      // The desktop app always lives in the tray on Windows (JARVIS_TRAY is for a Core run on its own).
      if (process.platform === "win32" && process.env.JARVIS_DESKTOP_TRAY !== "false") {
        const { startTray } = await import("./dist/windows/tray.js");
        tray = startTray({
          title: `${config.assistantName} - Jarvis on port ${config.port}`,
          iconPath: config.trayIcon,
          onOpen: openUi,
          onRestart: () => resolveQuit("restart"),
          onQuit: () => resolveQuit("quit"),
        });
        background = true;
      }
      // A window closed before the tray was up still counts as closing Jarvis.
      if (!background && ui.exitCode !== null) resolveQuit("closed");
      trayAction = await quit;
    }
    exitCode = 0;
  }
} catch (error) {
  appendFileSync(log, new Date().toISOString() + " " + error.stack + "\n");
} finally {
  // Quitting stops everything: the window, the tray icon and the Core.
  quitting = true;
  tray?.stop();
  if (ui?.pid && ui.exitCode === null) ui.kill();
  // The UI's open connections can hold close() for minutes: do not wait on them.
  await Promise.race([server?.close(), delay(5000)]);
}
if (trayAction === "restart") {
  spawn(process.execPath, [process.argv[1]], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  }).unref();
}
process.exit(exitCode);
