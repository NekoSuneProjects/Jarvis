import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Finding what fills a drive, and cleaning up only what is safe to remove.
 *
 * Safety comes first, in three layers, and each file is checked again just
 * before it is removed:
 *  1. Protected types: documents, text, notes, spreadsheets, keys, wallets,
 *     databases, mail and so on are never removed, wherever they are.
 *  2. Protected places: Documents, Desktop, Pictures, OneDrive, .ssh, password
 *     manager and wallet folders are never touched.
 *  3. Content: small files are read, and any that look like they hold
 *     passwords, keys, tokens, seed phrases or card numbers are kept.
 * Nothing is removed without a plan the owner has looked at and applied.
 * Caches and temp files are deleted; anything of the user's own (old
 * installers in Downloads) goes to the Recycle Bin, so it can be restored.
 */

export const PROTECTED_EXTENSIONS = new Set([
  "txt", "md", "rtf", "doc", "docx", "odt", "pdf", "xls", "xlsx", "ods", "csv", "tsv", "ppt", "pptx", "odp", "pages", "numbers", "key",
  "json", "yaml", "yml", "toml", "ini", "conf", "cfg", "env", "xml", "log1",
  "kdbx", "kdb", "1pif", "opvault", "agilekeychain", "psafe3", "pem", "pfx", "p12", "crt", "cer", "der", "asc", "gpg", "pgp", "ppk", "ovpn", "jks", "keystore",
  "wallet", "dat_wallet", "seed",
  "sqlite", "sqlite3", "db", "mdb", "accdb", "pst", "ost", "eml", "msg", "mbox",
  "jpg", "jpeg", "png", "heic", "raw", "cr2", "nef", "arw", "dng", "psd", "mp4", "mov", "mkv", "wav", "flac",
  "py", "js", "ts", "cs", "cpp", "c", "h", "java", "go", "rs", "dart", "sh", "ps1", "bat",
  "zip.part", "torrent", "vcf", "ics", "kml", "gpx", "sav", "save"
]);

const PROTECTED_SEGMENTS = [
  /[\\/](documents|my documents|desktop|pictures|videos|music|onedrive[^\\/]*|dropbox|google drive|icloud ?drive)([\\/]|$)/i,
  /[\\/]\.(ssh|gnupg|aws|azure|kube|docker[\\/]config|config[\\/]gh)([\\/]|$)/i,
  /[\\/](keepass[^\\/]*|1password|bitwarden|lastpass|dashlane|keeper|enpass)([\\/]|$)/i,
  /[\\/](electrum|exodus|ethereum|bitcoin|monero|metamask|atomic|ledger live|trezor|wasabi ?wallet)([\\/]|$)/i,
  /[\\/](saved games|my games)([\\/]|$)/i,
  /[\\/](windows[\\/]system32|windows[\\/]syswow64|windows[\\/]winsxs|program files[^\\/]*)([\\/]|$)/i,
  /[\\/]\.git([\\/]|$)/i
];

/** Patterns that mark a file as holding secrets. */
const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["password", /\b(pass(word|wd)?|pwd|passcode|pin)\b\s*[:=]\s*\S{4,}/i],
  ["API key or token", /\b(api[_-]?key|secret|token|bearer|client[_-]?secret|access[_-]?key)\b\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{12,}/i],
  ["cloud key", /\b(AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_\-]{35}|sk-[A-Za-z0-9_\-]{20,}|ghp_[A-Za-z0-9]{36}|xox[baprs]-[A-Za-z0-9-]{10,})\b/],
  ["seed phrase", /\b(seed|recovery|mnemonic)\s*(phrase|words?)\b/i],
  ["card number", /\b(?:4\d{3}|5[1-5]\d{2}|3[47]\d{2}|6011)[ -]?\d{4}[ -]?\d{4}[ -]?\d{3,4}\b/],
  ["bank details", /\b(iban|sort code|account number|routing number|swift)\b/i],
  ["login", /\b(username|user ?name|login|e-?mail)\b\s*[:=].{3,}\n?.{0,80}\b(password|pass)\b/i]
];

export interface SafetyVerdict {
  safe: boolean;
  reason?: string;
}

/**
 * Folders Jarvis never reads at all, not even sizes: Windows itself and what keeps
 * it running (recovery, boot, restore points, upgrade files), and the per-user
 * stores where Windows keeps passwords, keys and certificates.
 */
