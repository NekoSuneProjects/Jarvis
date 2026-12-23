import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

/**
 * Hardware health, ported from KitsuMonitor (lib/sensors.js and its Windows
 * collector): every sensor LibreHardwareMonitor exposes (temperatures, fans,
 * clocks, voltages, power), NVIDIA GPUs through nvidia-smi, and crash and
 * stability history from the Windows event logs and dump files.
 * Read-only: nothing here changes clocks, fans or power.
 */

export interface Sensor {
  id: string;
  name: string;
  device: string;
  family: string;
  type: string;
  unit: string;
  value: number | null;
  min: number | null;
  max: number | null;
  stale: boolean;
}

export function sensorNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim();
  if (!/^-?\d/.test(text)) return null;
  if (/^-?[\d.,]+:/.test(text)) return null; // Durations such as 00:15:23.
  const raw = text.replace(/\s/g, "").match(/^-?[\d.,]+(?:[eE][+-]?\d+)?/)?.[0];
  if (!raw) return null;
  // The endpoint formats numbers in the PC's culture: a single comma is a decimal point, except RPM thousands.
  const normalised = /RPM/i.test(text) && /^[\d]+[.,]\d{3}$/.test(raw)
    ? raw.replace(/[.,]/g, "")
    : raw.includes(",") && raw.includes(".")
      ? raw.lastIndexOf(",") > raw.lastIndexOf(".") ? raw.replaceAll(".", "").replace(",", ".") : raw.replaceAll(",", "")
      : raw.replace(",", ".");
  const number = Number(normalised);
  return Number.isFinite(number) ? number : null;
}

export function sensorFamily(id: string, name: string, device: string): string {
  const text = `${id} ${device}`.toLowerCase();
  if (/gpu|nvidia|radeon/.test(text)) return "GPU";
  if (/cpu|ryzen|xeon|intel core/.test(text)) return "CPU";
  if (/battery/.test(text)) return "Battery";
  if (/psu|power supply/.test(text)) return "Power supply";
  if (/hdd|nvme|ssd|storage|\/drive/.test(text)) return "Storage";
  if (/dimm|\/ram|\/memory/.test(text)) return "Memory";
  if (/pump|coolant|radiator|flow/i.test(name)) return "Cooling";
  if (/mainboard|motherboard|\/lpc|superio/.test(text)) return "Motherboard";
  return "Other";
}

/** LibreHardwareMonitor's data.json tree as a flat list of sensors. */
export function parseLhm(root: any, now = Date.now()): Sensor[] {
  const sensors: Sensor[] = [];
  const reported = typeof root?.Timestamp === "string" ? Date.parse(root.Timestamp) : now;
  const fresh = !Number.isFinite(reported) || Math.abs(now - reported) <= 30_000;
  let visited = 0;
  const walk = (node: any, device: { id: string; name: string }, depth: number) => {
    if (!node || typeof node !== "object" || depth > 24 || ++visited > 15_000) return;
    const name = String(node.Text ?? "Unknown");
    if (node.HardwareId) device = { id: String(node.HardwareId), name };
    else if (!node.SensorId && /cpu|nvidia|radeon|motherboard|mainboard/i.test(name) && depth > 0) device = { id: `${device.id}/${name}`, name };
    if (node.SensorId) {
      const id = String(node.SensorId);
      const unit = String(node.Value ?? "").trim().match(/^-?[\d.,]+(?:[eE][+-]?\d+)?\s*([^\d\s].*)$/)?.[1] ?? "";
      let value = sensorNumber(node.Value);
      let min = sensorNumber(node.Min);
      let max = sensorNumber(node.Max);
      let canonical = unit;
      if (unit === "°F") {
        const c = (v: number | null) => (v === null ? null : ((v - 32) * 5) / 9);
        value = c(value);
        min = c(min);
        max = c(max);
        canonical = "°C";
      }
      sensors.push({ id, name, device: device.name, family: sensorFamily(id, name, device.name), type: id.split("/").at(-2) ?? "unknown", unit: canonical, value, min, max, stale: !fresh });
    }
    for (const child of Array.isArray(node.Children) ? node.Children : []) walk(child, device, depth + 1);
  };
  walk(root, { id: "computer", name: "Computer" }, 0);
  return sensors;
}

function run(file: string, args: string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 16 << 20 }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  );
}

const NVIDIA_FIELDS = ["name", "temperature.gpu", "utilization.gpu", "utilization.memory", "memory.used", "memory.total", "power.draw", "power.limit", "clocks.gr", "clocks.mem", "fan.speed", "pstate", "driver_version"];

