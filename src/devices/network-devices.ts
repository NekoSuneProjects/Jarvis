import { randomUUID } from "node:crypto";
import type { EventBus } from "../events/event-bus.js";
import type { JarvisDatabase } from "../storage/database.js";

/** Icons a client app can show; anything else falls back to "device". */
export const DEVICE_ICONS = [
  "device", "tv", "speaker", "computer", "laptop", "phone", "tablet", "server", "nas", "router",
  "printer", "camera", "light", "plug", "console", "media-player", "jarvis", "raspberry-pi"
] as const;
export type DeviceIcon = (typeof DEVICE_ICONS)[number];

export interface NetworkDevice {
  id: string;
  name: string;
  kind: string;
  address: string;
  port: number | null;
  mac: string | null;
  room: string | null;
  icon: DeviceIcon;
  source: string;
  details: Record<string, unknown>;
  online: boolean | null;
  lastSeenAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface NetworkDeviceInput {
  name: string;
  address: string;
  kind?: string;
  port?: number | null;
  mac?: string | null;
  room?: string | null;
  icon?: string;
  source?: string;
  details?: Record<string, unknown>;
}

const now = () => new Date().toISOString();

/** A sensible icon from what a device says it is. */
export function guessIcon(kind: string, name = ""): DeviceIcon {
  const text = `${kind} ${name}`.toLowerCase();
  const rules: Array<[RegExp, DeviceIcon]> = [
    [/jarvis/, "jarvis"],
    [/raspberry|\bpi\b/, "raspberry-pi"],
    [/\btv\b|television|chromecast|roku|bravia|shield|mediarenderer|renderer/, "tv"],
    [/speaker|sonos|audio|homepod|echo/, "speaker"],
    [/printer|ipp/, "printer"],
    [/nas|synology|qnap|mediaserver|media server|jellyfin|plex|kodi/, "nas"],
    [/router|gateway|igd|internetgateway/, "router"],
    [/camera|cam\b/, "camera"],
    [/phone|iphone|android/, "phone"],
    [/ipad|tablet/, "tablet"],
    [/laptop|macbook/, "laptop"],
    [/playstation|xbox|switch|console/, "console"],
    [/light|bulb|hue|lifx/, "light"],
    [/plug|socket|shelly|tasmota/, "plug"],
    [/server|ssh/, "server"],
    [/computer|desktop|workstation|pc\b|windows/, "computer"]
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? "device";
}

const icon = (value: string | undefined, kind: string, name: string): DeviceIcon =>
  value && (DEVICE_ICONS as readonly string[]).includes(value) ? (value as DeviceIcon) : guessIcon(kind, name);

/**
 * Devices on the network that the user has added or saved from a scan, with a name,
 * room and icon, and whether they answered the last check.
 */
export class NetworkDevices {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly database: JarvisDatabase,
    private readonly events: EventBus,
    private readonly probe: (address: string, port?: number) => Promise<boolean>
  ) {}

  private row(raw: any): NetworkDevice {
    return {
      id: raw.id,
      name: raw.name,
      kind: raw.kind,
      address: raw.address,
      port: raw.port ?? null,
      mac: raw.mac ?? null,
      room: raw.room ?? null,
      icon: raw.icon,
      source: raw.source,
      details: JSON.parse(raw.details_json || "{}"),
      online: raw.online === null || raw.online === undefined ? null : Boolean(raw.online),
      lastSeenAt: raw.last_seen_at ?? null,
      lastCheckedAt: raw.last_checked_at ?? null,
      createdAt: raw.created_at
    };
  }

  list(filter: { room?: string; online?: boolean } = {}): NetworkDevice[] {
    return (this.database.db.prepare("SELECT * FROM network_devices ORDER BY room IS NULL, room, name").all() as any[])
      .map((raw) => this.row(raw))
      .filter((device) => (filter.room ? device.room?.toLowerCase() === filter.room.toLowerCase() : true))
      .filter((device) => (filter.online === undefined ? true : device.online === filter.online));
  }

  rooms() {
    const rooms = new Map<string, number>();
    for (const device of this.list()) if (device.room) rooms.set(device.room, (rooms.get(device.room) ?? 0) + 1);
    return [...rooms].map(([room, devices]) => ({ room, devices }));
  }

  /** A device by id or by name (case does not matter). */
  get(idOrName: string): NetworkDevice {
    const raw = this.database.db.prepare("SELECT * FROM network_devices WHERE id=? OR name=? COLLATE NOCASE").get(idOrName, idOrName);
    if (!raw) throw new Error(`No device called "${idOrName}"`);
    return this.row(raw);
  }

  add(input: NetworkDeviceInput): NetworkDevice {
    const name = input.name.trim();
    if (!name) throw new Error("A device needs a name");
    if (!input.address.trim()) throw new Error("A device needs an address (IP or host name)");
    const clash = this.database.db.prepare("SELECT id FROM network_devices WHERE name=? COLLATE NOCASE").get(name);
    if (clash) throw new Error(`There is already a device called "${name}"`);
    const kind = input.kind?.trim() || "device";
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO network_devices (id,name,kind,address,port,mac,room,icon,source,details_json,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        name,
        kind,
        input.address.trim(),
        input.port ?? null,
        input.mac ?? null,
        input.room?.trim() || null,
        icon(input.icon, kind, name),
        input.source ?? "manual",
        JSON.stringify(input.details ?? {}),
        now()
      );
    const device = this.get(id);
    this.events.publish("device.added", device);
    return device;
  }

  update(idOrName: string, changes: Partial<Pick<NetworkDeviceInput, "name" | "address" | "port" | "mac" | "room" | "icon" | "kind">>) {
    const device = this.get(idOrName);
    const name = changes.name?.trim() || device.name;
    if (name.toLowerCase() !== device.name.toLowerCase()) {
      const clash = this.database.db.prepare("SELECT id FROM network_devices WHERE name=? COLLATE NOCASE AND id<>?").get(name, device.id);
      if (clash) throw new Error(`There is already a device called "${name}"`);
    }
    const kind = changes.kind?.trim() || device.kind;
    this.database.db
      .prepare("UPDATE network_devices SET name=?,kind=?,address=?,port=?,mac=?,room=?,icon=? WHERE id=?")
      .run(
        name,
        kind,
        changes.address?.trim() || device.address,
        changes.port === undefined ? device.port : changes.port,
        changes.mac === undefined ? device.mac : changes.mac,
        changes.room === undefined ? device.room : changes.room?.trim() || null,
        changes.icon === undefined ? device.icon : icon(changes.icon, kind, name),
        device.id
      );
    return this.get(device.id);
  }

  remove(idOrName: string) {
    const device = this.get(idOrName);
    this.database.db.prepare("DELETE FROM network_devices WHERE id=?").run(device.id);
    this.events.publish("device.removed", { id: device.id, name: device.name });
    return { ok: true, name: device.name };
  }

  /** Checks whether devices answer; publishes device.online / device.offline when that changes. */
  async check(idOrName?: string): Promise<NetworkDevice[]> {
    const devices = idOrName ? [this.get(idOrName)] : this.list();
    const update = this.database.db.prepare("UPDATE network_devices SET online=?,last_checked_at=?,last_seen_at=COALESCE(?,last_seen_at) WHERE id=?");
    await Promise.all(
      devices.map(async (device) => {
        const online = await this.probe(device.address, device.port ?? undefined).catch(() => false);
        const at = now();
        update.run(online ? 1 : 0, at, online ? at : null, device.id);
        if (device.online !== online) {
          this.events.publish(online ? "device.online" : "device.offline", { id: device.id, name: device.name, room: device.room, address: device.address });
        }
      })
    );
    return devices.map((device) => this.get(device.id));
  }

  start(minutes: number) {
    if (minutes <= 0 || this.timer) return;
    this.timer = setInterval(() => void this.check().catch(() => {}), minutes * 60_000);
    this.timer.unref();
    setTimeout(() => void this.check().catch(() => {}), 5000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
