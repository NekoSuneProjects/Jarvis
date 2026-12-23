import { z } from "zod";
import { bigSystemItems, drives, emptyRecycleBin, inspectPath, recycleBinSize, scanSizes, type StorageCleaner } from "../computer/storage.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const gb = (bytes: number) => `${(bytes / 1e9).toFixed(2)} GB`;

export function createStoragePlugin(cleaner: StorageCleaner, options: { stopped: () => boolean }): JarvisPlugin {
  return {
    id: "storage",
    name: "Storage and Cleanup",
    version: "0.1.0",
    description: "Finds what fills the drives and cleans up junk (temp files, caches, crash dumps) safely: documents, text files, keys and anything holding passwords or other secrets are never removed.",
    tools: [
      defineTool({
        name: "storage.drives",
        description: "Every drive with its size, free space and how full it is, plus the Recycle Bin.",
        capability: "storage.scan",
        input: z.object({}),
        async execute() {
          return { drives: await drives(), recycleBin: await recycleBinSize().catch(() => null) };
        }
      }),
      defineTool({
        name: "storage.scan",
        description: "Find where the space goes: the biggest folders and files under a folder or drive (such as C:\\). Reads sizes only, and never inside Windows' own folders (C:\\Windows, Recovery, System Volume Information) or where Windows keeps passwords and keys. Big scans stop after the time limit and say so.",
        capability: "storage.scan",
        input: z.object({ path: z.string().default("C:\\"), seconds: z.number().int().min(5).max(300).default(60), depth: z.number().int().min(1).max(6).default(3) }),
        async execute({ path, seconds, depth }) {
          const result = await scanSizes(path, { seconds, depth });
          return {
            ...result,
            summary: `${result.scannedFiles} files, ${gb(result.scannedBytes)}${result.complete ? "" : " (stopped at the time limit: not everything was counted)"}`,
            folders: result.folders.map((f) => ({ ...f, size: gb(f.bytes) })),
            files: result.files.map((f) => ({ ...f, size: gb(f.bytes) })),
            systemItems: /^[a-z]:\\?$/i.test(path) ? (await bigSystemItems()).map((i) => ({ ...i, size: gb(i.bytes) })) : undefined
          };
        }
      }),
      defineTool({
        name: "storage.inspect",
        description: "Read a file or folder to judge whether it is junk: what is in it, how old it is, whether it is a known cache, and whether it holds protected or sensitive files. Use before suggesting anything be deleted.",
        capability: "storage.scan",
        input: z.object({ path: z.string().min(2) }),
        async execute({ path }) {
          return inspectPath(path);
        }
      }),
      defineTool({
        name: "storage.cleanup.plan",
        description: "List the junk that could be cleaned (temp files, browser and app caches, crash dumps, thumbnails, update downloads; shader-cache, spotify-cache, dev-cache and old-installers only when named) and how much each frees. Removes NOTHING: show the plan to the owner and only apply it if they ask.",
        capability: "storage.scan",
        input: z.object({ categories: z.array(z.enum(["temp", "browser-cache", "app-cache", "crash-dumps", "thumbnails", "shader-cache", "spotify-cache", "dev-cache", "old-installers"])).optional(), seconds: z.number().int().min(10).max(300).default(60) }),
        async execute({ categories, seconds }) {
          const plan = await cleaner.plan({ categories, seconds });
          return {
            planId: plan.id,
            total: gb(plan.totalBytes),
            categories: plan.categories.map((c) => ({ ...c, size: gb(c.bytes) })),
            windows: "Jarvis does not touch C:\\Windows. For Windows' own temp files, update leftovers and system crash dumps, run Windows Disk Cleanup (cleanmgr) or turn on Storage Sense.",
            note: "Nothing has been removed. Protected files (documents, text, keys, anything holding secrets) are left out and are checked again before removal. Apply with storage.cleanup.apply only when the owner asks."
          };
        }
      }),
      defineTool({
        name: "storage.cleanup.apply",
        description: "Clean up a plan from storage.cleanup.plan, only when the owner has asked to. Each file is checked again first; protected, sensitive, changed and in-use files are kept. Caches are deleted; the owner's own files go to the Recycle Bin.",
        capability: "storage.clean",
        input: z.object({ planId: z.string().min(4), categories: z.array(z.string()).optional() }),
        async execute({ planId, categories }) {
          const result = await cleaner.apply(planId, categories, { stopped: options.stopped });
          return { freed: gb(result.freedBytes), ...result };
        }
      }),
      defineTool({
        name: "storage.recycle_bin.empty",
        description: "Empty the Recycle Bin (one drive, or all) for good. Only when the owner asks to.",
        capability: "storage.clean",
        input: z.object({ drive: z.string().max(3).optional() }),
        async execute({ drive }) {
          const before = await recycleBinSize().catch(() => null);
          await emptyRecycleBin(drive);
          return { ok: true, freed: before ? gb(before.bytes) : undefined };
        }
      })
    ]
  };
}
