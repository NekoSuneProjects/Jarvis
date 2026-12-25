import os from "node:os";
import si from "systeminformation";
import { z } from "zod";
import type { EventBus } from "../events/event-bus.js";
import type { JarvisDatabase } from "../storage/database.js";
import type { Settings } from "../storage/settings.js";
import type { AssistantStore } from "./store.js";

export const METRICS = ["cpu", "memory", "disk", "temperature", "battery"] as const;
export type Metric = (typeof METRICS)[number];

export const METRIC_UNITS: Record<Metric, string> = { cpu: "%", memory: "%", disk: "%", temperature: "°C", battery: "%" };

export type Sample = { at: string; /** The fullest drive, such as "D:", and its free space. */ diskName?: string | null; diskFreeBytes?: number | null } & Partial<Record<Metric, number | null>>;

export const alertRuleSchema = z
  .object({
    metric: z.enum(METRICS),
    above: z.number().optional(),
    below: z.number().optional(),
    minutes: z.number().min(0).max(1440).default(0).describe("How long it must last before alerting"),
    priority: z.enum(["low", "normal", "high", "critical"]).default("high")
  })
  .refine((rule) => (rule.above === undefined) !== (rule.below === undefined), "Give above or below");
export type AlertRule = z.output<typeof alertRuleSchema>;

export const DEFAULT_ALERT_RULES: AlertRule[] = [
  { metric: "cpu", above: 95, minutes: 10, priority: "normal" },
  { metric: "memory", above: 95, minutes: 5, priority: "high" },
  { metric: "disk", above: 95, minutes: 0, priority: "high" },
  { metric: "temperature", above: 90, minutes: 2, priority: "high" },
  { metric: "battery", below: 10, minutes: 0, priority: "high" }
];

/** "cpu>90:10,battery<15" as alert rules; empty for the defaults, "off" for none. */
export function parseAlertRules(text: string): AlertRule[] {
  if (!text.trim()) return DEFAULT_ALERT_RULES;
  if (text.trim().toLowerCase() === "off") return [];
  return text.split(",").map((part) => {
    const match = part.trim().match(/^(\w+)\s*([<>])\s*(\d+(?:\.\d+)?)(?::(\d+))?$/);
    if (!match) throw new Error(`Alert rule "${part.trim()}" should look like cpu>90:10`);
    return alertRuleSchema.parse({ metric: match[1], [match[2] === ">" ? "above" : "below"]: Number(match[3]), minutes: Number(match[4] ?? 0) });
  });
}

const breaches = (rule: AlertRule, value: number | null | undefined) =>
  value !== null && value !== undefined && (rule.above !== undefined ? value > rule.above : value < rule.below!);

const round = (value: number | undefined | null) => (value === undefined || value === null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10);

/** Takes one reading of each metric. Missing sensors read as null. */
let lastNetwork: { at: number; rx: number; tx: number } | undefined;
let gpuCache: { at: number; value: number | null; name: string | null } | undefined;

type LiveSample = Awaited<ReturnType<typeof measureLive>>;
let liveCache: { at: number; value: LiveSample } | undefined;
let livePending: Promise<LiveSample> | undefined;

/**
 * A sample for a live dashboard: the usual metrics plus GPU, network speed and uptime.
 * Reading them takes seconds on Windows, so one measurement runs at a time and
 * callers get the latest one straight away while a fresh one is taken.
 */
export async function readLive(maxAgeMs = 2000): Promise<LiveSample> {
  if (!livePending && (!liveCache || Date.now() - liveCache.at > maxAgeMs)) {
    livePending = measureLive()
      .then((value) => {
        liveCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        livePending = undefined;
      });
  }
  if (liveCache) return liveCache.value;
  return livePending!;
}

// Network totals and the GPU are slow to read on Windows (up to 20 seconds the first time),
// so they are read in the background and a sample uses the latest values.
let networkPending = false;
let networkRate: { rx: number | null; tx: number | null } = { rx: null, tx: null };
let gpuPending = false;

function refreshNetwork() {
  if (networkPending) return;
  networkPending = true;
  si.networkStats("*")
    .catch(() => [])
    .then((network) => {
      const now = Date.now();
      const rx = network.reduce((sum, item) => sum + (item.rx_bytes ?? 0), 0);
      const tx = network.reduce((sum, item) => sum + (item.tx_bytes ?? 0), 0);
      if (lastNetwork && now > lastNetwork.at) {
        const seconds = (now - lastNetwork.at) / 1000;
        networkRate = { rx: Math.max(0, Math.round((rx - lastNetwork.rx) / seconds)), tx: Math.max(0, Math.round((tx - lastNetwork.tx) / seconds)) };
      }
      lastNetwork = { at: now, rx, tx };
    })
    .finally(() => {
      networkPending = false;
    });
}

