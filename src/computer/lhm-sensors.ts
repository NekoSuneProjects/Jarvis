import { spawn, execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Reads hardware sensors straight from LibreHardwareMonitor's library, so no
 * separate app or web server has to be running. Ported from KitsuMonitor
 * (lib/lhm-setup.js and native/SensorBridge): the library comes from the
 * official GitHub release, checked against the SHA-256 digest GitHub
 * publishes, and every file is checked again against the install receipt
 * before it is loaded. KitsuMonitor's verified copy is reused when present.
 *
 * Read-only: the helper only reads sensors; nothing changes fans, clocks or power.
 */

const RELEASES = "https://api.github.com/repos/LibreHardwareMonitor/LibreHardwareMonitor/releases/latest";
const RELEASE_PREFIX = "https://github.com/LibreHardwareMonitor/LibreHardwareMonitor/releases/download/";
const HOSTS = new Set(["api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const USER_AGENT = "NekoSune-Jarvis/0.1 (self-hosted assistant)";

interface Receipt {
  version: string;
  installDir?: string;
  exeHash?: string;
  files: Record<string, string>;
}

const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

/** Checks every file of an install against its receipt; returns the folder if all match. */
async function verified(root: string): Promise<string | undefined> {
  try {
    const receipt = JSON.parse(await fs.readFile(path.join(root, "current.json"), "utf8")) as Receipt;
    const name = receipt.installDir || receipt.version;
    if (!/^v\d+(\.\d+){1,3}(-[a-f0-9-]{36})?$/.test(name ?? "")) return undefined;
    const folder = path.join(root, name);
    if (!receipt.files || !receipt.files["LibreHardwareMonitorLib.dll"]) return undefined;
    for (const [relative, expected] of Object.entries(receipt.files)) {
      if (!relative || relative.includes("..") || path.isAbsolute(relative) || relative.includes(":")) return undefined;
      if (!/\.dll$/i.test(relative)) continue; // Only what gets loaded needs checking each time.
      if (sha256(await fs.readFile(path.join(folder, relative))) !== expected) return undefined;
    }
    return folder;
  } catch {
    return undefined;
  }
}

/** Where the sensor library is: Jarvis's own verified copy, KitsuMonitor's, or an installed LibreHardwareMonitor. */
export async function findLibrary(dataDir: string): Promise<{ folder: string; source: string } | undefined> {
  const own = await verified(path.join(dataDir, "tools", "LibreHardwareMonitor"));
  if (own) return { folder: own, source: "Jarvis (verified official release)" };
  const appData = process.env.APPDATA;
  if (appData) {
    const kitsu = await verified(path.join(appData, "KitsuMonitor", "tools", "LibreHardwareMonitor"));
    if (kitsu) return { folder: kitsu, source: "KitsuMonitor's verified copy" };
  }
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
    if (!base) continue;
    const folder = path.join(base, "LibreHardwareMonitor");
    if (await fs.access(path.join(folder, "LibreHardwareMonitorLib.dll")).then(() => true, () => false)) return { folder, source: "installed LibreHardwareMonitor" };
  }
  return undefined;
}

async function download(url: string, limit: number): Promise<Buffer> {
  let current = new URL(url);
  for (let hop = 0; hop < 6; hop++) {
    if (current.protocol !== "https:" || !HOSTS.has(current.hostname)) throw new Error("The download went outside GitHub's official release hosts; stopped.");
    const response = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(120_000), headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json, application/octet-stream" } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.headers.get("location");
      if (!next) break;
      current = new URL(next, current);
      continue;
    }
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > limit) throw new Error("The download is bigger than expected; stopped.");
    return bytes;
  }
  throw new Error("Too many redirects");
}

function powershell(args: string[], timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", ...args], { windowsHide: true, timeout, maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || error.message).trim())) : resolve(String(stdout))
    )
  );
}

