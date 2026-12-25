// Installed PC games (Steam, Epic, Star Citizen) and how to open and close them by name.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { openUrl } from "../utils/launch.js";
import { normalizeGame } from "../integrations/stream-titles.js";

export interface InstalledGame {
  id: string;
  name: string;
  store: "steam" | "epic" | "rsi" | "ubisoft" | "ea" | "gog" | "microsoft" | "launcher" | "start" | "custom";
  folder: string;
  /** GOG and custom games: the program, started directly. */
  exe?: string;
}

/** Values from a Steam .vdf/.acf file: "key" "value" pairs, nesting ignored. */
export function vdfValues(text: string, key: string): string[] {
  const out: string[] = [];
  const pattern = new RegExp(`"${key}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, "gi");
  for (const match of text.matchAll(pattern)) out.push(match[1].replace(/\\\\/g, "\\"));
  return out;
}

async function regValue(key: string, name: string): Promise<string | undefined> {
  if (process.platform !== "win32") return undefined;
  return new Promise((resolve) => {
    const child = spawn("reg", ["query", key, "/v", name], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => resolve(undefined));
    child.on("close", () => resolve(out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`))?.[1]?.trim()));
  });
}

/** Every subkey under a registry key with its values: { "HKLM\\...\\Sub": { Name: "value" } }. */
async function regTree(key: string): Promise<Record<string, Record<string, string>>> {
  if (process.platform !== "win32") return {};
  const out = await new Promise<string>((resolve) => {
    const child = spawn("reg", ["query", key, "/s"], { windowsHide: true });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.on("error", () => resolve(""));
    child.on("close", () => resolve(text));
  });
  const tree: Record<string, Record<string, string>> = {};
  let current = "";
  for (const line of out.split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) tree[(current = line.trim())] = {};
    else {
      const match = line.match(/^\s+(.+?)\s+REG_\w+\s*(.*)$/);
      if (match && current) tree[current][match[1]] = match[2].trim();
    }
  }
  return tree;
}

async function ubisoftGames(): Promise<InstalledGame[]> {
  const tree = await regTree("HKLM\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs");
  return Object.entries(tree)
    .filter(([key, values]) => /\\Installs\\\d+$/.test(key) && values.InstallDir)
    .map(([key, values]) => ({ id: key.split("\\").pop()!, name: path.basename(values.InstallDir.replace(/[\\/]+$/, "")), store: "ubisoft" as const, folder: values.InstallDir }));
}

async function eaGames(): Promise<InstalledGame[]> {
  const games: InstalledGame[] = [];
  // EA games record "Install Dir" under their studio's key; the installer data names the game and its content id.
  for (const studio of ["EA Games", "Electronic Arts", "Maxis", "Respawn", "BioWare", "Criterion Games", "DICE", "Codemasters", "EA Sports"]) {
    const tree = await regTree(`HKLM\\SOFTWARE\\WOW6432Node\\${studio}`);
    for (const [key, values] of Object.entries(tree)) {
      const dir = values["Install Dir"];
      if (!dir || /EA Desktop|EA Core|EADM/i.test(key)) continue;
      const xml = await fs.readFile(path.join(dir, "__Installer", "installerdata.xml"), "utf8").catch(() => "");
      const id = xml.match(/<contentID>([^<]+)<\/contentID>/i)?.[1];
      const title = xml.match(/<gameTitle locale="en_(?:US|GB)">([^<]+)<\/gameTitle>/i)?.[1] ?? values.DisplayName ?? key.split("\\").pop()!;
      if (id && !games.some((g) => g.id === id)) games.push({ id, name: title.trim(), store: "ea", folder: dir });
    }
  }
  return games;
}

async function gogGames(): Promise<InstalledGame[]> {
  const tree = await regTree("HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games");
  return Object.entries(tree)
    .filter(([, values]) => values.gameName && values.path && values.exe && values.dependsOn === undefined ? true : Boolean(values.gameName && values.path && values.exe))
    .map(([key, values]) => ({ id: key.split("\\").pop()!, name: values.gameName, store: "gog" as const, folder: values.path, exe: values.exe }));
}