function refreshGpu() {
  // Refreshed every 15 seconds at most.
  if (gpuPending || (gpuCache && Date.now() - gpuCache.at < 15_000)) return;
  gpuPending = true;
  si.graphics()
    .catch(() => undefined)
    .then((graphics) => {
      const gpu = graphics?.controllers.find((item) => typeof item.utilizationGpu === "number") ?? graphics?.controllers[0];
      gpuCache = { at: Date.now(), value: typeof gpu?.utilizationGpu === "number" ? round(gpu.utilizationGpu) : null, name: gpu?.model ?? null };
    })
    .finally(() => {
      gpuPending = false;
    });
}

async function measureLive() {
  refreshNetwork();
  refreshGpu();
  const sample = await readSample();
  const rxPerSecond = networkRate.rx;
  const txPerSecond = networkRate.tx;
  return {
    ...sample,
    gpu: gpuCache?.value ?? null,
    gpuName: gpuCache?.name ?? null,
    networkIn: rxPerSecond,
    networkOut: txPerSecond,
    uptime: Math.round(os.uptime()),
    host: os.hostname(),
    platform: `${os.type()} ${os.release()}`
  };
}

export async function readSample(): Promise<Sample> {
  const [load, memory, disks, temperature, battery] = await Promise.all([
    si.currentLoad().catch(() => undefined),
    si.mem().catch(() => undefined),
    si.fsSize().catch(() => []),
    si.cpuTemperature().catch(() => undefined),
    si.battery().catch(() => undefined)
  ]);
  return {
    at: new Date().toISOString(),
    cpu: round(load?.currentLoad),
    memory: memory ? round(((memory.total - memory.available) / memory.total) * 100) : null,
    disk: disks.length ? round(Math.max(...disks.filter((disk) => disk.size > 0).map((disk) => disk.use))) : null,
    ...(() => {
      const fullest = disks.filter((disk) => disk.size > 0).sort((a, b) => b.use - a.use)[0];
      return fullest ? { diskName: fullest.mount || fullest.fs, diskFreeBytes: fullest.available } : {};
    })(),
    temperature: temperature?.main && temperature.main > 0 ? round(temperature.main) : null,
    battery: battery?.hasBattery ? round(battery.percent) : null
  };
}

/** Evenly fewer points: each kept point is the average of its bucket. */
export function downsample(samples: Array<{ at: string; value: number }>, points: number) {
  if (samples.length <= points) return samples;
  const size = samples.length / points;
  return Array.from({ length: points }, (_, index) => {
    const bucket = samples.slice(Math.floor(index * size), Math.floor((index + 1) * size));
    return { at: bucket[Math.floor(bucket.length / 2)].at, value: Math.round((bucket.reduce((sum, item) => sum + item.value, 0) / bucket.length) * 10) / 10 };
  });
}

/** A small self-contained SVG line chart of a series. */
export function seriesSvg(series: Array<{ at: string; value: number }>, label: string, unit: string, width = 640, height = 240): string {
  const pad = { left: 44, right: 12, top: 26, bottom: 28 };
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (!series.length) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="sans-serif" fill="#666">No data yet for ${escape(label)}</text></svg>`;
  }
  const values = series.map((point) => point.value);
  const max = unit === "%" ? 100 : Math.ceil(Math.max(...values) / 10) * 10 || 10;
  const min = unit === "%" ? 0 : Math.floor(Math.min(...values) / 10) * 10;
  const times = series.map((point) => Date.parse(point.at));
  const [start, end] = [times[0], Math.max(times.at(-1)!, times[0] + 1)];
  const x = (time: number) => pad.left + ((time - start) / (end - start)) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + (1 - (value - min) / (max - min || 1)) * (height - pad.top - pad.bottom);
  const line = series.map((point, index) => `${index ? "L" : "M"}${x(times[index]).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((fraction) => {
      const value = min + (max - min) * fraction;
      return `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" stroke="#e5e7eb"/><text x="${pad.left - 6}" y="${(y(value) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#6b7280">${Math.round(value)}</text>`;
    })
    .join("");
  const time = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
  const latest = values.at(-1)!;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif">` +
    `<rect width="100%" height="100%" fill="#ffffff"/>${grid}` +
    `<text x="${pad.left}" y="16" font-size="13" font-weight="bold" fill="#111827">${escape(label)} (${escape(unit)}) — now ${latest}${escape(unit)}</text>` +
    `<path d="${line}" fill="none" stroke="#2563eb" stroke-width="2"/>` +
    `<text x="${pad.left}" y="${height - 8}" font-size="11" fill="#6b7280">${time(start)}</text>` +
    `<text x="${width - pad.right}" y="${height - 8}" font-size="11" text-anchor="end" fill="#6b7280">${time(end)}</text></svg>`
  );
}