const SYSTEM_DIRS = [
  /^[a-z]:\\(windows|\$recycle\.bin|system volume information|\$winreagent|recovery|boot|\$sysreset|config\.msi|\$windows\.~bt|\$windows\.~ws|\$getcurrent|\$inplace\.~tr|perflogs|documents and settings|msocache|efi)(\\|$)/i,
  /\\appdata\\(roaming|local|locallow)\\microsoft\\(protect|credentials|crypto|systemcertificates|vault|windows\\clipsvc)(\\|$)/i,
  /^[a-z]:\\programdata\\microsoft\\(crypto|protect|windows defender|windows\\systemdata|diagnosis|network\\downloader)(\\|$)/i,
  /^[a-z]:\\users\\(default|default user|all users)(\\|$)/i
];

export function isSystemPath(target: string): boolean {
  const normal = path.resolve(target);
  return process.platform === "win32" && SYSTEM_DIRS.some((pattern) => pattern.test(normal));
}

export function protectedPath(file: string): string | undefined {
  const normal = path.resolve(file);
  if (isSystemPath(normal)) return "a Windows system folder";
  for (const pattern of PROTECTED_SEGMENTS) if (pattern.test(normal)) return "in a protected folder";
  const name = path.basename(normal).toLowerCase();
  // Explorer's own caches end in .db but are not databases of the user's.
  if (/^(thumbcache|iconcache)_[\w]+\.db$/.test(name) && /[\\/]microsoft[\\/]windows[\\/]explorer$/i.test(path.dirname(normal))) return undefined;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (PROTECTED_EXTENSIONS.has(ext)) return `.${ext} files are always kept`;
  if (/(password|passwd|secret|credential|wallet|seed|recovery|private|backup|keys?\b|2fa|otp|tax|invoice|passport|bank)/i.test(name)) return "the name suggests it is important";
  return undefined;
}

/** Reads up to 256 KB of a file and reports what kind of secret it seems to hold. */
export async function secretsIn(file: string, maxBytes = 256 * 1024): Promise<string | undefined> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, "r");
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    const sample = buffer.subarray(0, bytesRead);
    // Binary files are checked for embedded text only roughly; most caches are binary.
    let printable = 0;
    for (const byte of sample.subarray(0, 4096)) if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127)) printable++;
    if (bytesRead && printable / Math.min(bytesRead, 4096) < 0.75) return undefined;
    const text = sample.toString("utf8");
    for (const [label, pattern] of SECRET_PATTERNS) if (pattern.test(text)) return label;
    return undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** The full check for one file, run when planning and again just before removing it. */
