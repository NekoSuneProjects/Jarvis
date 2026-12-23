import fs from "node:fs/promises";
import path from "node:path";
import si from "systeminformation";
import { z } from "zod";
import { METRICS, METRIC_UNITS, alertRuleSchema, seriesSvg, type SystemMonitor } from "../assistant/system-monitor.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const gb = (bytes: number) => Math.round((bytes / 1e9) * 10) / 10;

export function createSystemHealthPlugin(monitor: SystemMonitor): JarvisPlugin {
  return {
    id: "system-health",
    name: "System Health",
    version: "0.1.0",
    description: "Disk health, battery, running services, history graphs and alerts for this computer.",
    tools: [
      defineTool({
        name: "system.monitor.disk_health",
        description: "Physical drives with their SMART health, type, size and temperature where the drive reports it.",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          const drives = await si.diskLayout();
          return drives.map((drive) => ({
            name: drive.name || drive.device,
            type: drive.type,
            interface: drive.interfaceType,
            sizeGB: gb(drive.size),
            vendor: drive.vendor,
            health: drive.smartStatus === "Ok" ? "good" : drive.smartStatus === "Predicted Failure" ? "FAILING: back up now" : drive.smartStatus || "unknown",
            ...(drive.temperature ? { temperatureC: drive.temperature } : {})
          }));
        }
      }),
      defineTool({
        name: "system.monitor.battery",
        description: "Battery level, whether it is charging, time left and wear.",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          const battery = await si.battery();
          if (!battery.hasBattery) return { hasBattery: false };
          return {
            hasBattery: true,
            percent: battery.percent,
            charging: battery.isCharging,
            pluggedIn: battery.acConnected,
            ...(battery.timeRemaining > 0 ? { minutesLeft: battery.timeRemaining } : {}),
            ...(battery.designedCapacity && battery.maxCapacity
              ? { healthPercent: Math.round((battery.maxCapacity / battery.designedCapacity) * 100) }
              : {}),
            cycles: battery.cycleCount || undefined
          };
        }
      }),
      defineTool({
        name: "system.monitor.services",
        description: "Running services and background programs, or the state of named ones (such as nginx, docker, sshd).",
        capability: "system.read",
        input: z.object({ names: z.array(z.string().min(1)).optional(), limit: z.number().int().min(1).max(300).default(60) }),
        async execute(value) {
          const services = await si.services(value.names?.length ? value.names.join(",") : "*");
          const list = (Array.isArray(services) ? services : [services]).map((service) => ({
            name: service.name,
            running: service.running,
            ...(service.startmode ? { start: service.startmode } : {}),
            ...(service.running ? { cpu: service.cpu, memoryPercent: service.mem } : {})
          }));
          return value.names?.length ? list : list.filter((service) => service.running).slice(0, value.limit);
        }
      }),
      defineTool({
        name: "system.monitor.history",
        description: "How a reading (cpu, memory, disk, temperature, battery) changed over the last hours: min, max, average and a series to graph.",
        capability: "system.read",
        input: z.object({ metric: z.enum(METRICS), hours: z.number().min(0.1).max(24 * 30).default(24), points: z.number().int().min(5).max(1000).default(60) }),
        async execute(value) {
          return monitor.history(value.metric, value.hours, value.points);
        }
      }),
      defineTool({
        name: "system.monitor.graph",
        description: "Save a graph (SVG image) of a reading over time into the workspace.",
        capability: "files.write",
        input: z.object({ metric: z.enum(METRICS), hours: z.number().min(0.1).max(24 * 30).default(24), path: z.string().optional() }),
        async execute(value) {
          const history = monitor.history(value.metric, value.hours, 300);
          const file = workspacePath(value.path ?? `graphs/${value.metric}-${value.hours}h.svg`);
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, seriesSvg(history.series, `${value.metric} over ${value.hours} h`, METRIC_UNITS[value.metric]), "utf8");
          return { ok: true, path: file, samples: history.samples };
        }
      }),
      defineTool({
        name: "system.monitor.alerts",
        description: "The alert rules (such as CPU over 95% for 10 minutes) and which alerts are active now.",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          return { rules: monitor.rules(), active: monitor.activeAlerts() };
        }
      }),
      defineTool({
        name: "system.monitor.alerts.set",
        description: "Replace the system alert rules. An empty list turns alerts off.",
        capability: "notifications.send",
        input: z.object({ rules: z.array(alertRuleSchema) }),
        async execute(value) {
          return { rules: monitor.setRules(value.rules) };
        }
      })
    ]
  };
}
