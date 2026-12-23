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
  /[\\/](windows[\\/]system32|windows[\\/]syswow64|windows[\\/]winsxs)([\\/]|$)/i,
  /[\\/]\.git([\\/]|$)/i
];

/** Program folders: only logs, crash dumps and caches that a cleaning rule names are ever removed there. */
const PROGRAM_FILES = /[\\/]program files[^\\/]*([\\/]|$)/i;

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
  /^[a-z]:\\users\\(default|default user|all users)(\\|$)/i,
  /^[a-z]:\\program files[^\\]*\\(windowsapps|modifiablewindowsapps|windows defender[^\\]*|windows nt|common files\\microsoft shared)(\\|$)/i
];

export function isSystemPath(target: string): boolean {
  const normal = path.resolve(target);
  return process.platform === "win32" && SYSTEM_DIRS.some((pattern) => pattern.test(normal));
}

export interface ProtectOptions {
  /** A cleaning rule for a program's own logs or caches inside Program Files. */
  allowProgramFiles?: boolean;
  /** Extensions a rule may remove even though they are normally kept (Steam and OBS write logs as .txt). Content is still checked. */
  allowExt?: string[];
}

export function protectedPath(file: string, options: ProtectOptions = {}): string | undefined {
  const normal = path.resolve(file);
  if (isSystemPath(normal)) return "a Windows system folder";
  for (const pattern of PROTECTED_SEGMENTS) if (pattern.test(normal)) return "in a protected folder";
  if (!options.allowProgramFiles && PROGRAM_FILES.test(normal)) return "in a protected folder";
  const name = path.basename(normal).toLowerCase();
  // Explorer's own caches end in .db but are not databases of the user's.
  if (/^(thumbcache|iconcache)_[\w]+\.db$/.test(name) && /[\\/]microsoft[\\/]windows[\\/]explorer$/i.test(path.dirname(normal))) return undefined;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  if (PROTECTED_EXTENSIONS.has(ext) && !options.allowExt?.includes(ext)) return `.${ext} files are always kept`;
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
    for (const [label, pattern] of SECRET_PATTERNS) {
      if (label === "card number") {
        // Long IDs in logs look like card numbers; a real one passes the Luhn check.
        if ([...text.matchAll(new RegExp(pattern.source, "g"))].some((m) => luhn(m[0]))) return label;
        continue;
      }
      if (pattern.test(text)) return label;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export function luhn(value: string) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 13 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** The full check for one file, run when planning and again just before removing it. */
export async function checkFile(file: string, options: ProtectOptions = {}): Promise<SafetyVerdict> {
  const why = protectedPath(file, options);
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

// ------------------------------------------------------------ junk found anywhere

/** Folders holding databases whose ".log" files are part of the data (Chrome LevelDB, IndexedDB...). */
const DATABASE_DIRS = /[\\/](leveldb|indexeddb|local storage|session storage|databases?|transactions?|journals?|wal|blob_storage|sqlite)([\\/]|$)/i;
const LOG_DIRS = /[\\/](logs?|logfiles?|logbackups|log backups|diagnostics?|traces?)([\\/]|$)/i;
const CRASH_DIRS = /[\\/](crash ?dumps?|crash ?reports?|crashes|crashpad[\\/](reports|completed|pending|attachments)|dumps|minidumps?)([\\/]|$)/i;

/** Cheap test on the path alone, so the finders only look closer at files that could be leftovers. */
export function mightBeJunk(file: string) {
  return /\.(dmp|mdmp|hdmp|log|etl|tmp|temp|chk)$|\.log\./i.test(file) || CRASH_DIRS.test(path.dirname(file) + path.sep);
}

export type JunkKind = "crash dump" | "crash report" | "old log" | "temp file" | "disk check fragment";

/**
 * Says whether a file on any drive (C:, D:, a USB or network drive) is the kind
 * of leftover a cleaner removes: crash dumps, crash reports, old logs, stale temp
 * files and chkdsk fragments. Only by name, place and age: protectedPath and the
 * content check still decide whether it may go.
 */
export function classifyJunk(file: string, mtimeMs: number, now = Date.now()): JunkKind | undefined {
  const dir = path.dirname(file);
  const name = path.basename(file);
  const days = (now - mtimeMs) / 86_400_000;
  if (DATABASE_DIRS.test(dir + path.sep)) return undefined;
  if (/^file\d{4}\.chk$/i.test(name) && /[\\/]found\.\d{3}$/i.test(dir)) return "disk check fragment";
  if (/\.(dmp|mdmp|hdmp)$/i.test(name)) return days >= 7 ? "crash dump" : undefined;
  if (CRASH_DIRS.test(dir + path.sep)) return days >= 14 && !/\.(exe|dll)$/i.test(name) ? "crash report" : undefined;
  const isLog = /\.(log|etl)$|\.log\.(\d+|old|bak|prev)$|\.log\.\d{4}-?\d\d-?\d\d/i.test(name) && !/^\d+\.log$/i.test(name);
  if (isLog) {
    if (LOG_DIRS.test(dir + path.sep)) return days >= 30 ? "old log" : undefined;
    return days >= 90 ? "old log" : undefined;
  }
  if (/\.(tmp|temp)$/i.test(name) || /^~.*\.tmp$/i.test(name)) return days >= 14 ? "temp file" : undefined;
  return undefined;
}

// ------------------------------------------------------------ drives and big folders

export interface DriveInfo {
  drive: string;
  totalGB: number;
  freeGB: number;
  usedPercent: number;
  /** local, removable (USB), network, optical or ram. */
  kind?: string;
  label?: string;
  /** For a network drive: the share it is mapped to. */
  share?: string;
}

const DRIVE_KINDS: Record<number, string> = { 2: "removable", 3: "local", 4: "network", 5: "optical", 6: "ram" };

/** Every drive: local disks, USB drives and mapped network drives. */
export async function drives(): Promise<DriveInfo[]> {
  if (process.platform === "win32") {
    try {
      const out = await powershell("Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,ProviderName,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress", {}, 20_000);
      const parsed = JSON.parse(out.trim() || "[]");
      const list: any[] = Array.isArray(parsed) ? parsed : [parsed];
      const result: DriveInfo[] = [];
      for (const d of list) {
        const total = Number(d.Size) || 0;
        if (!total) continue;
        const free = Number(d.FreeSpace) || 0;
        result.push({
          drive: `${d.DeviceID}\\`,
          totalGB: +(total / 1e9).toFixed(1),
          freeGB: +(free / 1e9).toFixed(1),
          usedPercent: Math.round((1 - free / total) * 100),
          kind: DRIVE_KINDS[Number(d.DriveType)] ?? "other",
          label: d.VolumeName || undefined,
          share: d.ProviderName || undefined
        });
      }
      if (result.length) return result;
    } catch {
      // Fall back to asking each letter.
    }
  }
  const roots = process.platform === "win32" ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((d) => `${d}:\\`) : ["/"];
  const out: DriveInfo[] = [];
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
  /** Leftovers seen on the way (crash dumps, old logs, stale temp files), safe kinds only. */
  junk: { bytes: number; files: number; kinds: Array<{ kind: JunkKind; files: number; bytes: number; examples: string[] }> };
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
  const junk = new Map<JunkKind, { files: number; bytes: number; examples: string[] }>();
  const now = Date.now();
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
        const kind = classifyJunk(full, mtime, now);
        if (kind && !protectedPath(full, { allowProgramFiles: true })) {
          const entry = junk.get(kind) ?? { files: 0, bytes: 0, examples: [] };
          entry.files++;
          entry.bytes += size;
          if (entry.examples.length < 3) entry.examples.push(full);
          junk.set(kind, entry);
        }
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
    unreadable,
    junk: {
      bytes: [...junk.values()].reduce((sum, j) => sum + j.bytes, 0),
      files: [...junk.values()].reduce((sum, j) => sum + j.files, 0),
      kinds: [...junk.entries()].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.bytes - a.bytes)
    }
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
  /** Decides per file instead of match and minAgeDays (the any-drive finder). */
  test?: (file: string, mtimeMs: number) => boolean;
  /** Skips files by path before reading their details (speed, for whole-drive walks). */
  prefilter?: (file: string) => boolean;
  /** Only the files directly in the folders, not in subfolders (Downloads). */
  topLevelOnly?: boolean;
  /** Where it shows in the plan: Windows-wide places, one program, or found on a drive. */
  group?: "general" | "programs" | "found";
  protect?: ProtectOptions;
}

/** Everything a cleaner can find on one folder or drive (D:, a USB stick, \\\\server\\share). */
export function foundJunkCategory(root: string): JunkCategory {
  const base = path.resolve(root);
  return {
    id: `found:${base}`,
    label: `Leftovers on ${base}`,
    why: "Crash dumps, crash reports, logs over 30 days old (90 outside log folders), temp files over 14 days old and chkdsk fragments, found by walking the drive.",
    method: "delete",
    minAgeDays: 0,
    folders: [base],
    test: (file, mtime) => classifyJunk(file, mtime) !== undefined,
    prefilter: mightBeJunk,
    group: "found",
    protect: { allowProgramFiles: true }
  };
}

async function exists(target: string) {
  return fs.access(target).then(() => true, () => false);
}

function regValue(key: string, name: string): Promise<string | undefined> {
  if (process.platform !== "win32") return Promise.resolve(undefined);
  return new Promise((resolve) =>
    execFile("reg.exe", ["query", key, "/v", name], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
      const match = !error && /REG_\w+\s+(.+)$/m.exec(String(stdout));
      resolve(match ? match[1].trim() : undefined);
    })
  );
}

/** Steam's folder and every Steam library (other drives included). */
export async function steamFolders(): Promise<{ root?: string; libraries: string[] }> {
  const fromReg = (await regValue("HKCU\\Software\\Valve\\Steam", "SteamPath"))?.replace(/\//g, "\\");
  const candidates = [fromReg, "C:\\Program Files (x86)\\Steam", "C:\\Program Files\\Steam"].filter(Boolean) as string[];
  let root: string | undefined;
  for (const c of candidates) if (await exists(path.join(c, "steamapps"))) { root = c; break; }
  if (!root) return { libraries: [] };
  const vdf = await fs.readFile(path.join(root, "steamapps", "libraryfolders.vdf"), "utf8").catch(() => "");
  const libraries = new Set([root]);
  for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(match[1].replace(/\\\\/g, "\\"));
  return { root, libraries: [...libraries] };
}

/**
 * Per-program rules in the spirit of CCleaner's application list: each one names a
 * program's own logs, crash reports and caches. Only rules whose folders exist on
 * this PC are offered.
 */
export async function programJunk(env: NodeJS.ProcessEnv = process.env): Promise<JunkCategory[]> {
  const home = env.USERPROFILE ?? os.homedir();
  const local = env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
  const roaming = env.APPDATA ?? path.join(home, "AppData", "Roaming");
  const localLow = path.join(home, "AppData", "LocalLow");
  const programData = env.ProgramData ?? "C:\\ProgramData";
  const pf = env.ProgramFiles ?? "C:\\Program Files";
  const pf86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const systemDrive = `${env.SystemDrive ?? "C:"}\\`;
  const chromiumCache = (dir: string) => ["Cache", "Code Cache", "GPUCache", "DawnCache", "DawnGraphiteCache", "DawnWebGPUCache"].map((c) => path.join(dir, c));
  const steam = await steamFolders();
  const letters = (await drives().catch(() => [])).filter((d) => d.kind !== "network" && d.kind !== "optical").map((d) => d.drive);
  const scRoots = [path.join(pf, "Roberts Space Industries", "StarCitizen"), ...letters.flatMap((d) => [path.join(d, "Roberts Space Industries", "StarCitizen"), path.join(d, "Program Files", "Roberts Space Industries", "StarCitizen"), path.join(d, "Games", "Roberts Space Industries", "StarCitizen")])];
  const scChannels = (await Promise.all([...new Set(scRoots)].map((r) => globDirs(r, [])))).flat();
  const logs = "Its own log files over two weeks old; it writes new ones every time it runs.";
  const crashes = "Crash reports and memory dumps it saved when it crashed, over a week old.";
  const cache = "Its download and web cache; it rebuilds it.";
  const rules: Array<Omit<JunkCategory, "method" | "group"> & { method?: JunkCategory["method"] }> = [
    { id: "app-steam", label: "Steam: logs, crash dumps and web cache", why: `${logs} ${cache}`, minAgeDays: 14, protect: { allowProgramFiles: true, allowExt: ["txt"] }, match: /\.(txt|log|dmp|mdmp)$|^[0-9a-f]{16,}$|^f_[0-9a-f]+$|^data_\d$|^index$/i,
      folders: steam.root ? [path.join(steam.root, "logs"), path.join(steam.root, "dumps"), path.join(steam.root, "appcache", "httpcache"), ...chromiumCache(path.join(local, "Steam", "htmlcache"))] : [] },
    { id: "app-star-citizen", label: "Star Citizen and RSI Launcher: old logs and crash reports", why: "Backups of old Game.log files, crash reports and the launcher's logs and web cache. Game.log of the last session and your settings are kept.", minAgeDays: 7, protect: { allowProgramFiles: true },
      folders: [...scChannels.flatMap((c) => [path.join(c, "logbackups"), path.join(c, "Crashes")]), path.join(roaming, "rsilauncher", "logs"), ...chromiumCache(path.join(roaming, "rsilauncher"))] },
    { id: "app-epic", label: "Epic Games Launcher: logs, crashes and web cache", why: `${logs} ${cache}`, minAgeDays: 14,
      folders: [path.join(local, "EpicGamesLauncher", "Saved", "Logs"), path.join(local, "EpicGamesLauncher", "Saved", "Crashes"), ...(await globDirs(path.join(local, "EpicGamesLauncher", "Saved"), [])).filter((d) => /webcache/i.test(d))] },
    { id: "app-battlenet", label: "Battle.net: logs and cache", why: `${logs} ${cache}`, minAgeDays: 14, folders: [path.join(local, "Battle.net", "Cache"), path.join(local, "Battle.net", "Logs"), path.join(programData, "Battle.net", "Agent", "Logs")] },
    { id: "app-ea", label: "EA app: logs", why: logs, minAgeDays: 14, folders: [path.join(local, "Electronic Arts", "EA Desktop", "Logs"), path.join(programData, "EA Desktop", "Logs")] },
    { id: "app-ubisoft", label: "Ubisoft Connect: logs and crashes", why: `${logs} ${crashes}`, minAgeDays: 14, protect: { allowProgramFiles: true }, folders: [path.join(pf86, "Ubisoft", "Ubisoft Game Launcher", "logs"), path.join(pf86, "Ubisoft", "Ubisoft Game Launcher", "crashes")] },
    { id: "app-gog", label: "GOG Galaxy: logs and web cache", why: `${logs} ${cache}`, minAgeDays: 14, folders: [path.join(programData, "GOG.com", "Galaxy", "logs"), path.join(programData, "GOG.com", "Galaxy", "webcache")] },
    { id: "app-vrchat", label: "VRChat: old output logs", why: "VRChat writes a new output_log every session. Logs over two weeks old go (VRCX keeps its own history in its database).", minAgeDays: 14, protect: { allowExt: ["txt"] }, match: /^output_log_.*\.txt$/i, topLevelOnly: true, folders: [path.join(localLow, "VRChat", "VRChat")] },
    { id: "app-obs", label: "OBS Studio: old logs and crash reports", why: `${logs} ${crashes}`, minAgeDays: 14, protect: { allowExt: ["txt"] }, match: /\.(txt|log)$/i, folders: [path.join(roaming, "obs-studio", "logs"), path.join(roaming, "obs-studio", "crashes")] },
    { id: "app-discord", label: "Discord: logs and GPU cache", why: `${logs} ${cache}`, minAgeDays: 7, folders: [path.join(roaming, "discord", "GPUCache"), path.join(roaming, "discord", "DawnCache"), path.join(roaming, "discord", "logs"), path.join(local, "Discord", "logs")] },
    { id: "app-slack", label: "Slack: logs and cache", why: `${logs} ${cache}`, minAgeDays: 7, folders: [...chromiumCache(path.join(roaming, "Slack")), path.join(roaming, "Slack", "logs")] },
    { id: "app-teams", label: "Microsoft Teams: logs and cache", why: `${logs} ${cache}`, minAgeDays: 7, folders: [path.join(local, "Packages", "MSTeams_8wekyb3d8bbwe", "LocalCache", "Microsoft", "MSTeams", "Logs"), ...chromiumCache(path.join(local, "Packages", "MSTeams_8wekyb3d8bbwe", "LocalCache", "Microsoft", "MSTeams", "EBWebView", "Default"))] },
    { id: "app-zoom", label: "Zoom: logs", why: logs, minAgeDays: 14, folders: [path.join(roaming, "Zoom", "logs")] },
    { id: "app-vscode", label: "VS Code: logs and old extension downloads", why: "Old session logs and extension packages it already installed.", minAgeDays: 14, folders: [path.join(roaming, "Code", "logs"), path.join(roaming, "Code", "CachedExtensionVSIXs"), path.join(roaming, "Code", "GPUCache")] },
    { id: "app-unity", label: "Unity: old editor and hub logs", why: logs, minAgeDays: 14, match: /\.log$/i, folders: [path.join(local, "Unity", "Editor"), path.join(roaming, "UnityHub", "logs")] },
    { id: "app-java", label: "Java: applet and Web Start cache", why: cache, minAgeDays: 7, folders: [path.join(localLow, "Sun", "Java", "Deployment", "cache")] },
    { id: "app-nvidia", label: "NVIDIA and AMD: old driver installers", why: "Driver packages already installed: the NVIDIA app's downloads and the files the installers unpack to C:\\NVIDIA and C:\\AMD. New drivers download again when needed.", minAgeDays: 14,
      protect: { allowExt: ["xml", "json", "txt", "ini", "cfg", "inf", "cat", "log1"] },
      folders: [path.join(programData, "NVIDIA Corporation", "Downloader"), path.join(systemDrive, "NVIDIA"), path.join(systemDrive, "AMD")] },
    { id: "app-adobe-media-cache", label: "Adobe: media cache", why: "Premiere and After Effects preview files; they are made again when a project opens (slower first open).", minAgeDays: 7, optIn: true, folders: [path.join(roaming, "Adobe", "Common", "Media Cache Files"), path.join(roaming, "Adobe", "Common", "Media Cache")] },
    { id: "app-vrchat-cache", label: "VRChat: avatar and world cache", why: "Downloaded avatars and worlds; they download again when you meet them (slower loading for a while).", minAgeDays: 3, optIn: true, folders: [path.join(localLow, "VRChat", "VRChat", "Cache-WindowsPlayer")] },
    { id: "app-steam-shaders", label: "Steam: game shader caches (all libraries)", why: "Pre-built game shaders on every Steam drive; games rebuild them (stutter at first).", minAgeDays: 14, optIn: true, protect: { allowProgramFiles: true }, folders: steam.libraries.map((l) => path.join(l, "steamapps", "shadercache")) }
  ];
  const present: JunkCategory[] = [];
  for (const rule of rules) {
    const folders: string[] = [];
    for (const folder of rule.folders) if (await exists(folder)) folders.push(folder);
    if (folders.length) present.push({ ...rule, method: rule.method ?? "delete", group: "programs", folders });
  }
  return present;
}

function globDirs(parent: string, inner: string[]): Promise<string[]> {
  return fs.readdir(parent, { withFileTypes: true }).then(
    (entries) => entries.filter((e) => e.isDirectory()).map((e) => path.join(parent, e.name, ...inner)),
    () => []
  );
}

export async function junkCategories(env: NodeJS.ProcessEnv = process.env): Promise<JunkCategory[]> {
  const general = await generalJunk(env);
  return [...general, ...(await programJunk(env).catch(() => [])), oldLogsCategory(env)];
}

/** Old logs, crash dumps and crash reports of every program, in AppData, ProgramData and Program Files. */
function oldLogsCategory(env: NodeJS.ProcessEnv): JunkCategory {
  const home = env.USERPROFILE ?? os.homedir();
  return {
    id: "old-logs",
    label: "Old logs and crash reports (all programs)",
    why: "Every program's log files over 30 days old, crash dumps and crash reports, in AppData, ProgramData and Program Files. Databases' own log files are left alone.",
    method: "delete",
    minAgeDays: 0,
    folders: [env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), env.APPDATA ?? path.join(home, "AppData", "Roaming"), path.join(home, "AppData", "LocalLow"), env.ProgramData ?? "C:\\ProgramData", env.ProgramFiles ?? "C:\\Program Files", env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)"],
    test: (file, mtime) => classifyJunk(file, mtime) !== undefined,
    prefilter: mightBeJunk,
    group: "general",
    protect: { allowProgramFiles: true }
  };
}

async function generalJunk(env: NodeJS.ProcessEnv): Promise<JunkCategory[]> {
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
    { id: "old-installers", label: "Old installers in Downloads", why: "Setup files over 30 days old. Your own files, so they go to the Recycle Bin and can be restored.", method: "recycle", minAgeDays: 30, folders: [path.join(home, "Downloads")], match: /\.(exe|msi|msix|msixbundle|appx)$/i, optIn: true, topLevelOnly: true }
  ].map((c): JunkCategory => ({ group: "general", ...c } as JunkCategory));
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
  categories: Array<{ id: string; label: string; why: string; group: string; method: "delete" | "recycle"; partial: boolean; bytes: number; files: number; kept: number; keptReasons: Record<string, number> }>;
  files: Map<string, PlannedFile[]>;
  definitions: Map<string, JunkCategory>;
  totalBytes: number;
}