export async function checkFile(file: string): Promise<SafetyVerdict> {
  const why = protectedPath(file);
  if (why) return { safe: false, reason: why };
  let stat: import("node:fs").Stats;
  try {
    stat = await fs.lstat(file);
  } catch {
    return { safe: false, reason: "gone" };
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return { safe: false, reason: "not a plain file" };
  if (stat.size <= 2 * 1024 * 1024) {
    const secret = await secretsIn(file);
    if (secret) return { safe: false, reason: `looks like it holds a ${secret}` };
  }
  return { safe: true };
}

// ------------------------------------------------------------ drives and big folders

export async function drives(): Promise<Array<{ drive: string; totalGB: number; freeGB: number; usedPercent: number }>> {
  const roots = process.platform === "win32" ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((d) => `${d}:\\`) : ["/"];
  const out: Array<{ drive: string; totalGB: number; freeGB: number; usedPercent: number }> = [];
  for (const root of roots) {
    try {
      const s = await fs.statfs(root);
      const total = s.blocks * s.bsize;
      if (!total) continue;
      const free = s.bavail * s.bsize;
      out.push({ drive: root, totalGB: +(total / 1e9).toFixed(1), freeGB: +(free / 1e9).toFixed(1), usedPercent: Math.round((1 - free / total) * 100) });
    } catch {
      // No such drive.
    }
  }
  return out;
}

export interface ScanResult {
  root: string;
  scannedFiles: number;
  scannedBytes: number;
  complete: boolean;
  seconds: number;
  folders: Array<{ path: string; bytes: number; files: number }>;
  files: Array<{ path: string; bytes: number; modified: string }>;
  unreadable: number;
}

/** Walks a folder (without following links) and reports the biggest folders and files. */
export async function scanSizes(root: string, options: { seconds?: number; depth?: number; top?: number } = {}): Promise<ScanResult> {
  const started = Date.now();
  const deadline = started + (options.seconds ?? 45) * 1000;
  const depthLimit = options.depth ?? 3;
  const top = options.top ?? 25;
  const folders = new Map<string, { bytes: number; files: number }>();
  const biggest: Array<{ path: string; bytes: number; modified: number }> = [];
  let scannedFiles = 0;
  let scannedBytes = 0;
  let unreadable = 0;
  let complete = true;
  const base = path.resolve(root);
  if (isSystemPath(base)) throw new Error(`${base} is part of Windows: Jarvis does not read it. Scan a drive, Program Files, ProgramData or Users instead.`);
  const credit = (file: string, size: number) => {
    // Add the size to every ancestor up to depthLimit below the root.
    const rel = path.relative(base, path.dirname(file));
    const parts = rel ? rel.split(path.sep) : [];
    for (let i = 1; i <= Math.min(parts.length, depthLimit); i++) {
      const key = path.join(base, ...parts.slice(0, i));
      const entry = folders.get(key) ?? { bytes: 0, files: 0 };
      entry.bytes += size;
      entry.files++;
      folders.set(key, entry);
    }
  };
  const stack = [base];
  while (stack.length) {
    if (Date.now() > deadline) {
      complete = false;
      break;
    }
    const dir = stack.pop()!;
    let handle: import("node:fs").Dir;
    try {
      handle = await fs.opendir(dir, { bufferSize: 256 });
    } catch {
      unreadable++;
      continue;
    }
    try {
      for await (const entry of handle) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue; // Junctions and links are not followed.
        if (entry.isDirectory()) {
          if (!isSystemPath(full)) stack.push(full);
          continue;
        }
        if (!entry.isFile()) continue;
        let size = 0;
        let mtime = 0;
        try {
          const stat = await fs.stat(full);
          size = stat.size;
          mtime = stat.mtimeMs;
        } catch {
          unreadable++;
          continue;
        }
        scannedFiles++;
        scannedBytes += size;
        credit(full, size);
        if (biggest.length < top || size > biggest[biggest.length - 1].bytes) {
          biggest.push({ path: full, bytes: size, modified: mtime });
          biggest.sort((a, b) => b.bytes - a.bytes);
          if (biggest.length > top) biggest.pop();
        }
      }
    } catch {
      unreadable++;
    }
  }
  const sortedFolders = [...folders.entries()].map(([p, v]) => ({ path: p, ...v })).sort((a, b) => b.bytes - a.bytes).slice(0, top * 2);
  return {
    root: base,
    scannedFiles,
    scannedBytes,
    complete,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    folders: sortedFolders,
    files: biggest.map((f) => ({ path: f.path, bytes: f.bytes, modified: new Date(f.modified).toISOString() })),
    unreadable
  };
}

// ------------------------------------------------------------ junk

export interface JunkCategory {
  id: string;
  label: string;
  why: string;
  /** delete: removed for good (caches); recycle: sent to the Recycle Bin. */
  method: "delete" | "recycle";
  /** Files younger than this are left alone (in use, or just downloaded). */
  minAgeDays: number;
  folders: string[];
  /** Only files whose names match (for categories inside folders with other things). */
  match?: RegExp;
  /** Not picked unless asked for by name. */
  optIn?: boolean;
}

function globDirs(parent: string, inner: string[]): Promise<string[]> {
  return fs.readdir(parent, { withFileTypes: true }).then(
    (entries) => entries.filter((e) => e.isDirectory()).map((e) => path.join(parent, e.name, ...inner)),
    () => []
  );
}

