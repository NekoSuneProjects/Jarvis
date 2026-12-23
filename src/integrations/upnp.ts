import { XMLParser } from "fast-xml-parser";
import type { SsdpDevice } from "../devices/discovery.js";

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", removeNSPrefix: true, parseTagValue: false });

export const UPNP = {
  renderer: "urn:schemas-upnp-org:device:MediaRenderer:1",
  server: "urn:schemas-upnp-org:device:MediaServer:1",
  avTransport: "urn:schemas-upnp-org:service:AVTransport:1",
  renderingControl: "urn:schemas-upnp-org:service:RenderingControl:1",
  contentDirectory: "urn:schemas-upnp-org:service:ContentDirectory:1"
} as const;

export interface UpnpService {
  type: string;
  controlUrl: string;
}

export interface UpnpDevice {
  name: string;
  udn: string;
  kind: "renderer" | "server" | "other";
  deviceType: string;
  manufacturer?: string;
  model?: string;
  location: string;
  services: UpnpService[];
}

export interface DidlEntry {
  id: string;
  title: string;
  kind: "folder" | "item";
  class: string;
  childCount?: number;
  url?: string;
  mimeType?: string;
  duration?: string;
  artist?: string;
  album?: string;
}

const list = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
const text = (value: unknown): string => (value === undefined || value === null ? "" : typeof value === "object" ? String((value as any)["#text"] ?? "") : String(value));

export const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Reads a device description document: its name, kind and the control URLs of its services. */
export function parseDescription(xml: string, location: string): UpnpDevice {
  const root = parser.parse(xml)?.root;
  if (!root?.device) throw new Error("Not a UPnP device description");
  const base = text(root.URLBase) || location;
  const services: UpnpService[] = [];
  const walk = (device: any) => {
    for (const service of list(device.serviceList?.service)) {
      services.push({ type: text(service.serviceType), controlUrl: new URL(text(service.controlURL), base).toString() });
    }
    for (const child of list(device.deviceList?.device)) walk(child);
  };
  walk(root.device);
  const deviceType = text(root.device.deviceType);
  return {
    name: text(root.device.friendlyName) || new URL(location).hostname,
    udn: text(root.device.UDN),
    kind: /MediaRenderer/.test(deviceType) ? "renderer" : /MediaServer/.test(deviceType) ? "server" : "other",
    deviceType,
    ...(root.device.manufacturer ? { manufacturer: text(root.device.manufacturer) } : {}),
    ...(root.device.modelName ? { model: text(root.device.modelName) } : {}),
    location,
    services
  };
}

/** Reads DIDL-Lite, the listing format of media servers. */
export function parseDidl(xml: string): DidlEntry[] {
  const didl = parser.parse(xml)?.["DIDL-Lite"];
  if (!didl) return [];
  const entries: DidlEntry[] = [];
  for (const container of list(didl.container)) {
    entries.push({
      id: container["@id"],
      title: text(container.title),
      kind: "folder",
      class: text(container.class),
      ...(container["@childCount"] !== undefined ? { childCount: Number(container["@childCount"]) } : {})
    });
  }
  for (const item of list(didl.item)) {
    const resource = list(item.res)[0];
    const protocol = typeof resource === "object" ? String(resource?.["@protocolInfo"] ?? "") : "";
    entries.push({
      id: item["@id"],
      title: text(item.title),
      kind: "item",
      class: text(item.class),
      ...(resource ? { url: text(resource) } : {}),
      ...(protocol.split(":")[2] ? { mimeType: protocol.split(":")[2] } : {}),
      ...(typeof resource === "object" && resource?.["@duration"] ? { duration: String(resource["@duration"]) } : {}),
      ...(item.creator || item.artist ? { artist: text(item.artist ?? item.creator) } : {}),
      ...(item.album ? { album: text(item.album) } : {})
    });
  }
  return entries;
}