/** Downloads the latest stable official release, verified by GitHub's SHA-256 digest, into Jarvis's tools folder. */
export async function installLibrary(dataDir: string): Promise<{ version: string; folder: string }> {
  const release = JSON.parse((await download(RELEASES, 2 << 20)).toString("utf8"));
  const asset = release.assets?.find((a: any) => a.name === "LibreHardwareMonitor.zip");
  if (!/^v\d+(\.\d+){1,3}$/.test(release.tag_name ?? "") || release.draft || release.prerelease || !asset) throw new Error("No stable LibreHardwareMonitor release found");
  if (asset.browser_download_url !== `${RELEASE_PREFIX}${release.tag_name}/LibreHardwareMonitor.zip` || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest ?? "")) throw new Error("The release has no SHA-256 digest to check it against; nothing was installed.");
  const bytes = await download(asset.browser_download_url, Math.min(Number(asset.size) || 0, 64 << 20));
  if (bytes.length !== asset.size || sha256(bytes) !== asset.digest.slice(7).toLowerCase()) throw new Error("The download did not match GitHub's SHA-256 digest; nothing was installed.");
  const root = path.join(dataDir, "tools", "LibreHardwareMonitor");
  await fs.mkdir(root, { recursive: true });
  const stage = path.join(root, `staging-${randomUUID()}`);
  await fs.mkdir(stage);
  try {
    const zip = path.join(stage, "release.zip");
    const target = path.join(stage, "content");
    await fs.writeFile(zip, bytes);
    const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
    await powershell(["-Command", `Expand-Archive -LiteralPath ${quote(zip)} -DestinationPath ${quote(target)} -Force`]);
    const files: Record<string, string> = {};
    const inventory = async (dir: string, prefix = "") => {
      for (const item of await fs.readdir(dir, { withFileTypes: true })) {
        const relative = path.join(prefix, item.name);
        if (item.isDirectory()) await inventory(path.join(dir, item.name), relative);
        else if (!/\.config(\.backup)?$/i.test(relative)) files[relative] = sha256(await fs.readFile(path.join(dir, item.name)));
      }
    };
    await inventory(target);
    if (!files["LibreHardwareMonitorLib.dll"]) throw new Error("The release has no sensor library");
    const installDir = `${release.tag_name}-${randomUUID()}`;
    await fs.rename(target, path.join(root, installDir));
    const receipt = { version: release.tag_name, url: asset.browser_download_url, sha256: asset.digest.slice(7).toLowerCase(), size: asset.size, installDir, files };
    await fs.writeFile(path.join(root, "current.json"), JSON.stringify(receipt, null, 2));
    return { version: release.tag_name, folder: path.join(root, installDir) };
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
  }
}

