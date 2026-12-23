import { z } from "zod";
import type { DiscoveryService } from "../devices/discovery.js";
import { DEVICE_ICONS, guessIcon, type NetworkDevices } from "../devices/network-devices.js";
import { parseDescription } from "../integrations/upnp.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const duration = z.number().int().min(500).max(15000).default(3000);

export function createDiscoveryPlugin(discovery: DiscoveryService, networkDevices?: NetworkDevices): JarvisPlugin {
  const deviceTools = networkDevices
    ? [
        defineTool({
          name: "devices.network.list",
          description: "List saved network devices with their room, icon and whether they are online.",
          capability: "devices.read",
          input: z.object({ room: z.string().optional(), online: z.boolean().optional() }),
          async execute(value) {
            return networkDevices.list(value);
          }
        }),
        defineTool({
          name: "devices.network.rooms",
          description: "List the rooms devices are assigned to.",
          capability: "devices.read",
          input: z.object({}),
          async execute() {
            return networkDevices.rooms();
          }
        }),
        defineTool({
          name: "devices.network.add",
          description: "Add a device by hand, or save one found by a scan, with a name, room and icon.",
          capability: "devices.manage",
          input: z.object({
            name: z.string().min(1).max(80),
            address: z.string().min(1).describe("IP address or host name"),
            kind: z.string().optional().describe("Such as tv, nas, printer, jarvis-agent"),
            port: z.number().int().min(1).max(65535).optional().describe("A port to check it is online"),
            mac: z.string().optional(),
            room: z.string().optional(),
            icon: z.enum(DEVICE_ICONS).optional()
          }),
          async execute(value) {
            return networkDevices.add({ ...value, source: "manual" });
          }
        }),
        defineTool({
          name: "devices.network.update",
          description: "Rename a device, move it to a room, or change its icon, address or port.",
          capability: "devices.manage",
          input: z.object({
            device: z.string().min(1).describe("Its current name or id"),
            name: z.string().min(1).max(80).optional(),
            room: z.string().nullable().optional().describe("Empty or null to take it out of its room"),
            icon: z.enum(DEVICE_ICONS).optional(),
            address: z.string().optional(),
            port: z.number().int().min(1).max(65535).nullable().optional(),
            kind: z.string().optional()
          }),
          async execute({ device, ...changes }) {
            return networkDevices.update(device, changes);
          }
        }),
        defineTool({
          name: "devices.network.remove",
          description: "Forget a saved network device.",
          capability: "devices.manage",
          input: z.object({ device: z.string().min(1) }),
          async execute(value) {
            return networkDevices.remove(value.device);
          }
        }),
        defineTool({
          name: "devices.network.check",
          description: "Check now whether a device (or all of them) is online.",
          capability: "devices.read",
          input: z.object({ device: z.string().optional() }),
          async execute(value) {
            return (await networkDevices.check(value.device)).map(({ name, room, address, online, lastSeenAt }) => ({ name, room, address, online, lastSeenAt }));
          }
        })
      ]
    : [];

  return {
    id: "discovery",
    name: "Device Discovery",
    version: "0.2.0",
    description: "Discover local-network devices (mDNS/Bonjour, SSDP/UPnP, Jarvis agents) and keep a list of them by room.",
    tools: [
      defineTool({
        name: "discovery.mdns",
        description: "Scan the local network for mDNS/Bonjour services, optionally by service type.",
        capability: "devices.read",
        input: z.object({ type: z.string().optional().describe("Such as http, googlecast, ipp, ssh"), durationMs: duration }),
        async execute(value) {
          return discovery.mdnsScan(value);
        }
      }),
      defineTool({
        name: "discovery.ssdp",
        description: "Scan the local network for SSDP/UPnP devices and services (raw replies).",
        capability: "devices.read",
        input: z.object({ target: z.string().default("ssdp:all"), durationMs: duration }),
        async execute(value) {
          return discovery.ssdpScan(value.durationMs, value.target);
        }
      }),
      defineTool({
        name: "discovery.upnp",
        description: "Find UPnP devices and read each one's name, maker, model and kind.",
        capability: "devices.read",
        input: z.object({ durationMs: duration }),
        async execute(value) {
          const replies = await discovery.ssdpScan(value.durationMs, "upnp:rootdevice");
          const locations = [...new Set(replies.map((reply) => reply.headers.location).filter(Boolean))];
          const described = await Promise.allSettled(
            locations.map(async (location) => {
              const response = await fetch(location, { signal: AbortSignal.timeout(4000) });
              const { services, ...device } = parseDescription(await response.text(), location);
              return { ...device, address: new URL(location).hostname, icon: guessIcon(device.deviceType, `${device.name} ${device.model ?? ""}`), services: services.length };
            })
          );
          return described.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
        }
      }),
      defineTool({
        name: "discovery.jarvis",
        description: "Find other Jarvis cores and agents on the network.",
        capability: "devices.read",
        input: z.object({ durationMs: duration }),
        async execute(value) {
          const found = await discovery.mdnsScan({ type: "nekosune-jarvis", durationMs: value.durationMs });
          return found.map((service) => ({
            name: service.name,
            host: service.host,
            addresses: service.addresses,
            port: service.port,
            role: (service.txt as Record<string, string> | undefined)?.role ?? "core",
            version: (service.txt as Record<string, string> | undefined)?.version
          }));
        }
      }),
      ...deviceTools
    ]
  };
}
