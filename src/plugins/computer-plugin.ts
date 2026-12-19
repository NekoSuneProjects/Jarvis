import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import clipboard from "clipboardy";
import screenshot from "screenshot-desktop";
import { z } from "zod";
import { config } from "../config.js";
import { launchDetached, openUrl } from "../utils/launch.js";
import { runProcess } from "../utils/process.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

async function processList() {
  if (process.platform === "win32")
    return runProcess("tasklist", ["/FO", "CSV", "/NH"], { timeoutMs: 10000 });
  return runProcess("ps", ["-eo", "pid,ppid,comm,%cpu,%mem"], {
    timeoutMs: 10000,
  });
}

export const computerPlugin: JarvisPlugin = {
  id: "computer",
  name: "Computer",
  version: "0.1.0",
  description: "Cross-platform desktop utility tools.",
  tools: [
    defineTool({
      name: "computer.open_url",
      description: "Open a URL in the default browser.",
      capability: "computer.open_app",
      input: z.object({ url: z.string().url() }),
      async execute(value) {
        await openUrl(value.url);
        return { ok: true };
      },
    }),
    defineTool({
      name: "computer.open_app",
      description: "Launch a program using an executable and argument array.",
      capability: "computer.open_app",
      input: z.object({
        command: z.string().min(1),
        args: z.array(z.string()).default([]),
      }),
      async execute(value) {
        await launchDetached(value.command, value.args);
        return { ok: true };
      },
    }),
    {
      name: "system.processes",
      description: "List running processes.",
      capability: "system.read",
      async execute() {
        const result = await processList();
        if (result.code !== 0) throw new Error(result.stderr);
        return { raw: result.stdout };
      },
    },
    {
      name: "computer.clipboard.read",
      description: "Read clipboard text.",
      capability: "computer.clipboard",
      async execute() {
        return { text: await clipboard.read() };
      },
    },
    defineTool({
      name: "computer.clipboard.write",
      description: "Write clipboard text.",
      capability: "computer.clipboard",
      input: z.object({ text: z.string() }),
      async execute(value) {
        await clipboard.write(value.text);
        return { ok: true };
      },
    }),
    defineTool({
      name: "computer.screenshot",
      description: "Capture the desktop to a PNG file.",
      capability: "computer.screenshot",
      input: z.object({ filename: z.string().default("screenshot.png") }),
      async execute(value) {
        const output = path.resolve(
          config.dataDir,
          "screenshots",
          path.basename(value.filename),
        );
        await fs.mkdir(path.dirname(output), { recursive: true });
        const image = await screenshot({ format: "png" });
        await fs.writeFile(output, image);
        return { path: output };
      },
    }),
  ],
};