// The helper: a C# class compiled by PowerShell (C# 5), loading the library by reflection like KitsuMonitor's bridge.
const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -ReferencedAssemblies System.Web.Extensions -TypeDefinition @'
using System; using System.Collections; using System.Collections.Generic; using System.Globalization; using System.IO; using System.Reflection;
using System.Web.Script.Serialization;
public static class JarvisLhm {
  static object computer; static string folder;
  static object Get(object o, string n) { var p = o.GetType().GetProperty(n); return p == null ? null : p.GetValue(o, null); }
  static string Text(object v) { return v == null ? "" : Convert.ToString(v, CultureInfo.InvariantCulture); }
  static string Unit(string t) { switch (t) { case "Temperature": return "\u00B0C"; case "Voltage": return "V"; case "Current": return "A"; case "Power": return "W"; case "Clock": return "MHz"; case "Fan": return "RPM"; case "Flow": return "L/h"; case "Load": case "Control": case "Level": case "Humidity": return "%"; case "Data": return "GB"; case "SmallData": return "MB"; case "Throughput": return "B/s"; case "Frequency": return "Hz"; case "Energy": return "Wh"; case "Noise": return "dBA"; default: return ""; } }
  static string Reading(object v, string u) { if (v == null) return "N/A"; double d; try { d = Convert.ToDouble(v, CultureInfo.InvariantCulture); } catch { return "N/A"; } if (double.IsNaN(d) || double.IsInfinity(d)) return "N/A"; return d.ToString("0.###", CultureInfo.InvariantCulture) + (u.Length > 0 ? " " + u : ""); }
  public static void Open(string dir) {
    folder = dir;
    AppDomain.CurrentDomain.AssemblyResolve += delegate(object s, ResolveEventArgs e) { var n = new AssemblyName(e.Name).Name; if (n.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null; var f = Path.Combine(folder, n + ".dll"); return File.Exists(f) ? Assembly.LoadFrom(f) : null; };
    var asm = Assembly.LoadFrom(Path.Combine(dir, "LibreHardwareMonitorLib.dll"));
    var type = asm.GetType("LibreHardwareMonitor.Hardware.Computer", true);
    computer = Activator.CreateInstance(type);
    foreach (var n in new[] { "IsCpuEnabled", "IsGpuEnabled", "IsMemoryEnabled", "IsMotherboardEnabled", "IsControllerEnabled", "IsStorageEnabled", "IsPsuEnabled", "IsBatteryEnabled", "IsPowerMonitorEnabled" }) { var p = type.GetProperty(n); if (p != null && p.CanWrite) p.SetValue(computer, true, null); }
    type.GetMethod("Open").Invoke(computer, null);
  }
  static object Node(object hw, int depth, ref int count) {
    var children = new List<object>(); bool ok = true;
    try { hw.GetType().GetMethod("Update").Invoke(hw, null); } catch { ok = false; }
    if (depth < 12) {
      var sub = Get(hw, "SubHardware") as IEnumerable; if (sub != null) foreach (var item in sub) { if (count >= 4096) break; children.Add(Node(item, depth + 1, ref count)); }
      var sensors = Get(hw, "Sensors") as IEnumerable;
      if (sensors != null) foreach (var s in sensors) { if (++count > 4096) break; var u = Unit(Text(Get(s, "SensorType"))); var d = new Dictionary<string, object>(); d["Text"] = Text(Get(s, "Name")); d["SensorId"] = Text(Get(s, "Identifier")); d["Value"] = Reading(ok ? Get(s, "Value") : null, u); d["Min"] = Reading(Get(s, "Min"), u); d["Max"] = Reading(Get(s, "Max"), u); d["Children"] = new object[0]; children.Add(d); }
    }
    var node = new Dictionary<string, object>(); node["Text"] = Text(Get(hw, "Name")); node["HardwareId"] = Text(Get(hw, "Identifier")); node["Children"] = children; return node;
  }
  public static string Snapshot() {
    var children = new List<object>(); int count = 0;
    foreach (var hw in (IEnumerable)Get(computer, "Hardware")) { if (count >= 4096) break; children.Add(Node(hw, 0, ref count)); }
    var root = new Dictionary<string, object>(); root["Text"] = "Jarvis sensor reader"; root["Timestamp"] = DateTime.UtcNow.ToString("O"); root["Children"] = children;
    return new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024, RecursionLimit = 40 }.Serialize(root);
  }
  public static void Close() { if (computer != null) try { computer.GetType().GetMethod("Close").Invoke(computer, null); } catch { } }
}
'@
[JarvisLhm]::Open($env:JARVIS_LHM_DIR)
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null -or $line -eq 'stop') { break }
  try { [Console]::Out.WriteLine([JarvisLhm]::Snapshot()) } catch { [Console]::Out.WriteLine('{"error":' + (ConvertTo-Json $_.Exception.Message) + '}') }
}
[JarvisLhm]::Close()
`;

/** One helper process kept open; each read asks it for a fresh snapshot. */
export class LhmReader {
  private child?: ChildProcessWithoutNullStreams;
  private starting?: Promise<void>;
  private waiting: Array<(line: string) => void> = [];
  private buffer = "";
  source?: string;
  lastError?: string;

  constructor(private readonly dataDir: string) {}

  private async start() {
    const library = await findLibrary(this.dataDir);
    if (!library) throw new Error("NO_LIBRARY");
    this.source = library.source;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "-"], { windowsHide: true, env: { ...process.env, JARVIS_LHM_DIR: library.folder }, cwd: library.folder });
    this.child = child;
    child.stdout.setEncoding("utf8");
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-2000)));
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, index).trim();
        this.buffer = this.buffer.slice(index + 1);
        if (line) this.waiting.shift()?.(line);
      }
    });
    child.on("exit", () => {
      if (this.child === child) this.child = undefined;
      this.lastError = stderr.trim() || this.lastError;
      for (const waiter of this.waiting.splice(0)) waiter('{"error":"The sensor reader stopped"}');
    });
    const ready = new Promise<string>((resolve) => this.waiting.push(resolve));
    child.stdin.write(HELPER + "\n");
    const first = await Promise.race([ready, new Promise<string>((resolve) => setTimeout(() => resolve('{"error":"timeout"}'), 45_000))]);
    if (!/"ready":true/.test(first)) {
      child.kill();
      throw new Error(`The sensor reader did not start: ${stderr.trim().split("\n").slice(-3).join(" ") || first}`);
    }
  }

  async read(): Promise<any> {
    if (!this.child) {
      this.starting ??= this.start().finally(() => (this.starting = undefined));
      await this.starting;
    }
    const child = this.child;
    if (!child) throw new Error("The sensor reader is not running");
    const line = await Promise.race([
      new Promise<string>((resolve) => {
        this.waiting.push(resolve);
        child.stdin.write("read\n");
      }),
      new Promise<string>((resolve) => setTimeout(() => resolve('{"error":"The sensor reader took too long"}'), 20_000))
    ]);
    if (line.includes("took too long")) {
      // Answers would no longer match questions: start a fresh reader next time.
      child.kill();
      this.child = undefined;
      this.waiting = [];
    }
    const data = JSON.parse(line);
    if (data.error) throw new Error(data.error);
    return data;
  }

  stop() {
    this.child?.stdin.write("stop\n");
    const child = this.child;
    setTimeout(() => child?.kill(), 3000).unref();
    this.child = undefined;
  }
}