export async function junkCategories(env: NodeJS.ProcessEnv = process.env): Promise<JunkCategory[]> {
  const local = env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  const roaming = env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
  const programData = env.ProgramData ?? "C:\\ProgramData";
  const home = env.USERPROFILE ?? os.homedir();
  const chromium = async (vendor: string) => {
    const profiles = await globDirs(path.join(local, vendor, "User Data"), []);
    return profiles.flatMap((p) => ["Cache", "Code Cache", "GPUCache", path.join("Service Worker", "CacheStorage")].map((c) => path.join(p, c)));
  };
  return [
    { id: "temp", label: "Your temp files", why: "Left behind by installers and apps; Windows does not need them.", method: "delete", minAgeDays: 2, folders: [env.TEMP ?? path.join(local, "Temp")] },
    {
      id: "browser-cache",
      label: "Browser caches",
      why: "Copies of web pages and images; browsers download them again. Sign-ins, history and passwords are not in these folders.",
      method: "delete",
      minAgeDays: 0,
      folders: [
        ...(await chromium(path.join("Google", "Chrome"))),
        ...(await chromium(path.join("Microsoft", "Edge"))),
        ...(await chromium(path.join("BraveSoftware", "Brave-Browser"))),
        ...(await globDirs(path.join(local, "Mozilla", "Firefox", "Profiles"), ["cache2"])),
        path.join(local, "NekoSuneJarvis", "Browser", "EBWebView", "Default", "Cache")
      ]
    },
    { id: "app-cache", label: "App caches", why: "Caches of Discord, Teams, VS Code and similar apps; they rebuild them.", method: "delete", minAgeDays: 1, folders: [
      path.join(roaming, "discord", "Cache"), path.join(roaming, "discord", "Code Cache"),
      path.join(roaming, "Code", "Cache"), path.join(roaming, "Code", "CachedData"), path.join(roaming, "Microsoft", "Teams", "Cache")
    ] },
    { id: "shader-cache", label: "Graphics shader caches", why: "NVIDIA, AMD and DirectX shader caches. Safe, but games stutter and load slower for a while as they rebuild them.", method: "delete", minAgeDays: 7, folders: [
      path.join(local, "D3DSCache"), path.join(local, "NVIDIA", "DXCache"), path.join(local, "NVIDIA", "GLCache"), path.join(local, "AMD", "DxCache")
    ], optIn: true },
    { id: "spotify-cache", label: "Spotify cache", why: "Spotify's stream cache, including songs downloaded for offline listening: they download again when played.", method: "delete", minAgeDays: 1, folders: [path.join(local, "Spotify", "Data")], optIn: true },
    { id: "crash-dumps", label: "Crash dumps and error reports", why: "Memory dumps saved when apps crashed, and Windows error reports already sent.", method: "delete", minAgeDays: 7, folders: [
      path.join(local, "CrashDumps"),
      path.join(programData, "Microsoft", "Windows", "WER", "ReportArchive"), path.join(programData, "Microsoft", "Windows", "WER", "ReportQueue"), path.join(local, "Microsoft", "Windows", "WER")
    ], match: /\.(dmp|mdmp|hdmp|wer|cab|etl)$|^Report/i },
    { id: "thumbnails", label: "Thumbnail cache", why: "Explorer's picture previews; it makes them again.", method: "delete", minAgeDays: 0, folders: [path.join(local, "Microsoft", "Windows", "Explorer")], match: /^(thumbcache|iconcache)_.*\.db$/i },
    { id: "dev-cache", label: "Developer caches", why: "npm, pip, yarn and NuGet download caches; packages download again when needed.", method: "delete", minAgeDays: 7, folders: [
      path.join(local, "npm-cache"), path.join(roaming, "npm-cache"), path.join(local, "pip", "Cache"), path.join(local, "Yarn", "Cache"),
      path.join(local, "NuGet", "v3-cache"), path.join(local, "pnpm-cache"), path.join(home, ".gradle", "caches")
    ], optIn: true },
    { id: "old-installers", label: "Old installers in Downloads", why: "Setup files over 30 days old. Your own files, so they go to the Recycle Bin and can be restored.", method: "recycle", minAgeDays: 30, folders: [path.join(home, "Downloads")], match: /\.(exe|msi|msix|msixbundle|appx)$/i, optIn: true }
  ];
}

