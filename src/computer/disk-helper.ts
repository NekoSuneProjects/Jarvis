// Finds space the cleanup plan does not cover: duplicate files and big old downloads.
// Reads only; files go to the Recycle Bin only when the owner asks, after the usual safety checks.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkFile, isSystemPath, recycle } from "./storage.js";

export interface FileEntry {
  path: string;
  bytes: number;
  modified: string;
}

/** Files under a folder (not inside Windows' own folders), within a time limit. */
async function walk(root: string, options: { minBytes: number; deadline: number; maxDepth: number }, onFile: (file: FileEntry) => void) {
  let complete = true;
  const visit = async (folder: string, depth: number) => {
    if (Date.now() > options.deadline) {
      complete = false;
      return;
    }
    if (isSystemPath(folder)) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (depth < options.maxDepth && !/^(node_modules|\.git|\$recycle\.bin)$/i.test(entry.name)) await visit(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full);
          if (stat.size >= options.minBytes) onFile({ path: full, bytes: stat.size, modified: stat.mtime.toISOString() });
        } catch {
          /* gone or locked */
        }
      }
      if (Date.now() > options.deadline) {
        complete = false;
        return;
      }
    }
  };
  await visit(root, 0);
  return complete;
}

/** sha256 of the first and last 64 KB and the size: tells most different files apart without reading them. */
async function quickHash(file: string, size: number): Promise<string> {
  const handle = await fs.open(file, "r");
  try {
    const chunk = 64 * 1024;
    const head = Buffer.alloc(Math.min(chunk, size));
    await handle.read(head, 0, head.length, 0);
    const tail = Buffer.alloc(Math.min(chunk, Math.max(0, size - head.length)));
    if (tail.length) await handle.read(tail, 0, tail.length, size - tail.length);
    return createHash("sha256").update(String(size)).update(head).update(tail).digest("hex");
  } finally {
    await handle.close();
  }
}

function fullHash(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("data", (d) => hash.update(d)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

export interface DuplicateGroup {
  bytes: number;
  /** Space freed by keeping one copy. */
  wasted: number;
  files: FileEntry[];
}

/** Identical files (same content) under the given folders, biggest waste first. */
export async function findDuplicates(roots: string[], options: { minBytes?: number; seconds?: number; maxDepth?: number } = {}) {
  const deadline = Date.now() + (options.seconds ?? 60) * 1000;
  const bySize = new Map<number, FileEntry[]>();
  let complete = true;
  for (const root of roots) {
    complete =
      (await walk(path.resolve(root), { minBytes: options.minBytes ?? 1024 * 1024, deadline, maxDepth: options.maxDepth ?? 12 }, (file) => {
        const list = bySize.get(file.bytes) ?? [];
        list.push(file);
        bySize.set(file.bytes, list);
      })) && complete;
  }
  const groups: DuplicateGroup[] = [];
  // Biggest sizes first, so the time limit spends itself where the space is.
  const candidates = [...bySize.entries()].filter(([, list]) => list.length > 1).sort((a, b) => b[0] - a[0]);
  for (const [size, list] of candidates) {
    if (Date.now() > deadline + 30_000) {
      complete = false;
      break;
    }
    const byQuick = new Map<string, FileEntry[]>();
    for (const file of list) {
      const key = await quickHash(file.path, size).catch(() => "");
      if (key) byQuick.set(key, [...(byQuick.get(key) ?? []), file]);
    }
    for (const same of byQuick.values()) {
      if (same.length < 2) continue;
      // Confirm by reading everything: only truly identical files count.
      const byFull = new Map<string, FileEntry[]>();
      for (const file of same) {
        const key = await fullHash(file.path).catch(() => "");
        if (key) byFull.set(key, [...(byFull.get(key) ?? []), file]);
      }
      for (const copies of byFull.values()) {
        if (copies.length > 1) {
          copies.sort((a, b) => a.modified.localeCompare(b.modified));
          groups.push({ bytes: size, wasted: size * (copies.length - 1), files: copies });
        }
      }
    }
  }
  groups.sort((a, b) => b.wasted - a.wasted);
  return { complete, groups: groups.slice(0, 100), wasted: groups.reduce((sum, g) => sum + g.wasted, 0) };
}

export const downloadsFolder = () => path.join(os.homedir(), "Downloads");

/** Big files in Downloads that have not changed for a while: installers, archives and videos people forget. */
export async function oldDownloads(options: { days?: number; minBytes?: number; folder?: string } = {}) {
  const folder = options.folder ?? downloadsFolder();
  const cutoff = Date.now() - (options.days ?? 90) * 86_400_000;
  const files: FileEntry[] = [];
  const complete = await walk(folder, { minBytes: options.minBytes ?? 50 * 1024 * 1024, deadline: Date.now() + 60_000, maxDepth: 4 }, (file) => {
    if (Date.parse(file.modified) < cutoff) files.push(file);
  });
  files.sort((a, b) => b.bytes - a.bytes);
  return { folder, complete, files: files.slice(0, 200), bytes: files.reduce((sum, f) => sum + f.bytes, 0) };
}

/** Sends chosen files to the Recycle Bin after the safety checks; protected or sensitive ones are kept. */
export async function recycleFiles(files: string[]) {
  const kept: Array<{ path: string; reason: string }> = [];
  const allowed: string[] = [];
  for (const file of files) {
    const verdict = await checkFile(file);
    if (verdict.safe) allowed.push(file);
    else kept.push({ path: file, reason: verdict.reason ?? "kept" });
  }
  let freed = 0;
  const sizes = new Map<string, number>();
  for (const file of allowed) sizes.set(file, (await fs.stat(file).catch(() => ({ size: 0 }))).size);
  const gone = await recycle(allowed);
  for (const file of gone) freed += sizes.get(file) ?? 0;
  return { recycled: [...gone], kept, freedBytes: freed };
}
