import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { z } from "zod";
import { config } from "../config.js";
import type { EventBus } from "../events/event-bus.js";
import { decodeHtml } from "../integrations/duckduckgo.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisTool } from "./plugin-registry.js";

/** RFC 4180 CSV: quoted fields may hold the delimiter, quotes ("") and line breaks. */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function toCsv(rows: unknown[][], delimiter = ","): string {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
    return new RegExp(`["\\r\\n${delimiter.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}]`).test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(delimiter)).join("\r\n") + "\r\n";
}

/** Readable text, the title and the links of an HTML page. */
export function htmlToText(html: string) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const body = html
    .replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const links: Array<{ text: string; href: string }> = [];
  for (const match of body.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (links.length >= 200) break;
    links.push({ href: decodeHtml(match[1]), text: decodeHtml(match[2]) });
  }
  const text = body
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(title|p|div|h[1-6]|li|tr|section|article|header|footer|blockquote|pre)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .split("\n")
    .map((line) => decodeHtml(line))
    .filter(Boolean)
    .join("\n");
  return { title: title ? decodeHtml(title[1]) : null, text, links };
}

const MAX_ZIP_ENTRIES = 10000;
const MAX_UNZIPPED_BYTES = 1024 * 1024 * 1024;

async function addToZip(zip: JSZip, absolute: string, name: string, depth = 0): Promise<number> {
  if (depth > 20) return 0;
  const stat = await fsp.stat(absolute);
  if (stat.isDirectory()) {
    let count = 0;
    for (const entry of await fsp.readdir(absolute)) {
      count += await addToZip(zip, path.join(absolute, entry), `${name}/${entry}`, depth + 1);
    }
    return count;
  }
  zip.file(name, fs.createReadStream(absolute), { date: stat.mtime });
  return 1;
}

/** Stops file watchers when the server closes. */
export class FileWatchers {
  private readonly watchers = new Map<string, { watcher: fs.FSWatcher; since: string; events: number }>();

  constructor(private readonly events: EventBus, private readonly limit = 20) {}

  watch(relative: string): { path: string; watching: boolean } {
    const key = path.normalize(relative);
    if (this.watchers.has(key)) return { path: key, watching: true };
    if (this.watchers.size >= this.limit) throw new Error(`At most ${this.limit} folders can be watched`);
    const absolute = workspacePath(relative);
    const root = path.resolve(config.filesRoot);
    const pending = new Map<string, NodeJS.Timeout>();
    const watcher = fs.watch(absolute, { recursive: true }, (kind, name) => {
      const file = name ? path.relative(root, path.join(absolute, String(name))) : key;
      // Editors save in several writes; report each file once per burst.
      clearTimeout(pending.get(file));
      pending.set(file, setTimeout(() => {
        pending.delete(file);
        const entry = this.watchers.get(key);
        if (entry) entry.events++;
        this.events.publish("files.changed", { watch: key, path: file, kind, exists: fs.existsSync(path.join(root, file)) });
      }, 300));
    });
    watcher.on("error", () => this.unwatch(key));
    this.watchers.set(key, { watcher, since: new Date().toISOString(), events: 0 });
    return { path: key, watching: true };
  }

  unwatch(relative: string): boolean {
    const key = path.normalize(relative);
    const entry = this.watchers.get(key);
    if (!entry) return false;
    entry.watcher.close();
    this.watchers.delete(key);
    return true;
  }

  list() {
    return [...this.watchers.entries()].map(([watched, entry]) => ({ path: watched, since: entry.since, changes: entry.events }));
  }

  close(): void {
    for (const key of [...this.watchers.keys()]) this.unwatch(key);
  }
}

