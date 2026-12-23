import { spawn } from "node:child_process";
import { createAiProvider } from "./ai/factory.js";
import { config } from "./config.js";
import { createServer } from "./server.js";
import { openUrl } from "./utils/launch.js";
import { startTray } from "./windows/tray.js";
import { startSystemdWatchdog } from "./utils/watchdog.js";

const ai = createAiProvider();
const server = await createServer(ai);

try {
  await server.listen({
    host: config.host,
    port: config.port
  });

  console.log(
    `NekoSune Jarvis is running at ${config.tls.certFile ? "https" : "http"}://${config.host}:${config.port}`
  );
  const watchdog = startSystemdWatchdog();
  process.once("SIGTERM", () => {
    watchdog.stop();
    void server.close().finally(() => process.exit(0));
  });

  if (config.tray && !config.headless && process.platform === "win32") {
    const exit = async (restart: boolean) => {
      tray.stop();
      await server.close().catch(() => {});
      if (restart) {
        spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
          cwd: process.cwd(),
          detached: true,
          stdio: "ignore",
          windowsHide: true
        }).unref();
      }
      process.exit(0);
    };
    const tray = startTray({
      title: `${config.assistantName} - Jarvis on port ${config.port}`,
      iconPath: config.trayIcon || undefined,
      onOpen: config.trayOpen
        ? () => {
            openUrl(config.trayOpen).catch((error) => console.warn(`Could not open ${config.trayOpen}: ${error}`));
          }
        : undefined,
      onRestart: () => void exit(true),
      onQuit: () => void exit(false)
    });
  }
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