export async function nvidiaGpus() {
  const out = await run("nvidia-smi", [`--query-gpu=${NVIDIA_FIELDS.join(",")}`, "--format=csv,noheader,nounits"]);
  return out.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const cells = line.split(",").map((c) => c.trim());
    const num = (i: number) => (Number.isFinite(Number(cells[i])) ? Number(cells[i]) : null);
    return {
      name: cells[0],
      temperatureC: num(1),
      loadPercent: num(2),
      memoryLoadPercent: num(3),
      memoryUsedMB: num(4),
      memoryTotalMB: num(5),
      powerW: num(6),
      powerLimitW: num(7),
      coreClockMHz: num(8),
      memoryClockMHz: num(9),
      fanPercent: num(10),
      performanceState: cells[11],
      driver: cells[12]
    };
  });
}

/** Event IDs KitsuMonitor watches: crashes, unexpected restarts, disk and driver errors. */
const STABILITY_EVENTS: Record<number, string> = {
  41: "Unexpected restart or power loss (Kernel-Power)",
  1001: "Blue screen or Windows Error Reporting",
  6008: "Previous shutdown was unexpected",
  1000: "Application crash",
  1002: "Application stopped responding",
  4101: "Display driver stopped responding and recovered",
  7: "Bad block on a disk",
  51: "Disk paging error",
  55: "File system corruption",
  153: "Disk I/O retried",
  161: "Storage error",
  18: "Hardware error (WHEA)",
  19: "Corrected hardware error (WHEA)",
  47: "Corrected hardware error (WHEA)",
  13: "Hardware error",
  14: "Hardware error",
  17: "Hardware error (WHEA)"
};

/** Event IDs mean different things from different sources: name them by both. */
export function eventMeaning(id: number, source: string): string {
  const src = source.toLowerCase();
  if (/nvlddmkm|amdkmdag|amdwddmg|igfx|dxgkrnl|display/.test(src)) return id === 4101 ? "Display driver stopped responding and recovered" : "Graphics driver error";
  if (/whea/.test(src)) return id === 18 || id === 1 ? "Hardware error (WHEA)" : "Corrected hardware error (WHEA)";
  if (/kernel-power/.test(src) && id === 41) return "Unexpected restart or power loss (Kernel-Power)";
  if (/eventlog/.test(src) && id === 6008) return "Previous shutdown was unexpected";
  if (/ntfs/.test(src) && id === 55) return "File system corruption";
  if (/\b(disk|stor|nvme|iastor|stornvme|storahci)\b/.test(src) || /^disk$/.test(src)) return id === 7 ? "Bad block on a disk" : id === 51 ? "Disk paging error" : id === 153 ? "Disk I/O retried" : "Storage error";
  if (/winlogon/.test(src)) return "Windows shell (Explorer) restarted";
  if (/application error/.test(src)) return "Application crash";
  if (/application hang/.test(src)) return "Application stopped responding";
  if (/bugcheck|windows error reporting/.test(src) && id === 1001) return "Blue screen or Windows Error Reporting";
  return STABILITY_EVENTS[id] ?? "Event";
}

export async function stabilityEvents(days: number) {
  if (process.platform !== "win32") throw new Error("Crash history is read from Windows event logs");
  const ids = Object.keys(STABILITY_EVENTS).join(",");
  const script = `$since=(Get-Date).AddDays(-${Math.max(1, Math.min(days, 90))}); $e=@(); foreach($log in 'System','Application'){ try { $e+=Get-WinEvent -FilterHashtable @{LogName=$log; StartTime=$since; Id=@(${ids})} -MaxEvents 300 -ErrorAction Stop } catch {} }; $e | Sort-Object TimeCreated -Descending | Select-Object -First 200 | ForEach-Object { @{ time=$_.TimeCreated.ToString('o'); id=$_.Id; source=$_.ProviderName; level=$_.LevelDisplayName; message=([string]$_.Message).Split([char]10)[0].Trim() } } | ConvertTo-Json -Compress -Depth 3`;
  const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], 60_000);
  const parsed = JSON.parse(out.trim() || "[]");
  const list = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean);
  // Application-crash events (1000/1001) are noisy; keep them, labelled.
  return list.map((e: any) => ({ ...e, meaning: eventMeaning(Number(e.id), String(e.source ?? "")), message: String(e.message ?? "").slice(0, 300) }));
}

export async function crashDumps() {
  const windows = process.env.SystemRoot ?? "C:\\Windows";
  const folders = [path.join(windows, "Minidump"), path.join(windows, "LiveKernelReports"), path.join(process.env.LOCALAPPDATA ?? "", "CrashDumps")];
  const dumps: Array<{ path: string; size: number; time: string }> = [];
  for (const folder of folders) {
    const walk = async (dir: string, depth: number) => {
      let entries: import("node:fs").Dirent[] = [];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && depth < 2) await walk(full, depth + 1);
        else if (/\.(dmp|mdmp)$/i.test(entry.name)) {
          const stat = await fs.stat(full).catch(() => null);
          if (stat) dumps.push({ path: full, size: stat.size, time: stat.mtime.toISOString() });
        }
      }
    };
    await walk(folder, 0);
  }
  return dumps.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 50);
}

