import dgram from "node:dgram";

const CLIENT_ID = "nekosune-jarvis-core";

export interface PlexItem {
  key: string;
  title: string;
  type: string;
  year?: number;
  show?: string;
  season?: number;
  episode?: number;
  progressPct?: number;
}

export interface PlexPlayer {
  id: string;
  name: string;
  product: string;
  state?: string;
  nowPlaying?: PlexItem;
}

export interface PlexServer {
  name: string;
  id: string;
  address: string;
  port: number;
  url: string;
  version?: string;
}

export function simplifyPlexItem(item: any): PlexItem {
  const duration = Number(item.duration ?? 0);
  const offset = Number(item.viewOffset ?? 0);
  return {
    key: String(item.ratingKey),
    title: item.title,
    type: item.type,
    ...(item.year ? { year: item.year } : {}),
    ...(item.grandparentTitle && item.type === "episode" ? { show: item.grandparentTitle, season: item.parentIndex, episode: item.index } : {}),
    ...(item.type === "track" && item.grandparentTitle ? { show: item.grandparentTitle } : {}),
    ...(duration && offset ? { progressPct: Math.round((offset / duration) * 100) } : {})
  };
}

/** Parses a Plex "GDM" discovery reply: HTTP-like lines such as "Name: Lounge". */
export function parseGdmReply(text: string, address: string): PlexServer | null {
  if (!/^HTTP\/1\.\d 200/i.test(text)) return null;
  const fields: Record<string, string> = {};
  for (const line of text.split(/\r?\n/).slice(1)) {
    const index = line.indexOf(":");
    if (index > 0) fields[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
  }
  if (fields["content-type"] && !/plex\/media-server/i.test(fields["content-type"])) return null;
  const port = Number(fields.port ?? 32400);
  return {
    name: fields.name ?? address,
    id: fields["resource-identifier"] ?? "",
    address,
    port,
    url: `http://${address}:${port}`,
    ...(fields.version ? { version: fields.version } : {})
  };
}

/** Finds Plex servers on the network with Plex's own discovery (GDM, UDP port 32414). */
export function discoverPlexServers(
  durationMs = 2500,
  targets: Array<{ host: string; port: number }> = [
    { host: "239.0.0.250", port: 32414 },
    { host: "255.255.255.255", port: 32414 }
  ]
): Promise<PlexServer[]> {
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  const servers = new Map<string, PlexServer>();
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      socket.close();
      resolve([...servers.values()]);
    };
    socket.on("message", (message, remote) => {
      const server = parseGdmReply(message.toString("utf8"), remote.address);
      if (server) servers.set(server.id || server.url, server);
    });
    socket.once("error", (error) => {
      if (done) return;
      done = true;
      socket.close();
      reject(error);
    });
    socket.bind(() => {
      socket.setBroadcast(true);
      const message = Buffer.from("M-SEARCH * HTTP/1.1\r\n\r\n");
      for (const target of targets) socket.send(message, target.port, target.host, () => {});
    });
    setTimeout(finish, Math.max(300, Math.min(durationMs, 10000)));
  });
}

export class PlexIntegration {
  private commandId = 1;
  private identityCache?: string;

  constructor(private readonly baseUrl: string, private readonly token: () => string) {}

  get configured() {
    return Boolean(this.baseUrl && this.token());
  }

