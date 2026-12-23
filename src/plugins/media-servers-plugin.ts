import { z } from "zod";
import { config } from "../config.js";
import type { Credentials } from "../security/credentials.js";
import { JellyfinIntegration } from "../integrations/jellyfin.js";
import { PlexIntegration, discoverPlexServers } from "../integrations/plex.js";
import { KODI_BUTTONS, KodiIntegration } from "../integrations/kodi.js";
import type { UpnpClient } from "../integrations/upnp.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface MediaServers {
  jellyfin: JellyfinIntegration;
  plex: PlexIntegration;
  kodi: KodiIntegration;
}

export function createMediaServers(credentials: Credentials): MediaServers {
  return {
    jellyfin: new JellyfinIntegration(
      config.jellyfin.url,
      credentials.source("JELLYFIN_API_KEY"),
      () => credentials.named("JELLYFIN_USER", config.jellyfin.user)
    ),
    plex: new PlexIntegration(config.plex.url, credentials.source("PLEX_TOKEN")),
    kodi: new KodiIntegration(config.kodi.url, config.kodi.username, credentials.source("KODI_PASSWORD"))
  };
}

const limit = (fallback: number) => z.number().int().min(1).max(100).default(fallback);
const player = z.string().optional().describe("Which TV or app, by name; leave out if only one is playing");

