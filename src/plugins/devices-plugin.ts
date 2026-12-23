import path from "node:path";
import { z } from "zod";
import type { AgentFiles } from "../devices/agent-files.js";
import type { DeviceRegistry } from "../devices/device-registry.js";
import type { EventBus } from "../events/event-bus.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export const AGENT_COMMANDS = ["system.info", "process.list", "app.open", "url.open", "screenshot", "notify", "file.receive", "file.send", "power"] as const;

/** Waits for a queued command to finish, up to `seconds`. */
async function waitFor(devices: DeviceRegistry, deviceId: string, commandId: string, seconds: number) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const command = devices.command(deviceId, commandId);
    if (command && (command.status === "completed" || command.status === "failed")) return command;
    if (Date.now() >= end) return command;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

const deviceId = z.string().min(1).describe("A device id from devices.list");
const wait = z.number().int().min(0).max(120).default(30).describe("Seconds to wait for the device to answer (it checks in every heartbeat)");

export function createDevicesPlugin(devices: DeviceRegistry, options: { files?: AgentFiles; events?: EventBus } = {}): JarvisPlugin {
  const { files, events } = options;
  const queue = (id: string, command: (typeof AGENT_COMMANDS)[number], args: Record<string, unknown> = {}) => {
    const queued = devices.enqueueCommand(id, command, args);
    events?.publish("device.command.queued", queued);
    return queued;
  };
  const needFiles = () => {
    if (!files) throw new Error("Device file transfer is not available");
    return files;
  };

  return {
    id: "devices",
    name: "Devices",
    version: "0.2.0",
    description: "Paired Jarvis agents: telemetry, commands, screenshots, notifications, file transfer and power.",
    tools: [
      defineTool({
        name: "devices.list",
        description: "List paired Jarvis devices and their latest telemetry.",
        capability: "devices.read",
        input: z.object({}),
        async execute() {
          return devices.list();
        }
      }),
      defineTool({
        name: "devices.command",
        description: "Queue an allowlisted command on a paired Jarvis agent, and optionally wait for its result.",
        capability: "devices.manage",
        input: z.object({ deviceId, command: z.enum(AGENT_COMMANDS), args: z.record(z.unknown()).default({}), wait: z.number().int().min(0).max(120).default(0) }),
        async execute(value) {
          const queued = queue(value.deviceId, value.command, value.args);
          return value.wait ? waitFor(devices, value.deviceId, queued.id, value.wait) : queued;
        }
      }),
      defineTool({
        name: "devices.command.result",
        description: "The status and result of a command queued on a device.",
        capability: "devices.read",
        input: z.object({ deviceId, commandId: z.string().min(1) }),
        async execute(value) {
          const command = devices.command(value.deviceId, value.commandId);
          if (!command) throw new Error("Command not found");
          return command;
        }
      }),
      defineTool({
        name: "devices.screenshot",
        description: "Take a screenshot on a paired computer and save it into the workspace.",
        capability: "computer.screenshot",
        input: z.object({ deviceId, wait }),
        async execute(value) {
          const queued = queue(value.deviceId, "screenshot");
          const command = await waitFor(devices, value.deviceId, queued.id, value.wait);
          if (!command || command.status !== "completed") {
            return command?.status === "failed" ? { ok: false, error: (command.result as any)?.error } : { ok: false, pending: true, commandId: queued.id };
          }
          const file = (command.result as any)?.file;
          if (!file?.id) return { ok: false, error: "The device sent no screenshot" };
          return needFiles().saveTo(file.id, workspacePath(path.posix.join("screenshots", `${value.deviceId.slice(0, 8)}-${Date.now()}.png`)));
        }
      }),
      defineTool({
        name: "devices.notify",
        description: "Show a notification on a paired computer.",
        capability: "notifications.send",
        input: z.object({ deviceId, title: z.string().min(1).max(100).default("Jarvis"), text: z.string().min(1).max(500) }),
        async execute(value) {
          return queue(value.deviceId, "notify", { title: value.title, text: value.text });
        }
      }),
      defineTool({
        name: "devices.power",
        description: "Lock, sleep, restart or shut down a paired computer (the agent must allow power actions), or cancel a pending shutdown.",
        capability: "system.power",
        input: z.object({ deviceId, action: z.enum(["lock", "sleep", "restart", "shutdown", "cancel"]), delaySeconds: z.number().int().min(0).max(3600).default(0) }),
        async execute(value) {
          return queue(value.deviceId, "power", { action: value.action, delaySeconds: value.delaySeconds });
        }
      }),
      defineTool({
        name: "devices.file.send",
        description: "Send a workspace file to a paired computer (it lands in the agent's inbox folder).",
        capability: "devices.manage",
        input: z.object({ deviceId, path: z.string().min(1) }),
        async execute(value) {
          const file = await needFiles().send(value.deviceId, workspacePath(value.path));
          return { file, command: queue(value.deviceId, "file.receive", { fileId: file.id, name: file.name }) };
        }
      }),
      defineTool({
        name: "devices.file.fetch",
        description: "Ask a paired computer for a file from its share folder; it appears in devices.files.",
        capability: "devices.manage",
        input: z.object({ deviceId, path: z.string().min(1).describe("Path inside the agent's share folder"), wait }),
        async execute(value) {
          const queued = queue(value.deviceId, "file.send", { path: value.path });
          return value.wait ? waitFor(devices, value.deviceId, queued.id, value.wait) : queued;
        }
      }),
      defineTool({
        name: "devices.files",
        description: "Files received from and sent to paired computers.",
        capability: "devices.read",
        input: z.object({ deviceId: z.string().optional() }),
        async execute(value) {
          return needFiles().list(value.deviceId);
        }
      }),
      defineTool({
        name: "devices.file.save",
        description: "Copy a file received from a device into the workspace.",
        capability: "files.write",
        input: z.object({ fileId: z.string().min(1), path: z.string().optional() }),
        async execute(value) {
          const store = needFiles();
          const file = store.get(value.fileId);
          if (!file) throw new Error("File not found");
          return store.saveTo(value.fileId, workspacePath(value.path ?? path.posix.join("downloads", file.name)));
        }
      })
    ]
  };
}
