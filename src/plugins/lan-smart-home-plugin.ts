import { z } from "zod";
import { config } from "../config.js";
import { deviceSecretName, type Credentials } from "../security/credentials.js";
import {
  HueIntegration,
  ShellyIntegration,
  TasmotaIntegration,
  type NamedHttpDevice,
} from "../integrations/lan-smart-home.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";
import type { DiscoveryService } from "../devices/discovery.js";

function parseDevices(value: string): Record<string, NamedHttpDevice> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function warnPlaintext(
  label: string,
  variable: string,
  prefix: string,
  devices: Record<string, NamedHttpDevice>,
  vault: (name: string) => string,
) {
  for (const [name, device] of Object.entries(devices)) {
    if (device.password && !vault(name)) {
      console.warn(
        `${label} device ${name} has its password in ${variable}. Store it in the vault as ${deviceSecretName(prefix, name)} and remove it from .env.`,
      );
    }
  }
}

export function createLanSmartHomePlugin(
  credentials: Credentials,
  discovery?: DiscoveryService,
): JarvisPlugin {
  const hue = new HueIntegration(
    config.hue.url,
    credentials.source("HUE_USERNAME"),
  );
  const vaultPassword = (prefix: string) => (name: string) =>
    credentials.named(deviceSecretName(prefix, name));
  const shellyDevices = parseDevices(config.shellyDevicesJson);
  const tasmotaDevices = parseDevices(config.tasmotaDevicesJson);
  warnPlaintext(
    "Shelly",
    "SHELLY_DEVICES_JSON",
    "SHELLY_PASSWORD",
    shellyDevices,
    vaultPassword("SHELLY_PASSWORD"),
  );
  warnPlaintext(
    "Tasmota",
    "TASMOTA_DEVICES_JSON",
    "TASMOTA_PASSWORD",
    tasmotaDevices,
    vaultPassword("TASMOTA_PASSWORD"),
  );
  const shelly = new ShellyIntegration(
    shellyDevices,
    vaultPassword("SHELLY_PASSWORD"),
  );
  const tasmota = new TasmotaIntegration(
    tasmotaDevices,
    vaultPassword("TASMOTA_PASSWORD"),
  );

  return {
    id: "lan-smart-home",
    name: "LAN Smart Home",
    version: "0.1.0",
    description:
      "Direct local Hue, Shelly and Tasmota control without a cloud dependency.",
    configured: (tool) => {
      if (tool.name.startsWith("hue.")) return hue.configured;
      if (tool.name.startsWith("shelly.")) return shelly.list().length > 0;
      return tasmota.list().length > 0;
    },
    tools: [
      {
        name: "hue.discover",
        description:
          "Discover Philips Hue bridges on the local network using SSDP/UPnP hints.",
        capability: "smart-home.read",
        async execute() {
          if (!discovery) return [];
          const devices = await discovery.ssdpScan(2500, "ssdp:all");
          return devices.filter((item: any) => {
            const text = JSON.stringify(item).toLowerCase();
            return (
              text.includes("philips hue") ||
              text.includes("hue bridge") ||
              text.includes("ipbridge")
            );
          });
        },
      },
      {
        name: "hue.pair",
        description:
          "Pair with a Philips Hue bridge after the bridge link button is pressed.",
        capability: "smart-home.control",
        async execute(input) {
          const value = z
            .object({
              baseUrl: z.string().url(),
              deviceType: z.string().default("nekosune_jarvis#assistant"),
            })
            .parse(input);
          return HueIntegration.pair(value.baseUrl, value.deviceType);
        },
      },
      {
        name: "hue.scenes",
        description: "List Philips Hue scenes.",
        capability: "smart-home.read",
        async execute() {
          return hue.scenes();
        },
      },
      {
        name: "hue.entertainment",
        description: "List Philips Hue entertainment zones.",
        capability: "smart-home.read",
        async execute() {
          return hue.entertainmentZones();
        },
      },
      {
        name: "hue.lights",
        description:
          "List Philips Hue lights from the configured local bridge.",
        capability: "smart-home.read",
        async execute() {
          return hue.lights();
        },
      },
      {
        name: "hue.groups",
        description: "List Philips Hue groups/rooms from the local bridge.",
        capability: "smart-home.read",
        async execute() {
          return hue.groups();
        },
      },
      defineTool({
        name: "hue.light.set",
        description:
          "Set a Hue light state. Supports on, bri, hue, sat, ct, xy and transitiontime.",
        capability: "smart-home.control",
        input: z.object({
          id: z.string().min(1),
          state: z.record(z.string(), z.unknown()),
        }),
        async execute(value) {
          return hue.lightState(value.id, value.state);
        },
      }),
      defineTool({
        name: "hue.group.set",
        description: "Set a Hue group/room action.",
        capability: "smart-home.control",
        input: z.object({
          id: z.string().min(1),
          state: z.record(z.string(), z.unknown()),
        }),
        async execute(value) {
          return hue.groupAction(value.id, value.state);
        },
      }),
      {
        name: "shelly.devices",
        description: "List configured Shelly devices.",
        capability: "smart-home.read",
        async execute() {
          return shelly.list();
        },
      },
      {
        name: "shelly.gen1.status",
        description: "Read status from a Shelly Gen1 device.",
        capability: "smart-home.read",
        async execute(input) {
          const value = z.object({ device: z.string().min(1) }).parse(input);
          return shelly.gen1Status(value.device);
        },
      },
      {
        name: "shelly.gen1.relay",
        description: "Control a Shelly Gen1 relay channel.",
        capability: "smart-home.control",
        async execute(input) {
          const value = z
            .object({
              device: z.string().min(1),
              id: z.number().int().min(0).default(0),
              on: z.boolean(),
            })
            .parse(input);
          return shelly.gen1Relay(value.device, value.id, value.on);
        },
      },
      defineTool({
        name: "shelly.status",
        description: "Read Shelly device status.",
        capability: "smart-home.read",
        input: z.object({ device: z.string().min(1) }),
        async execute(value) {
          return shelly.status(value.device);
        },
      }),
      defineTool({
        name: "shelly.info",
        description: "Read Shelly device information.",
        capability: "smart-home.read",
        input: z.object({ device: z.string().min(1) }),
        async execute(value) {
          return shelly.info(value.device);
        },
      }),
      defineTool({
        name: "shelly.switch",
        description:
          "Turn a Shelly switch channel on/off, optionally with toggle-after seconds.",
        capability: "smart-home.control",
        input: z.object({
          device: z.string().min(1),
          id: z.number().int().min(0).default(0),
          on: z.boolean(),
          toggleAfter: z.number().positive().optional(),
        }),
        async execute(value) {
          return shelly.switchSet(
            value.device,
            value.id,
            value.on,
            value.toggleAfter,
          );
        },
      }),
      {
        name: "tasmota.devices",
        description: "List configured Tasmota devices.",
        capability: "smart-home.read",
        async execute() {
          return tasmota.list();
        },
      },
      defineTool({
        name: "tasmota.status",
        description: "Read full Tasmota device status.",
        capability: "smart-home.read",
        input: z.object({ device: z.string().min(1) }),
        async execute(value) {
          return tasmota.status(value.device);
        },
      }),
      defineTool({
        name: "tasmota.power",
        description: "Turn a Tasmota relay channel on/off.",
        capability: "smart-home.control",
        input: z.object({
          device: z.string().min(1),
          on: z.boolean(),
          index: z.number().int().min(1).max(32).default(1),
        }),
        async execute(value) {
          return tasmota.power(value.device, value.on, value.index);
        },
      }),
      defineTool({
        name: "tasmota.dimmer",
        description: "Set Tasmota dimmer brightness 0-100.",
        capability: "smart-home.control",
        input: z.object({
          device: z.string().min(1),
          percent: z.number().min(0).max(100),
        }),
        async execute(value) {
          return tasmota.dimmer(value.device, value.percent);
        },
      }),
      defineTool({
        name: "tasmota.command",
        description:
          "Send a raw Tasmota command. Requires smart-home control approval.",
        capability: "smart-home.control",
        input: z.object({
          device: z.string().min(1),
          command: z.string().min(1).max(1000),
        }),
        async execute(value) {
          return tasmota.command(value.device, value.command);
        },
      }),
    ],
  };
}