export function fileFormatTools(watchers: FileWatchers): JarvisTool[] {
  return [
    defineTool({
      name: "files.read_csv",
      description: "Read a CSV file in the Jarvis workspace as columns and rows.",
      capability: "files.read",
      input: z.object({
        path: z.string().min(1),
        delimiter: z.string().length(1).default(","),
        header: z.boolean().default(true).describe("The first row holds column names"),
        limit: z.number().int().min(1).max(10000).default(500)
      }),
      async execute(value) {
        const rows = parseCsv(await fsp.readFile(workspacePath(value.path), "utf8"), value.delimiter);
        if (!value.header) return { rows: rows.slice(0, value.limit), total: rows.length };
        const [columns = [], ...data] = rows;
        return {
          columns,
          rows: data.slice(0, value.limit).map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i] ?? ""]))),
          total: data.length
        };
      }
    }),
    defineTool({
      name: "files.write_csv",
      description: "Write rows to a CSV file in the Jarvis workspace. Rows may be objects (columns from their keys) or arrays.",
      capability: "files.write",
      input: z.object({
        path: z.string().min(1),
        rows: z.array(z.union([z.record(z.unknown()), z.array(z.unknown())])).min(1),
        columns: z.array(z.string()).optional().describe("Column order, for object rows"),
        delimiter: z.string().length(1).default(",")
      }),
      async execute(value) {
        let table: unknown[][];
        if (value.rows.every(Array.isArray)) {
          table = value.rows as unknown[][];
        } else {
          const records = value.rows.map((row) => (Array.isArray(row) ? Object.fromEntries(row.map((cell, i) => [String(i), cell])) : row));
          const columns = value.columns ?? [...new Set(records.flatMap((row) => Object.keys(row)))];
          table = [columns, ...records.map((row) => columns.map((column) => row[column]))];
        }
        const target = workspacePath(value.path);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await fsp.writeFile(target, toCsv(table, value.delimiter), "utf8");
        return { ok: true, path: value.path, rows: table.length };
      }
    }),
    defineTool({
      name: "files.read_html",
      description: "Read an HTML file in the Jarvis workspace as plain text, with its title and links.",
      capability: "files.read",
      input: z.object({ path: z.string().min(1), maxChars: z.number().int().min(100).max(500000).default(50000) }),
      async execute(value) {
        const page = htmlToText(await fsp.readFile(workspacePath(value.path), "utf8"));
        return { path: value.path, ...page, text: page.text.slice(0, value.maxChars), truncated: page.text.length > value.maxChars };
      }
    }),
    defineTool({
      name: "files.zip",
      description: "Pack files and folders in the Jarvis workspace into a ZIP file.",
      capability: "files.write",
      input: z.object({ paths: z.array(z.string().min(1)).min(1), to: z.string().min(1).describe("The ZIP file to write, such as backup.zip") }),
      async execute(value) {
        const zip = new JSZip();
        let files = 0;
        for (const item of value.paths) {
          files += await addToZip(zip, workspacePath(item), path.basename(workspacePath(item)));
          if (files > MAX_ZIP_ENTRIES) throw new Error(`A ZIP may hold at most ${MAX_ZIP_ENTRIES} files`);
        }
        const target = workspacePath(value.to);
        await fsp.mkdir(path.dirname(target), { recursive: true });
        await new Promise<void>((resolve, reject) => {
          zip.generateNodeStream({ type: "nodebuffer", streamFiles: true, compression: "DEFLATE" })
            .pipe(fs.createWriteStream(target))
            .on("finish", () => resolve())
            .on("error", reject);
        });
        return { ok: true, path: value.to, files, bytes: (await fsp.stat(target)).size };
      }
    }),
    defineTool({
      name: "files.zip.list",
      description: "List what is inside a ZIP file in the Jarvis workspace.",
      capability: "files.read",
      input: z.object({ path: z.string().min(1) }),
      async execute(value) {
        const zip = await JSZip.loadAsync(await fsp.readFile(workspacePath(value.path)));
        return Object.values(zip.files).slice(0, MAX_ZIP_ENTRIES).map((entry) => ({
          name: entry.name,
          type: entry.dir ? "directory" : "file",
          modified: entry.date.toISOString(),
          size: (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? null
        }));
      }
    }),
    defineTool({
      name: "files.unzip",
      description: "Extract a ZIP file into a folder in the Jarvis workspace. Existing files are kept unless overwrite is true.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), to: z.string().min(1), overwrite: z.boolean().default(false) }),
      async execute(value) {
        const zip = await JSZip.loadAsync(await fsp.readFile(workspacePath(value.path)));
        const entries = Object.values(zip.files);
        if (entries.length > MAX_ZIP_ENTRIES) throw new Error(`The ZIP holds more than ${MAX_ZIP_ENTRIES} entries`);
        const destination = workspacePath(value.to);
        let written = 0;
        let skipped = 0;
        let bytes = 0;
        for (const entry of entries) {
          // workspacePath refuses names such as ../../x that would land outside the workspace.
          const target = workspacePath(path.join(value.to, entry.name));
          if (!path.resolve(target).startsWith(path.resolve(destination))) throw new Error(`Unsafe path in ZIP: ${entry.name}`);
          if (entry.dir) {
            await fsp.mkdir(target, { recursive: true });
            continue;
          }
          if (!value.overwrite && fs.existsSync(target)) {
            skipped++;
            continue;
          }
          const data = await entry.async("nodebuffer");
          bytes += data.length;
          if (bytes > MAX_UNZIPPED_BYTES) throw new Error("The ZIP unpacks to more than 1 GB");
          await fsp.mkdir(path.dirname(target), { recursive: true });
          await fsp.writeFile(target, data);
          written++;
        }
        return { ok: true, to: value.to, written, skipped, bytes };
      }
    }),
    defineTool({
      name: "files.rename",
      description: "Rename a file or folder in the Jarvis workspace, keeping it in the same folder.",
      capability: "files.write",
      input: z.object({ path: z.string().min(1), newName: z.string().min(1).describe("The new name only, such as notes-old.txt") }),
      async execute(value) {
        if (/[\\/]/.test(value.newName) || value.newName === "." || value.newName === "..") {
          throw new Error("newName must be a name, not a path; use files.move to move it");
        }
        const source = workspacePath(value.path);
        const target = path.join(path.dirname(source), value.newName);
        workspacePath(path.relative(path.resolve(config.filesRoot), target));
        if (fs.existsSync(target)) throw new Error(`${value.newName} already exists`);
        await fsp.rename(source, target);
        return { ok: true, from: value.path, to: path.relative(path.resolve(config.filesRoot), target) };
      }
    }),
    defineTool({
      name: "files.watch",
      description: "Watch a folder in the Jarvis workspace; each change is published as a files.changed event that routines can trigger on.",
      capability: "files.read",
      input: z.object({ path: z.string().default(".") }),
      async execute(value) {
        return watchers.watch(value.path);
      }
    }),
    defineTool({
      name: "files.unwatch",
      description: "Stop watching a folder.",
      capability: "files.read",
      input: z.object({ path: z.string().default(".") }),
      async execute(value) {
        return { ok: watchers.unwatch(value.path) };
      }
    }),
    defineTool({
      name: "files.watches",
      description: "List the folders being watched for changes.",
      capability: "files.read",
      input: z.object({}),
      async execute() {
        return watchers.list();
      }
    })
  ];
}
