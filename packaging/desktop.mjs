import { tmpdir } from "node:os";
import {
  mkdtempSync,
  copyFileSync,
  constants,
  existsSync,
  mkdirSync,
  appendFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const test = process.argv.includes("--smoke-test");
const cwd = resolve("../ui");
const log = resolve("../logs/core.log");
const example = resolve(".env.example");
mkdirSync("../logs", { recursive: true });
let server;
let ui;
let tray;
let trayAction;
let exitCode = 1;
try {
  if (test) process.chdir(mkdtempSync(resolve(tmpdir(), "jarvis-test-")));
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
