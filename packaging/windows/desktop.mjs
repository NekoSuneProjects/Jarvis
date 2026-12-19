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

  ui = spawn(resolve(cwd, "nekosune_jarvis_ui.exe"), [], {
    cwd,
    stdio: "inherit",
  });
  const closed = once(ui, "exit");
  if (test) {
    await Promise.race([
      delay(5000),
      closed.then(() => {
        throw Error("UI exited early");
      }),
    ]);
    const response = await fetch("http://127.0.0.1:3000/api/v1/settings", {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !(await response.json()).defaults)
      throw Error("Setup endpoint unavailable");
    exitCode = 0;
  } else {
    exitCode = (await closed)[0] ?? 1;
  }
} catch (error) {
  appendFileSync(log, new Date().toISOString() + " " + error.stack + "\n");
} finally {
  if (test && ui?.pid && ui.exitCode === null) ui.kill();
  await server?.close();
}
process.exit(exitCode);
