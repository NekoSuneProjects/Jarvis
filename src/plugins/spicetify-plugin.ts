import { z } from "zod";
import type { SpicetifyBridge } from "../integrations/spicetify.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const KINDS = ["track", "album", "artist", "playlist", "my-playlist"] as const;

const said = (item: any) => (item ? `${item.name}${item.artists?.length ? ` by ${item.artists.join(", ")}` : ""}` : "");

/** Spotify requests and controls, through the Jarvis extension inside the Spotify app (Spicetify). */
export function createSpicetifyPlugin(bridge: SpicetifyBridge): JarvisPlugin {
  return {
    id: "spicetify",
    name: "Spicetify integration (unofficial, use at your own risk)",
    version: "0.1.0",
    description: "Play songs, albums, artists and playlists on Spotify on request, queue songs and control playback, through the Jarvis extension for Spotify (Spicetify). Uses Spotify's own sign-in: no Spotify developer app needed.",
    // Offered to the AI only while Spotify is open with the extension connected.
    configured: () => bridge.connected,
    tools: [
      defineTool({
        name: "spotify.request",
        description: "Play what the user asks for on Spotify, by name (the Spotify app on this PC): a song (\"Livin' on a Prayer Bon Jovi\"), album, artist, a public playlist, or one of the user's own playlists (kind my-playlist, e.g. \"workout\"). queue: true adds a song to the queue instead of playing it now.",
        capability: "media.control",
        input: z.object({ query: z.string().min(1).max(200), kind: z.enum(KINDS).default("track"), queue: z.boolean().default(false) }),
        async execute({ query, kind, queue }) {
          const result = await bridge.call("play", { query, kind, queue });
          return { ok: true, [queue ? "queued" : "playing"]: said(result.played), uri: result.played?.uri, kind: result.played?.kind };
        }
      }),
      defineTool({
        name: "spotify.find",
        description: "Search Spotify without playing: songs, albums, artists or playlists, or the user's own playlists (my-playlist).",
        capability: "media.read",
        input: z.object({ query: z.string().min(1).max(200), kind: z.enum(KINDS).default("track"), limit: z.number().int().min(1).max(20).default(5) }),
        async execute({ query, kind, limit }) {
          const result = await bridge.call("search", { query, kind, limit });
          return { results: (result.results ?? []).map((r: any) => ({ ...r, said: said(r) })) };
        }
      }),
      defineTool({
        name: "spotify.app.control",
        description: "Control Spotify: play, pause, toggle, next, previous, shuffle (value true/false), repeat (0 off, 1 all, 2 one), volume (value 0-1), like (save the current song), seek (value 0-1 of the song).",
        capability: "media.control",
        input: z.object({ action: z.enum(["play", "pause", "toggle", "next", "previous", "shuffle", "repeat", "volume", "like", "seek"]), value: z.union([z.number(), z.boolean()]).optional() }),
        async execute({ action, value }) {
          const result = await bridge.call("control", { control: action, value });
          return { ok: true, now: result.state ? said({ name: result.state.track, artists: result.state.artists }) : null, state: result.state };
        }
      }),
      defineTool({
        name: "spotify.app.now",
        description: "What Spotify is playing now: song, artists, album, whether it is playing, volume, shuffle and repeat.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          const result = await bridge.call("state");
          return { ...result.state, said: result.state?.track ? said({ name: result.state.track, artists: result.state.artists }) : "Nothing is playing" };
        }
      })
    ]
  };
}