export function createMediaServersPlugin(servers: MediaServers, upnp: UpnpClient, setSecret?: (name: string, value: string) => void): JarvisPlugin {
  const { jellyfin, plex, kodi } = servers;
  return {
    id: "media-servers",
    name: "Media Servers",
    version: "0.2.0",
    description: "Jellyfin, Plex, Kodi and DLNA/UPnP: browse, play and control media on TVs and speakers.",
    configured: (tool) => {
      if (tool.name.startsWith("jellyfin.")) return jellyfin.configured;
      if (tool.name === "plex.discover") return true;
      if (tool.name.startsWith("plex.")) return plex.configured;
      if (tool.name.startsWith("kodi.")) return kodi.configured;
      return true;
    },
    tools: [
      // ---------------------------------------------------------------- Jellyfin
      defineTool({
        name: "jellyfin.search",
        description: "Search Jellyfin for films, shows, episodes and music.",
        capability: "media.read",
        input: z.object({ query: z.string().min(1), limit: limit(20) }),
        async execute(value) {
          return jellyfin.search(value.query, value.limit);
        }
      }),
      defineTool({
        name: "jellyfin.browse",
        description: "List the Jellyfin libraries, or what is inside one library, folder, show or season.",
        capability: "media.read",
        input: z.object({ parentId: z.string().optional().describe("An id from an earlier result; leave out for the libraries"), limit: limit(50), start: z.number().int().min(0).default(0) }),
        async execute(value) {
          return jellyfin.browse(value.parentId, value.limit, value.start);
        }
      }),
      defineTool({
        name: "jellyfin.continue_watching",
        description: "What the user was part-way through on Jellyfin.",
        capability: "media.read",
        input: z.object({ limit: limit(12) }),
        async execute(value) {
          return jellyfin.continueWatching(value.limit);
        }
      }),
      defineTool({
        name: "jellyfin.recently_added",
        description: "The newest films, episodes and music on Jellyfin.",
        capability: "media.read",
        input: z.object({ limit: limit(16) }),
        async execute(value) {
          return jellyfin.recentlyAdded(value.limit);
        }
      }),
      defineTool({
        name: "jellyfin.users",
        description: "List Jellyfin user profiles, and which one Jarvis uses.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          const users = await jellyfin.users();
          const active = await jellyfin.userId().catch(() => "");
          return users.map((user) => ({ ...user, active: user.id === active }));
        }
      }),
      defineTool({
        name: "jellyfin.user.use",
        description: "Switch which Jellyfin user profile Jarvis uses for continue watching, recently added and searches.",
        capability: "media.control",
        input: z.object({ user: z.string().min(1).describe("A profile name from jellyfin.users") }),
        async execute(value) {
          const match = (await jellyfin.users()).find((user) => user.name.toLowerCase() === value.user.toLowerCase() || user.id === value.user);
          if (!match) throw new Error(`No Jellyfin user called ${value.user}`);
          if (!setSecret) throw new Error("Set JELLYFIN_USER instead");
          setSecret("JELLYFIN_USER", match.id);
          return { ok: true, user: match.name };
        }
      }),
      defineTool({
        name: "jellyfin.library.status",
        description: "Jellyfin server version, libraries, item counts and whether a library scan is running.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return jellyfin.libraryStatus();
        }
      }),
      defineTool({
        name: "jellyfin.library.scan",
        description: "Start a Jellyfin library scan to pick up new files.",
        capability: "media.control",
        input: z.object({}),
        async execute() {
          return jellyfin.scanLibrary();
        }
      }),
      defineTool({
        name: "jellyfin.players",
        description: "Jellyfin apps that can be controlled (TVs, phones, browsers) and what each is playing.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return jellyfin.players();
        }
      }),
      {
        name: "jellyfin.sessions",
        description: "Raw active Jellyfin sessions.",
        capability: "media.read",
        async execute() {
          return jellyfin.sessionsRaw();
        }
      },
      defineTool({
        name: "jellyfin.play",
        description: "Play Jellyfin items (ids from search, browse or continue watching) on a player.",
        capability: "media.control",
        input: z.object({
          itemIds: z.array(z.string()).min(1),
          player,
          startMinutes: z.number().min(0).optional().describe("Leave out to resume where it was left")
        }),
        async execute(value) {
          return jellyfin.play(value.itemIds, value.player, value.startMinutes);
        }
      }),
      defineTool({
        name: "jellyfin.control",
        description: "Pause, resume, stop or skip on a Jellyfin player.",
        capability: "media.control",
        input: z.object({ action: z.enum(["pause", "resume", "toggle", "stop", "next", "previous"]), player }),
        async execute(value) {
          const commands = { pause: "Pause", resume: "Unpause", toggle: "PlayPause", stop: "Stop", next: "NextTrack", previous: "PreviousTrack" } as const;
          return jellyfin.command(commands[value.action], value.player);
        }
      }),

      // ---------------------------------------------------------------- Plex
      defineTool({
        name: "plex.discover",
        description: "Find Plex servers on the local network.",
        capability: "devices.read",
        input: z.object({ durationMs: z.number().int().min(500).max(10000).default(2500) }),
        async execute(value) {
          return discoverPlexServers(value.durationMs);
        }
      }),
      defineTool({
        name: "plex.search",
        description: "Search Plex media.",
        capability: "media.read",
        input: z.object({ query: z.string().min(1) }),
        async execute(value) {
          return plex.search(value.query);
        }
      }),
      {
        name: "plex.libraries",
        description: "List Plex libraries and when each was last scanned.",
        capability: "media.read",
        async execute() {
          return plex.libraries();
        }
      },
      defineTool({
        name: "plex.continue_watching",
        description: "Plex's On Deck: what to carry on watching.",
        capability: "media.read",
        input: z.object({ limit: limit(12) }),
        async execute(value) {
          return plex.continueWatching(value.limit);
        }
      }),
      defineTool({
        name: "plex.recently_added",
        description: "The newest additions to Plex.",
        capability: "media.read",
        input: z.object({ limit: limit(16) }),
        async execute(value) {
          return plex.recentlyAdded(value.limit);
        }
      }),
      defineTool({
        name: "plex.players",
        description: "Plex players that can be controlled, and what each is playing.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return plex.players();
        }
      }),
      {
        name: "plex.sessions",
        description: "Raw active Plex sessions.",
        capability: "media.read",
        async execute() {
          return plex.sessions();
        }
      },
      defineTool({
        name: "plex.play",
        description: "Play a Plex item (its key from search, continue watching or recently added) on a player.",
        capability: "media.control",
        input: z.object({ key: z.string().min(1), player, offsetMinutes: z.number().min(0).default(0) }),
        async execute(value) {
          return plex.playMedia(value.key, value.player, value.offsetMinutes);
        }
      }),
      defineTool({
        name: "plex.control",
        description: "Pause, resume, stop or skip on a Plex player.",
        capability: "media.control",
        input: z.object({ action: z.enum(["pause", "resume", "stop", "next", "previous"]), player }),
        async execute(value) {
          const commands = { pause: "pause", resume: "play", stop: "stop", next: "skipNext", previous: "skipPrevious" } as const;
          return plex.playback(commands[value.action], value.player);
        }
      }),

      // ---------------------------------------------------------------- Kodi
      {
        name: "kodi.status",
        description: "Read Kodi application and active player status.",
        capability: "media.read",
        async execute() {
          return { application: await kodi.properties(), players: await kodi.players() };
        }
      },
      defineTool({
        name: "kodi.now_playing",
        description: "What Kodi is playing, how far through it is and whether it is paused.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return kodi.nowPlaying();
        }
      }),
      defineTool({
        name: "kodi.control",
        description: "Pause, resume, toggle or stop Kodi playback.",
        capability: "media.control",
        input: z.object({ action: z.enum(["pause", "resume", "toggle", "stop"]), playerId: z.number().int().optional() }),
        async execute(value) {
          if (value.action === "stop") return kodi.stop(value.playerId);
          return kodi.playPause(value.playerId, value.action === "toggle" ? undefined : value.action === "resume");
        }
      }),
      defineTool({
        name: "kodi.play_pause",
        description: "Toggle or set Kodi playback state.",
        capability: "media.control",
        input: z.object({ playerId: z.number().int().optional(), play: z.boolean().optional() }),
        async execute(value) {
          return kodi.playPause(value.playerId, value.play);
        }
      }),
      defineTool({
        name: "kodi.stop",
        description: "Stop Kodi playback.",
        capability: "media.control",
        input: z.object({ playerId: z.number().int().optional() }),
        async execute(value) {
          return kodi.stop(value.playerId);
        }
      }),
      defineTool({
        name: "kodi.navigate",
        description: "Press a Kodi remote button, optionally several times.",
        capability: "media.control",
        input: z.object({
          button: z.enum(Object.keys(KODI_BUTTONS) as [keyof typeof KODI_BUTTONS, ...Array<keyof typeof KODI_BUTTONS>]),
          times: z.number().int().min(1).max(20).default(1)
        }),
        async execute(value) {
          for (let i = 0; i < value.times; i++) await kodi.press(value.button);
          return { ok: true, button: value.button, times: value.times };
        }
      }),
      defineTool({
        name: "kodi.volume",
        description: "Set Kodi volume to a level, step it up or down, or mute.",
        capability: "media.control",
        input: z.object({ volume: z.number().min(0).max(100).optional(), change: z.enum(["up", "down", "mute", "unmute"]).optional() }),
        async execute(value) {
          if (value.volume !== undefined) return { volume: await kodi.volume(value.volume) };
          if (!value.change) throw new Error("Give volume or change");
          return kodi.adjustVolume(value.change);
        }
      }),
      defineTool({
        name: "kodi.search",
        description: "Search the Kodi library for films, shows, episodes, songs, albums or artists.",
        capability: "media.read",
        input: z.object({ query: z.string().min(1), kind: z.enum(["movie", "tvshow", "episode", "song", "album", "artist"]).default("movie"), limit: limit(20) }),
        async execute(value) {
          return kodi.search(value.query, value.kind, value.limit);
        }
      }),
      defineTool({
        name: "kodi.open",
        description: "Play something on Kodi: a library item (kind and id from kodi.search) or a file path or URL.",
        capability: "media.control",
        input: z.object({
          kind: z.enum(["movie", "episode", "song", "album", "artist"]).optional(),
          id: z.number().int().optional(),
          file: z.string().optional(),
          resume: z.boolean().default(true)
        }),
        async execute(value) {
          if (value.file) return kodi.open({ file: value.file }, value.resume);
          if (!value.kind || value.id === undefined) throw new Error("Give kind and id, or file");
          return kodi.open({ kind: value.kind, id: value.id }, value.resume);
        }
      }),

      // ---------------------------------------------------------------- DLNA / UPnP
      defineTool({
        name: "dlna.discover",
        description: "Find DLNA/UPnP TVs and speakers (renderers) and media servers on the network.",
        capability: "devices.read",
        input: z.object({ kind: z.enum(["renderer", "server", "all"]).default("all"), durationMs: z.number().int().min(500).max(15000).default(3000) }),
        async execute(value) {
          return upnp.discover(value.kind, value.durationMs);
        }
      }),
      defineTool({
        name: "dlna.browse",
        description: "Browse a DLNA media server's folders. Start without objectId, then use folder ids.",
        capability: "media.read",
        input: z.object({ server: z.string().min(1), objectId: z.string().default("0"), start: z.number().int().min(0).default(0), count: limit(50) }),
        async execute(value) {
          return upnp.browse(value.server, value.objectId, value.start, value.count);
        }
      }),
      defineTool({
        name: "dlna.play",
        description: "Play a media URL (such as one from dlna.browse) on a DLNA TV or speaker.",
        capability: "media.control",
        input: z.object({ renderer: z.string().min(1), url: z.string().url(), title: z.string().default("Jarvis"), mimeType: z.string().optional() }),
        async execute(value) {
          return upnp.play(value.renderer, value.url, value.title, value.mimeType);
        }
      }),
      defineTool({
        name: "dlna.control",
        description: "Pause, resume, stop or skip on a DLNA TV or speaker.",
        capability: "media.control",
        input: z.object({ renderer: z.string().min(1), action: z.enum(["pause", "resume", "stop", "next", "previous"]) }),
        async execute(value) {
          const commands = { pause: "Pause", resume: "Play", stop: "Stop", next: "Next", previous: "Previous" } as const;
          return upnp.transport(value.renderer, commands[value.action]);
        }
      }),
      defineTool({
        name: "dlna.volume",
        description: "Set the volume of a DLNA TV or speaker, or mute it.",
        capability: "media.control",
        input: z.object({ renderer: z.string().min(1), volume: z.number().min(0).max(100).optional(), mute: z.boolean().optional() }),
        async execute(value) {
          return upnp.volume(value.renderer, value.volume, value.mute);
        }
      }),
      defineTool({
        name: "dlna.state",
        description: "What a DLNA TV or speaker is doing: playing, paused or stopped, the track and the volume.",
        capability: "media.read",
        input: z.object({ renderer: z.string().min(1) }),
        async execute(value) {
          return upnp.state(value.renderer);
        }
      })
    ]
  };
}
