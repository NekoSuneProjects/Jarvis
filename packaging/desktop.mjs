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
try {
  process.chdir(test ? mkdtempSync(resolve(tmpdir(), "jarvis-test-")) : home);
  if (!existsSync(".env"))
    copyFileSync(example, ".env", constants.COPYFILE_EXCL);
  const { config } = await import("./dist/config.js");
  const { createAiProvider } = await import("./dist/ai/factory.js");
  const { createServer } = await import("./dist/server.js");
  server = await createServer(createAiProvider());
  await server.listen({ host: config.host, port: config.port });

  // The Jarvis UI: nekosune_jarvis_ui.exe on Windows, nekosune_jarvis_ui on Linux.
  const program = process.platform === "win32" ? "nekosune_jarvis_ui.exe" : "nekosune_jarvis_ui";
  ui = spawn(resolve(cwd, program), [], {
    cwd,
    stdio: "inherit",
  });
  const closed = once(ui, "exit");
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
    exitCode = 0;
  } else {
    if (process.platform === "win32" && config.tray && !config.headless) {
      const { startTray } = await import("./dist/windows/tray.js");
      const { openUrl } = await import("./dist/utils/launch.js");
      const close = (action) => {
        trayAction = action;
        ui.kill();
      };
      tray = startTray({
        title: `${config.assistantName} - Jarvis on port ${config.port}`,
        iconPath: config.trayIcon,
        onOpen: config.trayOpen
          ? () => openUrl(config.trayOpen).catch(console.warn)
          : undefined,
        onRestart: () => close("restart"),
        onQuit: () => close("quit"),
      });
    }
    const [code] = await closed;
    exitCode = trayAction ? 0 : (code ?? 1);
  }
} catch (error) {
  appendFileSync(log, new Date().toISOString() + " " + error.stack + "\n");
} finally {
  tray?.stop();
  if (test && ui?.pid && ui.exitCode === null) ui.kill();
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
