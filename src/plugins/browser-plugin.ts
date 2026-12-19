import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { BrowserAutomation } from "../browser/automation.js";
import { config } from "../config.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createBrowserPlugin(browser: BrowserAutomation): JarvisPlugin {
  return {
    id: "browser",
    name: "Browser",
    version: "0.2.0",
    description:
      "Playwright browser automation using an installed Chrome/Chromium.",
    tools: [
      defineTool({
        name: "browser.open",
        description:
          "Navigate the automation browser to a URL, optionally in a new tab.",
        capability: "browser.navigate",
        input: z.object({
          url: z.string().url(),
          newTab: z.boolean().default(false),
        }),
        async execute(value) {
          return browser.open(value.url, value.newTab);
        },
      }),
      {
        name: "browser.tabs",
        description: "List open automation browser tabs.",
        capability: "browser.read",
        async execute() {
          return browser.tabs();
        },
      },
      defineTool({
        name: "browser.tab.switch",
        description: "Switch the active browser tab by zero-based index.",
        capability: "browser.navigate",
        input: z.object({ index: z.number().int().min(0) }),
        async execute(value) {
          return browser.switchTab(value.index);
        },
      }),
      defineTool({
        name: "browser.tab.close",
        description: "Close a browser tab.",
        capability: "browser.navigate",
        input: z.object({ index: z.number().int().min(0).optional() }),
        async execute(value) {
          return browser.closeTab(value.index);
        },
      }),
      {
        name: "browser.read",
        description: "Read visible text from the active page.",
        capability: "browser.read",
        async execute() {
          return browser.read();
        },
      },
      defineTool({
        name: "browser.click",
        description: "Click a CSS selector on the active page.",
        capability: "browser.interact",
        input: z.object({ selector: z.string().min(1) }),
        async execute(value) {
          return browser.click(value.selector);
        },
      }),
      defineTool({
        name: "browser.type",
        description: "Type into a CSS selector.",
        capability: "browser.interact",
        input: z.object({
          selector: z.string().min(1),
          text: z.string(),
          clear: z.boolean().default(true),
        }),
        async execute(value) {
          return browser.type(value.selector, value.text, value.clear);
        },
      }),
      defineTool({
        name: "browser.select",
        description: "Select an option in a select element.",
        capability: "browser.interact",
        input: z.object({ selector: z.string().min(1), value: z.string() }),
        async execute(value) {
          return browser.select(value.selector, value.value);
        },
      }),
      defineTool({
        name: "browser.check",
        description: "Check or uncheck a checkbox/radio locator.",
        capability: "browser.interact",
        input: z.object({
          selector: z.string().min(1),
          checked: z.boolean().default(true),
        }),
        async execute(value) {
          return browser.check(value.selector, value.checked);
        },
      }),
      defineTool({
        name: "browser.upload",
        description: "Upload workspace files to a file input.",
        capability: "browser.interact",
        input: z.object({
          selector: z.string().min(1),
          files: z.array(z.string()).min(1),
        }),
        async execute(value) {
          const files = value.files.map(workspacePath);
          return browser.upload(value.selector, files);
        },
      }),
      defineTool({
        name: "browser.download",
        description:
          "Click a selector and save its download into the Jarvis workspace downloads folder.",
        capability: "browser.interact",
        input: z.object({
          selector: z.string().min(1),
          folder: z.string().default("downloads"),
        }),
        async execute(value) {
          return browser.downloadClick(
            value.selector,
            workspacePath(value.folder),
          );
        },
      }),
      defineTool({
        name: "browser.screenshot",
        description: "Capture the active browser page.",
        capability: "browser.read",
        input: z.object({
          filename: z.string().default("browser.png"),
          fullPage: z.boolean().default(false),
        }),
        async execute(value) {
          const output = path.resolve(
            config.dataDir,
            "screenshots",
            path.basename(value.filename),
          );
          await fs.mkdir(path.dirname(output), { recursive: true });
          return browser.screenshot(output, value.fullPage);
        },
      }),
    ],
  };
}