/** Minimal DIDL-Lite for one item, which many TVs and speakers need before they will play a URL. */
export function didlFor(url: string, title: string, mimeType = "video/mp4"): string {
  const upnpClass = mimeType.startsWith("audio") ? "object.item.audioItem.musicTrack" : mimeType.startsWith("image") ? "object.item.imageItem.photo" : "object.item.videoItem";
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    `<item id="0" parentID="-1" restricted="1"><dc:title>${escapeXml(title)}</dc:title><upnp:class>${upnpClass}</upnp:class>` +
    `<res protocolInfo="http-get:*:${escapeXml(mimeType)}:*">${escapeXml(url)}</res></item></DIDL-Lite>`
  );
}

export function guessMimeType(url: string): string {
  const extension = new URL(url).pathname.split(".").pop()?.toLowerCase() ?? "";
  return (
    {
      mp3: "audio/mpeg",
      flac: "audio/flac",
      m4a: "audio/mp4",
      aac: "audio/aac",
      ogg: "audio/ogg",
      wav: "audio/wav",
      mkv: "video/x-matroska",
      avi: "video/x-msvideo",
      webm: "video/webm",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png"
    } as Record<string, string>
  )[extension] ?? "video/mp4";
}

export class UpnpClient {
  /** Devices found so far, by their description URL. */
  private readonly known = new Map<string, UpnpDevice>();

  constructor(private readonly scan: (durationMs: number, target: string) => Promise<SsdpDevice[]>) {}

  async describe(location: string): Promise<UpnpDevice> {
    const response = await fetch(location, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`UPnP description HTTP ${response.status}`);
    const device = parseDescription(await response.text(), location);
    this.known.set(location, device);
    return device;
  }

  /** Media renderers (TVs, speakers) and media servers on the network. */
  async discover(kind: "renderer" | "server" | "all" = "all", durationMs = 3000) {
    const targets = kind === "all" ? [UPNP.renderer, UPNP.server] : [UPNP[kind]];
    const found = (await Promise.all(targets.map((target) => this.scan(durationMs, target)))).flat();
    const locations = [...new Set(found.map((device) => device.headers.location).filter(Boolean))];
    const devices = (await Promise.allSettled(locations.map((location) => this.describe(location))))
      .flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
      .filter((device) => kind === "all" || device.kind === kind);
    return devices.map(({ services, ...device }) => ({ ...device, services: services.map((service) => service.type.split(":").at(-2)) }));
  }