/** Big things that are not junk but often surprise people; reported, never removed. */
export async function bigSystemItems(): Promise<Array<{ item: string; bytes: number; advice: string }>> {
  const out: Array<{ item: string; bytes: number; advice: string }> = [];
  const root = process.env.SystemDrive ? `${process.env.SystemDrive}\\` : "C:\\";
  const local = process.env.LOCALAPPDATA ?? "";
  const known: Array<[string, string]> = [
    [path.join(root, "hiberfil.sys"), "Hibernation file. Turning hibernation off (powercfg /h off, as administrator) frees it, but disables Fast Startup."],
    [path.join(root, "pagefile.sys"), "Virtual memory. Leave it: Windows manages it."],
    [path.join(root, "swapfile.sys"), "Used by Store apps. Leave it."],
    [path.join(local, "Docker", "wsl", "data", "ext4.vhdx"), "Docker's disk. 'docker system prune' in Docker frees space inside it."],
    [path.join(local, "Docker", "wsl", "disk", "docker_data.vhdx"), "Docker's disk. 'docker system prune' frees space inside it."]
  ];
  for (const [item, advice] of known) {
    const stat = await fs.stat(item).catch(() => null);
    if (stat) out.push({ item, bytes: stat.size, advice });
  }
  for (const dir of await globDirs(path.join(local, "Packages"), ["LocalState"])) {
    const vhdx = path.join(dir, "ext4.vhdx");
    const stat = await fs.stat(vhdx).catch(() => null);
    if (stat) out.push({ item: vhdx, bytes: stat.size, advice: "A WSL Linux disk. Clean inside Linux, then compact it with 'wsl --manage <distro> --set-sparse true' or Optimize-VHD." });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

export interface PlannedFile {
  path: string;
  bytes: number;
  mtime: number;
}

export interface CleanupPlan {
  id: string;
  created: number;
  categories: Array<{ id: string; label: string; why: string; method: "delete" | "recycle"; partial: boolean; bytes: number; files: number; kept: number; keptReasons: Record<string, number> }>;
  files: Map<string, PlannedFile[]>;
  totalBytes: number;
}

async function collect(folder: string, category: JunkCategory, deadline: number, into: PlannedFile[], kept: Record<string, number>) {
  const minMtime = Date.now() - category.minAgeDays * 86_400_000;
  const stack = [folder];
  while (stack.length && Date.now() < deadline && into.length < 200_000) {
    const dir = stack.pop()!;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && isSystemPath(full)) continue;
      if (entry.isDirectory()) {
        // Downloads is scanned only at the top level: subfolders are the user's.
        if (category.id !== "old-installers") stack.push(full);
        continue;
      }
      if (!entry.isFile() || (category.match && !category.match.test(entry.name))) continue;
      const stat = await fs.stat(full).catch(() => null);
      if (!stat) continue;
      if (stat.mtimeMs > minMtime) {
        kept["too new"] = (kept["too new"] ?? 0) + 1;
        continue;
      }
      const why = protectedPath(full);
      if (why) {
        kept[why] = (kept[why] ?? 0) + 1;
        continue;
      }
      into.push({ path: full, bytes: stat.size, mtime: stat.mtimeMs });
    }
  }
}

export class StorageCleaner {
  private plans = new Map<string, CleanupPlan>();

  /** Looks through the junk places and lists what could go. Removes nothing. */
  async plan(options: { categories?: string[]; seconds?: number } = {}): Promise<CleanupPlan> {
    const all = await junkCategories();
    const chosen = options.categories?.length ? all.filter((c) => options.categories!.includes(c.id)) : all.filter((c) => !c.optIn);
    const end = Date.now() + (options.seconds ?? 60) * 1000;
    const plan: CleanupPlan = { id: randomUUID().slice(0, 8), created: Date.now(), categories: [], files: new Map(), totalBytes: 0 };
    for (const [index, category] of chosen.entries()) {
      const files: PlannedFile[] = [];
      const kept: Record<string, number> = {};
      // Each category gets a fair share of the time left, so one huge temp folder cannot starve the rest.
      const deadline = Date.now() + Math.max(8000, (end - Date.now()) / (chosen.length - index));
      for (const folder of category.folders) await collect(folder, category, deadline, files, kept);
      const partial = Date.now() >= deadline;
      // Text-like small files are read now, so the plan shows what will be kept.
      const checked: PlannedFile[] = [];
      for (const file of files) {
        if (file.bytes <= 2 * 1024 * 1024 && /\.(log|tmp|bak|old|out)$/i.test(file.path)) {
          const secret = await secretsIn(file.path);
          if (secret) {
            kept[`holds a ${secret}`] = (kept[`holds a ${secret}`] ?? 0) + 1;
            continue;
          }
        }
        checked.push(file);
      }
      const bytes = checked.reduce((sum, f) => sum + f.bytes, 0);
      plan.files.set(category.id, checked);
      plan.totalBytes += bytes;
      plan.categories.push({ id: category.id, label: category.label, why: category.why, method: category.method, partial, bytes, files: checked.length, kept: Object.values(kept).reduce((a, b) => a + b, 0), keptReasons: kept });
    }
    this.plans.set(plan.id, plan);
    // Plans go stale: only the last few are kept, for 30 minutes.
    for (const [id, old] of this.plans) if (Date.now() - old.created > 30 * 60_000 || this.plans.size > 5) this.plans.delete(id);
    return plan;
  }

