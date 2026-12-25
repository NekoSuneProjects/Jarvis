import { z } from "zod";
import { bigSystemItems, drives, emptyRecycleBin, inspectPath, recycleBinSize, scanSizes, type StorageCleaner } from "../computer/storage.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";
import { downloadsFolder, findDuplicates, oldDownloads, recycleFiles } from "../computer/disk-helper.js";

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
        description: "Every drive (local disks, USB drives and mapped network drives) with its size, free space and how full it is, plus the Recycle Bin.",
        capability: "storage.scan",
        input: z.object({}),
        async execute() {
          return { drives: await drives(), recycleBin: await recycleBinSize().catch(() => null) };
        }
      }),
      defineTool({
        name: "storage.scan",
        description: "Find where the space goes: the biggest folders and files under a folder or drive (C:\\, D:\\, a USB drive or a network share like \\\\server\\share), and leftovers seen on the way (crash dumps, old logs, temp files). Reads sizes only, and never inside Windows' own folders (C:\\Windows, Recovery, System Volume Information) or where Windows keeps passwords and keys. Big scans stop after the time limit and say so.",
        capability: "storage.scan",
        input: z.object({ path: z.string().default("C:\\"), seconds: z.number().int().min(5).max(300).default(60), depth: z.number().int().min(1).max(6).default(3) }),
        async execute({ path, seconds, depth }) {
          const result = await scanSizes(path, { seconds, depth });
          return {
            ...result,
            summary: `${result.scannedFiles} files, ${gb(result.scannedBytes)}${result.complete ? "" : " (stopped at the time limit: not everything was counted)"}`,
            folders: result.folders.map((f) => ({ ...f, size: gb(f.bytes) })),
            files: result.files.map((f) => ({ ...f, size: gb(f.bytes) })),
            junk: { ...result.junk, size: gb(result.junk.bytes), kinds: result.junk.kinds.map((k) => ({ ...k, size: gb(k.bytes) })) },
            junkHint: result.junk.files ? `Found ${gb(result.junk.bytes)} of leftovers (crash dumps, old logs, temp files). storage.cleanup.plan with roots ["${result.root.replace(/\\/g, "\\\\")}"] lists exactly what could go.` : undefined,
            systemItems: /^[a-z]:\\?$/i.test(path) && path.toUpperCase().startsWith((process.env.SystemDrive ?? "C:").toUpperCase()) ? (await bigSystemItems()).map((i) => ({ ...i, size: gb(i.bytes) })) : undefined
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
        description: "List the junk that could be cleaned, like CCleaner, and how much each frees. Removes NOTHING: show the plan to the owner and only apply it if they ask. Default: temp files, browser and app caches, thumbnails, crash dumps, every installed program's own logs, crash reports and caches (Steam, Star Citizen, Epic, Discord, OBS, VRChat logs, NVIDIA driver installers...) and old logs of all programs. Opt-in by name: shader-cache, spotify-cache, dev-cache, old-installers, app-steam-shaders, app-vrchat-cache, app-adobe-media-cache. 'roots' finds leftovers (crash dumps, old logs, stale temp files) on any drive or folder: D:\\, a USB drive or a network share (\\\\server\\share).",
        capability: "storage.scan",
        input: z.object({
          categories: z.array(z.string()).optional().describe("Category ids, or 'general' / 'programs' for a whole group"),
          roots: z.array(z.string()).optional().describe("Drives or folders to search for leftovers, e.g. ['D:\\', '\\\\nas\\games']"),
          seconds: z.number().int().min(10).max(600).optional()
        }),
        async execute({ categories, roots, seconds }) {
          const plan = await cleaner.plan({ categories, roots, seconds });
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
      }),
      defineTool({
        name: "storage.duplicates",
        description:
          "Find identical files (same content, checked byte for byte) under folders, such as Downloads, Videos or a game captures folder, and how much space keeping one copy would free. Reads only: suggest which copies could go and use storage.recycle only when the owner asks.",
        capability: "storage.scan",
        input: z.object({
          folders: z.array(z.string()).min(1).max(10).default([downloadsFolder()]),
          minMB: z.number().min(0).max(100_000).default(1).describe("Ignore files smaller than this"),
          seconds: z.number().int().min(10).max(600).default(60)
        }),
        async execute({ folders, minMB, seconds }) {
          const result = await findDuplicates(folders, { minBytes: minMB * 1024 * 1024, seconds });
          return {
            wasted: gb(result.wasted),
            complete: result.complete,
            groups: result.groups.slice(0, 40).map((g) => ({ size: gb(g.bytes), wasted: gb(g.wasted), copies: g.files.map((f) => ({ path: f.path, modified: f.modified })) })),
            note: "The oldest copy is listed first. Nothing was removed."
          };
        }
      }),
      defineTool({
        name: "storage.downloads.old",
        description: "Big files in Downloads (or another folder) that have not changed for a while: old installers, archives and videos. Reads only; suggest and use storage.recycle only when the owner asks.",
        capability: "storage.scan",
        input: z.object({ days: z.number().int().min(1).max(3650).default(90), minMB: z.number().min(1).max(100_000).default(50), folder: z.string().optional() }),
        async execute({ days, minMB, folder }) {
          const result = await oldDownloads({ days, minBytes: minMB * 1024 * 1024, folder });
          return { folder: result.folder, total: gb(result.bytes), complete: result.complete, files: result.files.slice(0, 60).map((f) => ({ ...f, size: gb(f.bytes) })) };
        }
      }),
      defineTool({
        name: "storage.recycle",
        description:
          "Send specific files to the Recycle Bin (they can be restored from there), only when the owner has asked for those files to go. Documents, text files, keys and anything that looks like it holds secrets are kept and reported.",
        capability: "storage.clean",
        input: z.object({ files: z.array(z.string().min(3)).min(1).max(500) }),
        async execute({ files }) {
          const result = await recycleFiles(files);
          return { ...result, freed: gb(result.freedBytes) };
        }
      })
    ]
  };
}