  private async request(path: string, headers: Record<string, string> = {}): Promise<any> {
    if (!this.configured) throw new Error("Plex is not configured");
    const response = await fetch(this.baseUrl.replace(/\/$/, "") + path, {
      headers: {
        accept: "application/json",
        "X-Plex-Token": this.token(),
        "X-Plex-Client-Identifier": CLIENT_ID,
        "X-Plex-Product": "Jarvis",
        ...headers
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Plex HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  }

  identity() {
    return this.request("/identity");
  }

  async libraries() {
    const body = await this.request("/library/sections");
    return (body.MediaContainer?.Directory ?? []).map((section: any) => ({
      key: section.key,
      title: section.title,
      type: section.type,
      refreshing: Boolean(section.refreshing),
      scannedAt: section.scannedAt ? new Date(section.scannedAt * 1000).toISOString() : null
    }));
  }

  async search(query: string) {
    const body = await this.request(`/hubs/search?query=${encodeURIComponent(query)}&limit=20`);
    return (body.MediaContainer?.Hub ?? []).flatMap((hub: any) => hub.Metadata ?? []).map(simplifyPlexItem);
  }

  async continueWatching(limit = 12) {
    const body = await this.request(`/library/onDeck?X-Plex-Container-Start=0&X-Plex-Container-Size=${limit}`);
    return (body.MediaContainer?.Metadata ?? []).map(simplifyPlexItem);
  }

  async recentlyAdded(limit = 16) {
    const body = await this.request(`/library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=${limit}`);
    return (body.MediaContainer?.Metadata ?? []).map(simplifyPlexItem);
  }

  sessions() {
    return this.request("/status/sessions");
  }

  /** Players: apps that advertise themselves to the server, and apps playing something now. */
  async players(): Promise<PlexPlayer[]> {
    const [clients, sessions] = await Promise.all([this.request("/clients"), this.sessions()]);
    const players = new Map<string, PlexPlayer>();
    for (const client of clients.MediaContainer?.Server ?? []) {
      players.set(client.machineIdentifier, { id: client.machineIdentifier, name: client.name, product: client.product ?? "" });
    }
    for (const session of sessions.MediaContainer?.Metadata ?? []) {
      const player = session.Player ?? {};
      if (!player.machineIdentifier) continue;
      players.set(player.machineIdentifier, {
        id: player.machineIdentifier,
        name: player.title ?? player.device ?? "Player",
        product: player.product ?? "",
        state: player.state,
        nowPlaying: simplifyPlexItem(session)
      });
    }
    return [...players.values()];
  }

  async player(name?: string): Promise<PlexPlayer> {
    const players = await this.players();
    if (!players.length) throw new Error("No Plex player found. Open Plex on the TV, and turn on 'Advertise as player' if it is not playing.");
    if (name) {
      const wanted = name.toLowerCase();
      const match = players.find((player) => player.id === name) ?? players.find((player) => player.name.toLowerCase().includes(wanted));
      if (!match) throw new Error(`No Plex player matches "${name}". Players: ${players.map((player) => player.name).join(", ")}`);
      return match;
    }
    const playing = players.filter((player) => player.nowPlaying);
    if (playing.length === 1) return playing[0];
    if (players.length === 1) return players[0];
    throw new Error(`Say which player: ${players.map((player) => player.name).join(", ")}`);
  }

  /** Sends a remote-control command to a player through the server. */
  private async control(player: PlexPlayer, path: string, params: Record<string, string> = {}) {
    const query = new URLSearchParams({ ...params, commandID: String(this.commandId++) });
    await this.request(`/player/${path}?${query}`, { "X-Plex-Target-Client-Identifier": player.id });
    return { ok: true, player: player.name };
  }

  async playback(command: "pause" | "play" | "stop" | "skipNext" | "skipPrevious", name?: string) {
    const player = await this.player(name);
    const type = player.nowPlaying?.type === "track" ? "music" : "video";
    return this.control(player, `playback/${command}`, { type });
  }

  async playMedia(key: string, name?: string, offsetMinutes = 0) {
    const player = await this.player(name);
    this.identityCache ??= (await this.identity()).MediaContainer?.machineIdentifier ?? "";
    const server = new URL(this.baseUrl);
    return this.control(player, "playback/playMedia", {
      key: `/library/metadata/${key}`,
      offset: String(Math.round(offsetMinutes * 60_000)),
      machineIdentifier: this.identityCache!,
      address: server.hostname,
      port: server.port || (server.protocol === "https:" ? "443" : "32400"),
      protocol: server.protocol.replace(":", ""),
      token: this.token()
    });
  }
}