  get(id: string) {
    return this.plans.get(id);
  }

  /**
   * Removes the files of a plan, checking each one again first: still there,
   * not changed since the plan, not protected, not holding secrets, not in use.
   */
  async apply(id: string, categories?: string[], options: { stopped?: () => boolean } = {}) {
    const plan = this.plans.get(id);
    if (!plan) throw new Error("That cleanup plan has expired. Make a new one with storage.cleanup.plan.");
    const definitions = new Map((await junkCategories()).map((c) => [c.id, c]));
    const results: Array<{ id: string; label: string; removed: number; freedBytes: number; skipped: Record<string, number> }> = [];
    for (const entry of plan.categories) {
      if (categories?.length && !categories.includes(entry.id)) continue;
      const method = definitions.get(entry.id)?.method ?? "delete";
      const skipped: Record<string, number> = {};
      const skip = (why: string) => (skipped[why] = (skipped[why] ?? 0) + 1);
      let removed = 0;
      let freed = 0;
      const toRecycle: PlannedFile[] = [];
      for (const file of plan.files.get(entry.id) ?? []) {
        if (options.stopped?.()) {
          skip("stopped");
          continue;
        }
        const stat = await fs.lstat(file.path).catch(() => null);
        if (!stat) {
          skip("already gone");
          continue;
        }
        if (Math.abs(stat.mtimeMs - file.mtime) > 1000) {
          skip("changed since the plan");
          continue;
        }
        const verdict = await checkFile(file.path);
        if (!verdict.safe) {
          skip(verdict.reason ?? "protected");
          continue;
        }
        if (method === "recycle") {
          toRecycle.push(file);
          continue;
        }
        try {
          await fs.rm(file.path, { force: false });
          removed++;
          freed += file.bytes;
        } catch {
          skip("in use or no access");
        }
      }
      if (toRecycle.length) {
        const done = await recycle(toRecycle.map((f) => f.path));
        for (const file of toRecycle) {
          if (done.has(file.path)) {
            removed++;
            freed += file.bytes;
          } else skip("could not move to the Recycle Bin");
        }
      }
      // Empty folders left in temp places are tidied too (never in Downloads).
      if (method === "delete") for (const folder of definitions.get(entry.id)?.folders ?? []) await removeEmptyDirs(folder, true);
      results.push({ id: entry.id, label: entry.label, removed, freedBytes: freed, skipped });
    }
    this.plans.delete(id);
    return { freedBytes: results.reduce((s, r) => s + r.freedBytes, 0), results };
  }
}

async function removeEmptyDirs(dir: string, isRoot: boolean): Promise<boolean> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  let empty = true;
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      if (!(await removeEmptyDirs(path.join(dir, entry.name), false))) empty = false;
    } else empty = false;
  }
  if (empty && !isRoot) {
    try {
      await fs.rmdir(dir);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function powershell(script: string, env: Record<string, string> = {}, timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout, env: { ...process.env, ...env }, maxBuffer: 8 << 20 }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout))
    )
  );
}

/** Sends files to the Recycle Bin; returns the ones that went. */
export async function recycle(files: string[]): Promise<Set<string>> {
  if (process.platform !== "win32" || !files.length) return new Set();
  const list = path.join(os.tmpdir(), `jarvis-recycle-${randomUUID()}.txt`);
  await fs.writeFile(list, files.join("\n"), "utf8");
  try {
    const out = await powershell(
      "Add-Type -AssemblyName Microsoft.VisualBasic; foreach($f in Get-Content -LiteralPath $env:JARVIS_LIST -Encoding UTF8){ try { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($f,'OnlyErrorDialogs','SendToRecycleBin'); [Console]::Out.WriteLine('OK ' + $f) } catch {} }",
      { JARVIS_LIST: list }
    );
    return new Set(out.split(/\r?\n/).filter((l) => l.startsWith("OK ")).map((l) => l.slice(3)));
  } finally {
    await fs.rm(list, { force: true });
  }
}