/** PowerShell's JSON output as an array (it prints a lone object without brackets). */
async function psJson<T>(script: string): Promise<T[]> {
  if (process.platform !== "win32") return [];
  const out = await new Promise<string>((resolve) => {
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", `${script} | ConvertTo-Json -Compress`], { windowsHide: true });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.on("error", () => resolve(""));
    child.on("close", () => resolve(text));
  });
  try {
    const value = JSON.parse(out.trim() || "[]");
    return Array.isArray(value) ? value : [value];
  } catch {
    return [];
  }
}

/** Microsoft Store and Xbox app games (Sea of Thieves, Minecraft...): packages with a MicrosoftGame.config, plus the Minecraft launchers. */
async function microsoftGames(): Promise<InstalledGame[]> {
  const rows = await psJson<{ name: string; id: string; folder: string }>(
    "$apps = Get-StartApps; @(Get-AppxPackage | Where-Object { $_.InstallLocation -and ((Test-Path (Join-Path $_.InstallLocation 'MicrosoftGame.config')) -or $_.Name -match 'Minecraft') } | ForEach-Object { $pfn = $_.PackageFamilyName; $loc = $_.InstallLocation; $apps | Where-Object { $_.AppID -like \"$pfn!*\" } | Select-Object -First 1 | ForEach-Object { [pscustomobject]@{ name = $_.Name; id = $_.AppID; folder = $loc } } })"
  );
  return rows.filter((r) => r?.name && r.id).map((r) => ({ id: r.id, name: r.name, store: "microsoft" as const, folder: r.folder }));
}

/**
 * Games from their own launchers (HoYoPlay, Kuro, Gryphline, Nexon...), found by the game's program
 * inside the launcher's folder. They are opened directly, as their launchers do.
 */
const OWN_LAUNCHER_GAMES: Array<{ name: string; exes: string[] }> = [
  { name: "Genshin Impact", exes: ["GenshinImpact.exe", "YuanShen.exe"] },
  { name: "Honkai: Star Rail", exes: ["StarRail.exe"] },
  { name: "Zenless Zone Zero", exes: ["ZenlessZoneZero.exe"] },
  { name: "Honkai Impact 3rd", exes: ["BH3.exe"] },
  { name: "Wuthering Waves", exes: ["Wuthering Waves.exe"] },
  { name: "Arknights: Endfield", exes: ["Endfield.exe"] },
  { name: "Punishing: Gray Raven", exes: ["PGR.exe"] },
  { name: "Blue Archive", exes: ["BlueArchive.exe"] },
  { name: "Tower of Fantasy", exes: ["QRSL.exe"] }
];
const LAUNCHER_NAMES = /(hoyoplay|hoyoverse|mihoyo|cognosphere|genshin|star ?rail|zenless|honkai|wuthering|kuro|endfield|arknights|gryph|punishing|blue ?archive|nexon|tower of fantasy)/i;

async function findExe(root: string, names: Set<string>, depth: number): Promise<string | undefined> {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [] as import("node:fs").Dirent[]);
  for (const entry of entries) if (entry.isFile() && names.has(entry.name.toLowerCase())) return path.join(root, entry.name);
  if (depth <= 0) return undefined;
  for (const entry of entries) {
    if (entry.isDirectory() && !/^(logs?|cache|webcaches?|crash|_?redist|plugins?|data|\w+_data|streamingassets|persistent)$/i.test(entry.name)) {
      const hit = await findExe(path.join(root, entry.name), names, depth - 1);
      if (hit) return hit;
    }
  }
  return undefined;
}

