import { z } from "zod";
import type { DevWorkspace } from "../computer/dev-tools.js";
import { defineTool, type JarvisPlugin, type JarvisTool } from "./plugin-registry.js";

const task = z.enum(["build", "test", "lint", "check", "run", "install"]);

export function createDevPlugin(dev: DevWorkspace, onRound?: (r: { project: string; round: number; errors: number; edits: number }) => void): JarvisPlugin {
  return {
    id: "dev",
    name: "Coding",
    version: "0.1.0",
    description: "Reads, searches, edits, builds and tests code projects in the configured project folders, and fixes build errors in rounds.",
    configured: (_tool: JarvisTool) => dev.configured,
    tools: [
      defineTool({
        name: "dev.projects",
        description: "The code projects in the project folders, with their kind (Node, Flutter, .NET, Rust, Go, Python...) and what can be run (build, test, lint...).",
        capability: "development.read",
        input: z.object({}),
        async execute() {
          return { projects: await dev.projects() };
        }
      }),
      defineTool({
        name: "dev.tree",
        description: "The files and folders of a project (skips node_modules, build output and .git).",
        capability: "development.read",
        input: z.object({ path: z.string().min(1), depth: z.number().int().min(1).max(8).default(3) }),
        async execute({ path, depth }) {
          return dev.tree(path, depth);
        }
      }),
      defineTool({
        name: "dev.read",
        description: "Read a source file with line numbers (400 lines at a time; pass from/to for more).",
        capability: "development.read",
        input: z.object({ path: z.string().min(1), from: z.number().int().min(1).default(1), to: z.number().int().min(1).optional() }),
        async execute({ path, from, to }) {
          return dev.read(path, from, to);
        }
      }),
      defineTool({
        name: "dev.search",
        description: "Search the code of a project for text (or a regular expression), optionally only in files like *.ts.",
        capability: "development.read",
        input: z.object({ path: z.string().min(1), query: z.string().min(1).max(300), regex: z.boolean().default(false), glob: z.string().optional(), limit: z.number().int().min(1).max(500).default(100) }),
        async execute({ path, query, regex, glob, limit }) {
          return dev.search(path, query, { regex, glob, limit });
        }
      }),
      defineTool({
        name: "dev.edit",
        description: "Change code: replace an exact piece of text in a file (it must appear once), or write a whole new file (leave oldText out). The old file is backed up first.",
        capability: "development.write",
        input: z.object({ path: z.string().min(1), oldText: z.string().optional(), newText: z.string() }),
        async execute({ path, oldText, newText }) {
          return dev.edit(path, { oldText, newText });
        }
      }),
      defineTool({
        name: "dev.run",
        description: "Build, test, lint, type-check, install or run a project with its own tools (npm, flutter, dotnet, cargo, go, pytest...), or run a command in its folder. Returns the result with the errors as file, line and message.",
        capability: "development.build",
        input: z.object({ path: z.string().min(1), task: task.optional(), command: z.string().max(500).optional(), timeoutSeconds: z.number().int().min(10).max(3600).default(600) }),
        async execute({ path, task, command, timeoutSeconds }) {
          if (!task && !command) throw new Error("Give a task (build, test, lint, check, run, install) or a command");
          return dev.run(path, task, command, timeoutSeconds * 1000);
        }
      }),
      defineTool({
        name: "dev.fix",
        description: "Build (or test) a project and fix the errors: reads the errors and the code around them, edits the files, and builds again, for a few rounds until it passes. Every changed file is backed up.",
        capability: "development.write",
        input: z.object({ path: z.string().min(1), task: task.default("build"), rounds: z.number().int().min(1).max(6).default(3), goal: z.string().max(500).optional() }),
        async execute({ path, task, rounds, goal }) {
          return dev.fix(path, { task, rounds, goal, onRound: (r) => onRound?.({ project: path, ...r }) });
        }
      })
    ]
  };
}