async function collect(folder: string, category: JunkCategory, deadline: number, into: PlannedFile[], kept: Record<string, number>) {
  const minMtime = Date.now() - category.minAgeDays * 86_400_000;
  const stack = [folder];
  let active = 0;
  const visit = async (dir: string) => {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        // Downloads is scanned only at the top level: subfolders are the user's.
        if (!category.topLevelOnly && !isSystemPath(full)) stack.push(full);
        continue;
      }
      if (!entry.isFile() || (category.match && !category.match.test(entry.name))) continue;
      if (category.prefilter && !category.prefilter(full)) continue;
      const stat = await fs.stat(full).catch(() => null);
      if (!stat) continue;
      if (category.test && !category.test(full, stat.mtimeMs)) continue;
      if (stat.mtimeMs > minMtime) {
        kept["too new"] = (kept["too new"] ?? 0) + 1;
        continue;
      }
      const why = protectedPath(full, category.protect);
      if (why) {
        kept[why] = (kept[why] ?? 0) + 1;
        continue;
      }
      into.push({ path: full, bytes: stat.size, mtime: stat.mtimeMs });
    }
  };
  // Several folders are read at once: much faster on big drives and network shares.
  const worker = async () => {
    while (Date.now() < deadline && into.length < 200_000) {
      const dir = stack.pop();
      if (dir === undefined) {
        if (!active) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
        continue;
      }
      active++;
      try {
        await visit(dir);
      } finally {
        active--;
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
}

export class StorageCleaner {
  private plans = new Map<string, CleanupPlan>();

  /** Looks through the junk places and lists what could go. Removes nothing. */
  async plan(options: { categories?: string[]; roots?: string[]; seconds?: number } = {}): Promise<CleanupPlan> {
    const all = await junkCategories();
    const found: JunkCategory[] = [];
    for (const root of options.roots ?? []) {
      if (isSystemPath(root)) throw new Error(`${path.resolve(root)} is part of Windows: Jarvis does not clean it. Use Windows Disk Cleanup for Windows' own files.`);
      found.push(foundJunkCategory(root));
    }
    // A drive given on its own means just that drive; named categories pick those; otherwise all the default ones.
    const named = options.categories?.length ? all.filter((c) => options.categories!.includes(c.id) || (!c.optIn && options.categories!.includes(c.group ?? ""))) : found.length ? [] : all.filter((c) => !c.optIn);
    const chosen = [...named, ...found];
    if (!chosen.length) throw new Error(`No such cleanup category. Categories here: ${all.map((c) => c.id).join(", ")}`);
    const end = Date.now() + (options.seconds ?? (found.length ? 180 : 120)) * 1000;
    const plan: CleanupPlan = { id: randomUUID().slice(0, 8), created: Date.now(), categories: [], files: new Map(), definitions: new Map(chosen.map((c) => [c.id, c])), totalBytes: 0 };
    const planned = new Set<string>();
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
        // A file two rules both name (a program's logs, and all old logs) counts once.
        const key = file.path.toLowerCase();
        if (planned.has(key)) continue;
        planned.add(key);
        if (file.bytes <= 2 * 1024 * 1024 && /\.(log|tmp|bak|old|out|txt|xml|json|ini|cfg)$/i.test(file.path)) {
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
      if (!checked.length && !Object.keys(kept).length && category.group === "programs") continue;
      plan.categories.push({ id: category.id, label: category.label, why: category.why, group: category.group ?? "general", method: category.method, partial, bytes, files: checked.length, kept: Object.values(kept).reduce((a, b) => a + b, 0), keptReasons: kept });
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
    const definitions = plan.definitions;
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
        const verdict = await checkFile(file.path, definitions.get(entry.id)?.protect);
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
      // Not for the finders that walk whole drives or all of AppData: empty folders there may be yours or a program's.
      const definition = definitions.get(entry.id);
      if (method === "delete" && definition && !definition.test) for (const folder of definition.folders) await removeEmptyDirs(folder, true);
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
  const knownJunk = categories.filter((c) => !c.test).find((c) => c.folders.some((f) => full.toLowerCase().startsWith(path.resolve(f).toLowerCase())));
  return {
    path: full,
    kind: "folder",
    bytes: scan.scannedBytes,
    files: scan.scannedFiles,
    newestChange: newest ? new Date(newest).toISOString() : null,
    knownJunk: knownJunk ? { category: knownJunk.id, label: knownJunk.label, why: knownJunk.why } : null,
    leftovers: scan.junk.files ? scan.junk : null,
    protectedFolder: protectedPath(path.join(full, "x.bin")) ?? null,
    protectedFiles,
    filesWithSecrets: sensitive,
    types: [...byExt.entries()].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 12).map(([ext, v]) => ({ ext, ...v })),
    biggest: scan.folders.slice(0, 10)
  };
}