/**
 * Samples the system every so often, keeps the history for graphs, and raises a
 * notification when a reading stays past an alert rule.
 */
export class SystemMonitor {
  private timer?: NodeJS.Timeout;
  private readonly since = new Map<string, number>();
  private readonly active = new Set<string>();

  constructor(
    private readonly database: JarvisDatabase,
    private readonly events: EventBus,
    private readonly store: AssistantStore,
    private readonly settings: Settings,
    private readonly options: { keepDays: number; defaultRules: AlertRule[]; read?: () => Promise<Sample> }
  ) {}

  rules(): AlertRule[] {
    return this.settings.get<AlertRule[] | null>("monitor.alerts", null) ?? this.options.defaultRules;
  }

  setRules(rules: AlertRule[]) {
    this.settings.set("monitor.alerts", rules.map((rule) => alertRuleSchema.parse(rule)));
    this.since.clear();
    this.active.clear();
    return this.rules();
  }

  activeAlerts() {
    return [...this.active];
  }

  record(sample: Sample) {
    this.database.db
      .prepare("INSERT INTO monitor_samples (at,cpu,memory,disk,temperature,battery) VALUES (?,?,?,?,?,?)")
      .run(sample.at, sample.cpu ?? null, sample.memory ?? null, sample.disk ?? null, sample.temperature ?? null, sample.battery ?? null);
  }

  /** Checks a sample against the rules; returns the alerts it raised. */
  evaluate(sample: Sample, now = Date.parse(sample.at)) {
    const raised: string[] = [];
    for (const rule of this.rules()) {
      const key = `${rule.metric}${rule.above !== undefined ? `>${rule.above}` : `<${rule.below}`}`;
      const value = sample[rule.metric];
      if (!breaches(rule, value)) {
        this.since.delete(key);
        if (this.active.delete(key)) this.events.publish("monitor.recovered", { metric: rule.metric, value });
        continue;
      }
      const started = this.since.get(key) ?? now;
      this.since.set(key, started);
      if (this.active.has(key) || now - started < rule.minutes * 60_000) continue;
      this.active.add(key);
      const unit = METRIC_UNITS[rule.metric];
      const name = { cpu: "CPU use", memory: "Memory use", disk: "Disk use", temperature: "CPU temperature", battery: "Battery" }[rule.metric];
      const text =
        rule.metric === "disk" && sample.diskName
          ? `Drive ${sample.diskName} is ${value}% full${sample.diskFreeBytes != null ? `, ${(sample.diskFreeBytes / 1e9).toFixed(0)} GB free` : ""} (limit ${rule.above}%). PC Care shows what is using the space.`
          : `${name} is ${value}${unit}${rule.minutes ? ` for over ${rule.minutes} min` : ""} (limit ${rule.above ?? rule.below}${unit}).`;
      const notification = this.store.createNotification("System alert", text, rule.priority, "monitor");
      this.events.publish("notification.created", notification);
      this.events.publish("monitor.alert", { metric: rule.metric, value, rule, text, drive: rule.metric === "disk" ? sample.diskName : undefined });
      raised.push(text);
    }
    return raised;
  }

  async tick() {
    const sample = await (this.options.read ?? readSample)();
    this.record(sample);
    this.evaluate(sample);
    const cutoff = new Date(Date.now() - this.options.keepDays * 86_400_000).toISOString();
    this.database.db.prepare("DELETE FROM monitor_samples WHERE at<?").run(cutoff);
    return sample;
  }

  history(metric: Metric, hours: number, points = 120) {
    const since = new Date(Date.now() - hours * 3_600_000).toISOString();
    const rows = this.database.db
      .prepare(`SELECT at,${metric} AS value FROM monitor_samples WHERE at>=? AND ${metric} IS NOT NULL ORDER BY at`)
      .all(since) as Array<{ at: string; value: number }>;
    const values = rows.map((row) => row.value);
    return {
      metric,
      unit: METRIC_UNITS[metric],
      hours,
      samples: rows.length,
      ...(values.length
        ? {
            min: Math.min(...values),
            max: Math.max(...values),
            average: Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10,
            latest: values.at(-1)
          }
        : {}),
      series: downsample(rows, points)
    };
  }

  start(seconds: number) {
    if (seconds <= 0 || this.timer) return;
    this.timer = setInterval(() => void this.tick().catch(() => {}), seconds * 1000);
    this.timer.unref();
    setTimeout(() => void this.tick().catch(() => {}), 3000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