export function createHardwarePlugin(options: { lhmUrl: string; reader?: { read(): Promise<any>; source?: string } }): JarvisPlugin {
  /** LibreHardwareMonitor's or KitsuMonitor's web server if one is running, else Jarvis's own reader of the library. */
  const readSensors = async (): Promise<{ sensors: Sensor[]; source: string } | { unavailable: string; canInstall: boolean }> => {
    const response = await fetch(options.lhmUrl, { signal: AbortSignal.timeout(1500) }).catch(() => null);
    if (response?.ok) return { sensors: parseLhm(await response.json()), source: options.lhmUrl };
    if (!options.reader || process.platform !== "win32") return { unavailable: `No sensor source at ${options.lhmUrl}.`, canInstall: false };
    try {
      return { sensors: parseLhm(await options.reader.read()), source: options.reader.source ?? "LibreHardwareMonitor library" };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === "NO_LIBRARY") return { unavailable: "The sensor library (LibreHardwareMonitor) is not installed yet. Install it from the PC Care page: Jarvis downloads the official release and checks it against GitHub's SHA-256 digest.", canInstall: true };
      return { unavailable: message, canInstall: false };
    }
  };
  return {
    id: "hardware",
    name: "Hardware Health",
    version: "0.1.0",
    description: "Temperatures, fans, clocks and power from LibreHardwareMonitor or KitsuMonitor, NVIDIA GPU readings, and crash and stability history.",
    tools: [
      defineTool({
        name: "hardware.sensors",
        description: "Hardware sensors: CPU and GPU temperatures, fan speeds, clocks, voltages and power. Filter by family (CPU, GPU, Storage, Motherboard, Memory, Cooling, Battery) or sensor type (Temperature, Fan, Load, Power, Clock, Voltage).",
        capability: "system.read",
        input: z.object({ family: z.string().optional(), type: z.string().optional(), limit: z.number().int().min(1).max(400).default(80) }),
        async execute({ family, type, limit }) {
          const read = await readSensors();
          if ("unavailable" in read) return { available: false, message: read.unavailable, canInstall: read.canInstall, gpus: await nvidiaGpus().catch(() => []) };
          const cpuTemps = read.sensors.filter((s) => s.family === "CPU" && s.type.toLowerCase() === "temperature");
          const cpuTempsMissing = cpuTemps.length > 0 && cpuTemps.every((s) => s.value === null);
          const sensors = read.sensors.filter((s) => s.value !== null && (!family || s.family.toLowerCase() === family.toLowerCase()) && (!type || s.type.toLowerCase().startsWith(type.toLowerCase())));
          const hottest = sensors.filter((s) => s.unit === "°C").sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 5);
          return {
            available: true,
            source: read.source,
            note: cpuTempsMissing ? "CPU temperatures need LibreHardwareMonitor's PawnIO driver: run LibreHardwareMonitor once as administrator and let it install the driver." : undefined,
            hottest: hottest.map((s) => `${s.device} ${s.name}: ${s.value?.toFixed(1)} °C (max ${s.max?.toFixed(1) ?? "?"})`),
            sensors: sensors.slice(0, limit).map((s) => ({ device: s.device, name: s.name, family: s.family, type: s.type, value: s.value === null ? null : Math.round(s.value * 10) / 10, unit: s.unit, max: s.max }))
          };
        }
      }),
      defineTool({
        name: "hardware.gpu",
        description: "NVIDIA graphics card readings: temperature, load, memory, power, clocks and fan (needs nvidia-smi, installed with the driver).",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          return { gpus: await nvidiaGpus() };
        }
      }),
      defineTool({
        name: "hardware.crashes",
        description: "Crash and stability history: blue screens, unexpected restarts, app crashes, display driver resets, disk and hardware errors from the Windows event logs, plus crash dump files.",
        capability: "system.read",
        input: z.object({ days: z.number().int().min(1).max(90).default(14) }),
        async execute({ days }) {
          const [events, dumps] = await Promise.all([stabilityEvents(days), crashDumps()]);
          const counts: Record<string, number> = {};
          for (const e of events) counts[e.meaning] = (counts[e.meaning] ?? 0) + 1;
          return { days, summary: counts, events: events.slice(0, 60), dumps };
        }
      })
    ]
  };
}