  /** A device by name, UDN or description URL, from earlier scans; scans once if needed. */
  async device(name: string, kind?: "renderer" | "server"): Promise<UpnpDevice> {
    if (/^https?:\/\//.test(name)) return this.known.get(name) ?? this.describe(name);
    const find = () => {
      const wanted = name.toLowerCase();
      const candidates = [...this.known.values()].filter((device) => !kind || device.kind === kind);
      return (
        candidates.find((device) => device.udn === name || device.name.toLowerCase() === wanted) ??
        candidates.find((device) => device.name.toLowerCase().includes(wanted))
      );
    };
    if (!find()) await this.discover(kind ?? "all");
    const device = find();
    if (!device) throw new Error(`No ${kind === "server" ? "media server" : kind === "renderer" ? "TV or speaker" : "DLNA device"} called "${name}" was found`);
    return device;
  }

  async action(device: UpnpDevice, serviceType: string, action: string, args: Record<string, string | number> = {}) {
    const service = device.services.find((candidate) => candidate.type.startsWith(serviceType.replace(/:\d+$/, "")));
    if (!service) throw new Error(`${device.name} does not support ${serviceType.split(":").at(-2)}`);
    const body =
      '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
      `<u:${action} xmlns:u="${service.type}">` +
      Object.entries(args).map(([key, value]) => `<${key}>${escapeXml(String(value))}</${key}>`).join("") +
      `</u:${action}></s:Body></s:Envelope>`;
    const response = await fetch(service.controlUrl, {
      method: "POST",
      headers: { "content-type": 'text/xml; charset="utf-8"', SOAPACTION: `"${service.type}#${action}"` },
      body,
      signal: AbortSignal.timeout(10000)
    });
    const reply = await response.text();
    const parsed = parser.parse(reply)?.Envelope?.Body;
    if (!response.ok) {
      const fault = parsed?.Fault?.detail?.UPnPError;
      throw new Error(`${device.name} refused ${action}: ${fault ? `${text(fault.errorDescription) || "error"} (${text(fault.errorCode)})` : `HTTP ${response.status}`}`);
    }
    const result = parsed?.[`${action}Response`] ?? {};
    return Object.fromEntries(Object.entries(result).filter(([key]) => !key.startsWith("@")).map(([key, value]) => [key, text(value)]));
  }

  async browse(serverName: string, objectId = "0", start = 0, count = 50) {
    const server = await this.device(serverName, "server");
    const result = await this.action(server, UPNP.contentDirectory, "Browse", {
      ObjectID: objectId,
      BrowseFlag: "BrowseDirectChildren",
      Filter: "*",
      StartingIndex: start,
      RequestedCount: count,
      SortCriteria: ""
    });
    return { server: server.name, total: Number(result.TotalMatches ?? 0), entries: parseDidl(result.Result ?? "") };
  }

  async play(rendererName: string, url: string, title = "Jarvis", mimeType = guessMimeType(url)) {
    const renderer = await this.device(rendererName, "renderer");
    await this.action(renderer, UPNP.avTransport, "SetAVTransportURI", { InstanceID: 0, CurrentURI: url, CurrentURIMetaData: didlFor(url, title, mimeType) });
    await this.action(renderer, UPNP.avTransport, "Play", { InstanceID: 0, Speed: 1 });
    return { ok: true, renderer: renderer.name };
  }

  async transport(rendererName: string, command: "Play" | "Pause" | "Stop" | "Next" | "Previous") {
    const renderer = await this.device(rendererName, "renderer");
    await this.action(renderer, UPNP.avTransport, command, { InstanceID: 0, ...(command === "Play" ? { Speed: 1 } : {}) });
    return { ok: true, renderer: renderer.name };
  }

  async volume(rendererName: string, volume?: number, mute?: boolean) {
    const renderer = await this.device(rendererName, "renderer");
    if (volume !== undefined) {
      await this.action(renderer, UPNP.renderingControl, "SetVolume", { InstanceID: 0, Channel: "Master", DesiredVolume: Math.round(Math.max(0, Math.min(100, volume))) });
    }
    if (mute !== undefined) await this.action(renderer, UPNP.renderingControl, "SetMute", { InstanceID: 0, Channel: "Master", DesiredMute: mute ? 1 : 0 });
    return { ok: true, renderer: renderer.name, ...(volume !== undefined ? { volume } : {}), ...(mute !== undefined ? { muted: mute } : {}) };
  }

  async state(rendererName: string) {
    const renderer = await this.device(rendererName, "renderer");
    const transport = await this.action(renderer, UPNP.avTransport, "GetTransportInfo", { InstanceID: 0 });
    const position = await this.action(renderer, UPNP.avTransport, "GetPositionInfo", { InstanceID: 0 }).catch(() => ({}) as Record<string, string>);
    const volume = await this.action(renderer, UPNP.renderingControl, "GetVolume", { InstanceID: 0, Channel: "Master" }).catch(() => ({}) as Record<string, string>);
    const title = position.TrackMetaData ? parseDidl(position.TrackMetaData)[0]?.title : undefined;
    return {
      renderer: renderer.name,
      state: transport.CurrentTransportState,
      ...(title ? { title } : {}),
      ...(position.TrackURI ? { url: position.TrackURI } : {}),
      ...(position.RelTime ? { position: position.RelTime, length: position.TrackDuration } : {}),
      ...(volume.CurrentVolume !== undefined ? { volume: Number(volume.CurrentVolume) } : {})
    };
  }
}