async function ownLauncherGames(): Promise<InstalledGame[]> {
  if (process.platform !== "win32") return [];
  const roots = new Set<string>();
  for (const key of ["HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"]) {
    for (const values of Object.values(await regTree(key))) {
      const where = values.InstallLocation || (values.DisplayIcon ? path.dirname(values.DisplayIcon.replace(/"/g, "").split(",")[0]) : "");
      if (where && LAUNCHER_NAMES.test(`${values.DisplayName ?? ""} ${where}`) && !/steamapps/i.test(where)) roots.add(where.replace(/[\\/]+$/, ""));
    }
  }
  for (const drive of ["C", "D", "E", "F"]) {
    for (const folder of ["Program Files\\HoYoPlay", "Program Files\\Genshin Impact", "Program Files\\Star Rail", "Program Files\\ZenlessZoneZero", "Wuthering Waves", "Program Files\\Wuthering Waves", "Program Files\\GRYPHLINK", "Program Files\\Hypergryph"]) roots.add(`${drive}:\\${folder}`);
  }
  const games: InstalledGame[] = [];
  for (const game of OWN_LAUNCHER_GAMES) {
    const names = new Set(game.exes.map((e) => e.toLowerCase()));
    for (const root of roots) {
      const exe = await findExe(root, names, 3);
      if (exe) {
        games.push({ id: exe, name: game.name, store: "launcher", folder: path.dirname(exe), exe });
        break;
      }
    }
  }
  return games;
}

/** Start menu entries (games with no launcher, and other apps), searched only when nothing else matches. */
export async function startMenuApps(): Promise<InstalledGame[]> {
  const rows = await psJson<{ Name: string; AppID: string }>("Get-StartApps | Select-Object Name, AppID");
  return rows.filter((r) => r?.Name && r.AppID && !/uninstall|readme|help|website|manual/i.test(r.Name)).map((r) => ({ id: r.AppID, name: r.Name, store: "start" as const, folder: "" }));
}

// Tools and runtimes Steam installs as "apps", not games.
const NOT_GAMES = /^(steamworks common redistributables|steam linux runtime|proton|steamvr|ovr advanced settings|ovr toolkit|vrcfacetracking|wallpaper engine|vrhandsframe|soundpad|xsoverlay|controller companion|fpsvr|lively wallpaper|.*dedicated server)/i;

/** Third-party Minecraft launchers and clients, found by their Start menu entries. */
const MINECRAFT_LAUNCHERS = /^(curseforge|ftb app|feed the beast|modrinth( app)?|atlauncher|gdlauncher|prism ?launcher|multimc|polymc|lunar client|badlion client|feather( client| launcher)?|labymod( launcher)?|tlauncher|technic launcher|sklauncher|salwyrr|pojav|minecraft dungeons)\b/i;

async function steamGames(): Promise<InstalledGame[]> {
  const root = (await regValue("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath")) ?? (await regValue("HKCU\\SOFTWARE\\Valve\\Steam", "SteamPath"));
  if (!root) return [];
  const vdf = await fs.readFile(path.join(root, "steamapps", "libraryfolders.vdf"), "utf8").catch(() => "");
  const libraries = [...new Set([root, ...vdfValues(vdf, "path")])];
  const games: InstalledGame[] = [];
  for (const library of libraries) {
    const apps = path.join(library, "steamapps");
    const files = (await fs.readdir(apps).catch(() => [] as string[])).filter((f) => /^appmanifest_\d+\.acf$/.test(f));
    for (const file of files) {
      const text = await fs.readFile(path.join(apps, file), "utf8").catch(() => "");
      const [id] = vdfValues(text, "appid");
      const [name] = vdfValues(text, "name");
      const [dir] = vdfValues(text, "installdir");
      if (id && name && !NOT_GAMES.test(name)) games.push({ id, name, store: "steam", folder: path.join(apps, "common", dir ?? "") });
    }
  }
  return games;
}

async function epicGames(): Promise<InstalledGame[]> {
  const folder = path.join(process.env.ProgramData ?? "C:\\ProgramData", "Epic", "EpicGamesLauncher", "Data", "Manifests");
  const files = (await fs.readdir(folder).catch(() => [] as string[])).filter((f) => f.endsWith(".item"));
  const games: InstalledGame[] = [];
  for (const file of files) {
    try {
      const item = JSON.parse(await fs.readFile(path.join(folder, file), "utf8"));
      if (item.DisplayName && item.AppName && !item.bIsIncompleteInstall) games.push({ id: item.AppName, name: item.DisplayName, store: "epic", folder: item.InstallLocation });
    } catch {
      /* not a manifest */
    }
  }
  return games;
}

/** The RSI Launcher, from its uninstall entry or the usual folders. */
export async function rsiLauncher(): Promise<string | undefined> {
  const candidates: string[] = [];
  for (const hive of ["HKLM", "HKCU"]) {
    const icon = await regValue(`${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\81bfc699-f883-50c7-b674-2483b6baae23`, "DisplayIcon");
    if (icon) candidates.push(path.join(path.dirname(icon.replace(/"/g, "").split(",")[0]), "RSI Launcher.exe"));
  }
  for (const drive of ["C", "D", "E", "F", "G"]) candidates.push(`${drive}:\\Program Files\\Roberts Space Industries\\RSI Launcher\\RSI Launcher.exe`);
  for (const file of candidates) if (await fs.stat(file).then(() => true, () => false)) return file;
  return undefined;
}

/** Games the owner added by hand: any program, such as a game with no launcher. */
export interface CustomGame {
  name: string;
  exe: string;
  args?: string[];
}

let custom: () => CustomGame[] = () => [];
/** Where the owner's own games are kept (the Core passes its settings). */
export function useCustomGames(read: () => CustomGame[]) {
  custom = read;
}

let cache: { at: number; games: InstalledGame[] } | undefined;

export async function installedGames(fresh = false): Promise<InstalledGame[]> {
  if (process.platform !== "win32") return [];
  if (!fresh && cache && Date.now() - cache.at < 5 * 60_000) return cache.games;
  const [steam, epic, launcher, ubisoft, ea, gog, microsoft, own] = await Promise.all([steamGames(), epicGames(), rsiLauncher(), ubisoftGames(), eaGames(), gogGames(), microsoftGames(), ownLauncherGames()]);
  const added: InstalledGame[] = custom().map((g) => ({ id: g.exe, name: g.name, store: "custom", folder: path.dirname(g.exe), exe: g.exe }));
  // A game in a store and its own launcher is listed once, from the store.
  const storeNames = new Set([...steam, ...epic].map((g) => normalizeGame(g.name)));
  const fromLaunchers = own.filter((g) => !storeNames.has(normalizeGame(g.name)));
  const rsi: InstalledGame[] = launcher ? [{ id: "star-citizen", name: "Star Citizen", store: "rsi", folder: path.resolve(path.dirname(launcher), "..", "StarCitizen") }] : [];
  const minecraft = (await startMenuApps()).filter((app) => MINECRAFT_LAUNCHERS.test(app.name)).map((app) => ({ ...app, store: "launcher" as const }));
  const games = [...added, ...rsi, ...steam, ...epic, ...ubisoft, ...ea, ...gog, ...microsoft, ...fromLaunchers, ...minecraft].sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), games };
  return games;
}

/** The installed game a spoken name means ("star citizen", "GTA 5", "rocket league"). */
export function findGame(games: InstalledGame[], wanted: string): InstalledGame | undefined {
  const target = normalizeGame(wanted);
  const normal = games.map((g) => ({ g, n: normalizeGame(g.name) }));
  // The shortest name wins among close matches: "minecraft" is the Minecraft Launcher, not Minecraft for Windows.
  const shortest = (list: typeof normal) => list.sort((a, b) => a.n.length - b.n.length)[0]?.g;
  // "minecraft with curseforge" and "curseforge minecraft" find the CurseForge launcher.
  const words = target.split(" ").filter((w) => !["with", "on", "using", "via", "in"].includes(w));
  return (
    normal.find((x) => x.n === target)?.g ??
    shortest(normal.filter((x) => x.n.startsWith(target) || target.startsWith(x.n))) ??
    shortest(normal.filter((x) => x.n.includes(target))) ??
    shortest(normal.filter((x) => words.length > 1 && words.some((w) => w.length > 3 && w !== "minecraft" && x.n.includes(w))))
  );
}

/**
 * Opens the RSI Launcher with its page reachable over the DevTools protocol, waits for
 * LAUNCH GAME and presses it. Reports UPDATE/INSTALL instead of pressing those.
 */
export async function launchStarCitizen(options: { press?: boolean; timeoutMs?: number } = {}): Promise<{ ok: boolean; detail: string }> {
  const exe = await rsiLauncher();
  if (!exe) throw new Error("The RSI Launcher is not installed");
  const port = 9339;
  const child = spawn(exe, [`--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1"], { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  if (options.press === false) return { ok: true, detail: "RSI Launcher opened" };
  const deadline = Date.now() + (options.timeoutMs ?? 90_000);
  let ready = false;
  while (!ready && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    ready = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.ok, () => false);
  }
  if (!ready) return { ok: false, detail: "The RSI Launcher opened, but Jarvis could not reach it to press Launch (it may already have been open). Press LAUNCH GAME yourself." };
  const { chromium } = createRequire(import.meta.url)("playwright-core") as typeof import("playwright-core");
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  try {
    while (Date.now() < deadline) {
      for (const page of browser.contexts().flatMap((c) => c.pages())) {
        const labels: string[] = await page
          .$$eval("button", (els) => els.map((e) => ((e as HTMLElement).innerText || "").trim().toUpperCase()))
          .catch(() => []);
        const blocking = labels.find((l) => /^(UPDATE|INSTALL|VERIFY|REPAIR|SIGN IN|LOG IN)/.test(l));
        if (blocking) return { ok: false, detail: `The RSI Launcher wants you to ${blocking.toLowerCase()} first, so Jarvis did not press anything.` };
        if (labels.includes("LAUNCH GAME")) {
          await page.getByRole("button", { name: /^launch game$/i }).first().click({ timeout: 10_000 });
          return { ok: true, detail: "Pressed LAUNCH GAME in the RSI Launcher. Star Citizen is starting." };
        }
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { ok: false, detail: "The RSI Launcher did not show LAUNCH GAME in time. It may be signing in or updating." };
  } finally {
    // Leaves the launcher running; only Jarvis's connection closes.
    await browser.close().catch(() => undefined);
  }
}

/** Opens an installed game through its store. */
export async function launchGame(game: InstalledGame): Promise<{ ok: boolean; detail: string }> {
  if (game.store === "rsi") return launchStarCitizen();
  const via = { steam: "Steam", epic: "the Epic Games Launcher", ubisoft: "Ubisoft Connect", ea: "the EA app", gog: "GOG", microsoft: "Windows", launcher: "its program", start: "the Start menu", custom: "its program" }[game.store];
  if (game.store === "steam") await openUrl(`steam://rungameid/${game.id}`);
  else if (game.store === "epic") await openUrl(`com.epicgames.launcher://apps/${encodeURIComponent(game.id)}?action=launch&silent=true`);
  else if (game.store === "ubisoft") await openUrl(`uplay://launch/${game.id}/0`);
  else if (game.store === "ea") await openUrl(`link2ea://launchgame/${encodeURIComponent(game.id)}?platform=PCWIN`);
  else if (game.store === "microsoft" || game.store === "start" || (game.store === "launcher" && !game.exe)) spawn("explorer.exe", [`shell:AppsFolder\\${game.id}`], { detached: true, stdio: "ignore" }).unref();
  else if (game.exe) {
    const args = custom().find((g) => g.exe === game.exe)?.args ?? [];
    spawn(game.exe, args, { cwd: game.folder, detached: true, stdio: "ignore" }).unref();
  }
  return { ok: true, detail: `Opening ${game.name} through ${via}` };
}

/** Closes a game's programs: anything running from its folder (Star Citizen: StarCitizen.exe). */
export async function closeGame(game: InstalledGame): Promise<{ closed: string[] }> {
  if (process.platform !== "win32") throw new Error("Closing games is for Windows");
  if (!game.folder) throw new Error(`Jarvis does not know where ${game.name} is installed, so it cannot tell which program to close`);
  const folder = game.folder.replace(/'/g, "''");
  const script =
    game.store === "rsi"
      ? "Get-Process StarCitizen -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null; Start-Sleep -Seconds 5; if (!$_.HasExited) { Stop-Process -Id $_.Id -Force }; $_.ProcessName + '.exe' }"
      : `$f='${folder}'; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($f, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null; Start-Sleep -Seconds 4; if (!$p.HasExited) { Stop-Process -Id $p.Id -Force }; $_.Name } }`;
  const out = await new Promise<string>((resolve) => {
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
    let text = "";
    child.stdout.on("data", (d) => (text += d));
    child.on("close", () => resolve(text));
    child.on("error", () => resolve(""));
  });
  return { closed: out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) };
}

/** Installed games that have a process running now, found by where their programs live. */
export async function runningGames(): Promise<InstalledGame[]> {
  const games = (await installedGames()).filter((g) => g.folder && g.folder.length > 3);
  if (!games.length) return [];
  const paths = await psJson<string>("Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object { $_.ExecutablePath }");
  const lower = paths.filter((p) => typeof p === "string").map((p) => p.toLowerCase());
  const launchers = /(launcher|steam|epicgames|ubisoft|electronic arts|ea desktop|gog galaxy)\\/i;
  return games.filter((g) => {
    const folder = g.folder.toLowerCase().replace(/\\+$/, "") + "\\";
    return lower.some((p) => p.startsWith(folder) && !launchers.test(p.slice(folder.length)));
  });
}