export async function recycleBinSize(): Promise<{ items: number; bytes: number }> {
  if (process.platform !== "win32") return { items: 0, bytes: 0 };
  const out = await powershell("$s=(New-Object -ComObject Shell.Application).NameSpace(10); $n=0; $b=[int64]0; foreach($i in $s.Items()){ $n++; $b+=[int64]$i.ExtendedProperty('Size') }; @{items=$n; bytes=$b} | ConvertTo-Json -Compress", {}, 60_000);
  return JSON.parse(out.trim() || '{"items":0,"bytes":0}');
}

export async function emptyRecycleBin(drive?: string): Promise<void> {
  if (process.platform !== "win32") throw new Error("Needs Windows");
  const letter = drive?.match(/^[a-z]/i)?.[0];
  await powershell(letter ? `Clear-RecycleBin -DriveLetter ${letter} -Force -ErrorAction Stop` : "Clear-RecycleBin -Force -ErrorAction Stop");
}

/** What a file or folder is, and whether it is safe to remove, from reading it. */
export async function inspectPath(target: string) {
  const full = path.resolve(target);
  if (isSystemPath(full)) {
    return { path: full, kind: "system", safeToRemove: false, keepBecause: "Part of Windows or where it keeps passwords and keys: Jarvis does not read it. Use Windows Disk Cleanup (cleanmgr) or Storage Sense for Windows' own temporary files." };
  }
  const stat = await fs.lstat(full);
  if (stat.isFile()) {
    const verdict = await checkFile(full);
    const ext = path.extname(full).toLowerCase();
    let preview: string | undefined;
    if (stat.size < 2 * 1024 * 1024 && /^\.(log|txt|md|json|xml|ini|cfg|csv|yml|yaml)$/.test(ext) && verdict.safe) {
      preview = (await fs.readFile(full, "utf8")).slice(0, 1500);
    }
    return { path: full, kind: "file", bytes: stat.size, modified: stat.mtime.toISOString(), safeToRemove: verdict.safe, keepBecause: verdict.reason, preview: verdict.safe ? preview : undefined };
  }
  const scan = await scanSizes(full, { seconds: 20, depth: 1, top: 15 });
  const byExt = new Map<string, { files: number; bytes: number }>();
  let sensitive = 0;
  let protectedFiles = 0;
  let newest = 0;
  const started = Date.now();
  const stack = [full];
  let seen = 0;
  while (stack.length && Date.now() - started < 15_000 && seen < 20_000) {
    const dir = stack.pop()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const p = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(p);
        continue;
      }
      seen++;
      const s = await fs.stat(p).catch(() => null);
      if (!s) continue;
      newest = Math.max(newest, s.mtimeMs);
      const ext = path.extname(entry.name).toLowerCase() || "(none)";
      const e = byExt.get(ext) ?? { files: 0, bytes: 0 };
      e.files++;
      e.bytes += s.size;
      byExt.set(ext, e);
      if (protectedPath(p)) protectedFiles++;
      else if (s.size < 512 * 1024 && sensitive < 50 && (await secretsIn(p, 64 * 1024))) sensitive++;
    }
  }
  const categories = await junkCategories();
  const knownJunk = categories.find((c) => c.folders.some((f) => full.toLowerCase().startsWith(path.resolve(f).toLowerCase())));
  return {
    path: full,
    kind: "folder",
    bytes: scan.scannedBytes,
    files: scan.scannedFiles,
    newestChange: newest ? new Date(newest).toISOString() : null,
    knownJunk: knownJunk ? { category: knownJunk.id, label: knownJunk.label, why: knownJunk.why } : null,
    protectedFolder: protectedPath(path.join(full, "x.bin")) ?? null,
    protectedFiles,
    filesWithSecrets: sensitive,
    types: [...byExt.entries()].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12).map(([ext, v]) => ({ ext, ...v })),
    biggest: scan.folders.slice(0, 10)
  };
}
