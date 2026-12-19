import { z } from "zod";
import { SpotifyIntegration } from "../integrations/spotify.js";
import type { TokenSource } from "../security/oauth.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createSpotifyPlugin(auth: TokenSource): JarvisPlugin {
  const spotify = new SpotifyIntegration(auth);
  return {
    id: "spotify",
    name: "Spotify",
    version: "0.2.0",
    description:
      "Spotify search, playback, queue, library and playlist controls using OAuth.",
    configured: () => spotify.configured,
    tools: [
      {
        name: "spotify.current",
        description: "Read current Spotify playback.",
        capability: "media.read",
        async execute() {
          return spotify.currentPlayback();
        },
      },
      defineTool({
        name: "spotify.search",
        description: "Search Spotify.",
        capability: "media.read",
        input: z.object({
          query: z.string().min(1),
          type: z.string().default("track,artist,album,playlist"),
          limit: z.number().int().min(1).max(50).default(10),
        }),
        async execute(v) {
          return spotify.search(v.query, v.type, v.limit);
        },
      }),
      defineTool({
        name: "spotify.play",
        description: "Start/resume Spotify playback.",
        capability: "media.control",
        input: z.object({
          contextUri: z.string().optional(),
          uris: z.array(z.string()).optional(),
        }),
        async execute(v) {
          return spotify.play(v.contextUri, v.uris);
        },
      }),
      {
        name: "spotify.pause",
        description: "Pause Spotify playback.",
        capability: "media.control",
        async execute() {
          return spotify.pause();
        },
      },
      {
        name: "spotify.next",
        description: "Skip to the next track.",
        capability: "media.control",
        async execute() {
          return spotify.next();
        },
      },
      {
        name: "spotify.previous",
        description: "Go to the previous track.",
        capability: "media.control",
        async execute() {
          return spotify.previous();
        },
      },
      defineTool({
        name: "spotify.volume",
        description: "Set Spotify volume 0-100.",
        capability: "media.control",
        input: z.object({ percent: z.number().min(0).max(100) }),
        async execute(v) {
          return spotify.volume(v.percent);
        },
      }),
      defineTool({
        name: "spotify.seek",
        description: "Seek current Spotify playback.",
        capability: "media.control",
        input: z.object({ positionMs: z.number().min(0) }),
        async execute(v) {
          return spotify.seek(v.positionMs);
        },
      }),
      defineTool({
        name: "spotify.queue.add",
        description: "Add a track URI to the Spotify queue.",
        capability: "media.control",
        input: z.object({ uri: z.string().min(1) }),
        async execute(v) {
          return spotify.queue(v.uri);
        },
      }),
      {
        name: "spotify.queue.read",
        description: "Read the current Spotify queue.",
        capability: "media.read",
        async execute() {
          return spotify.queueState();
        },
      },
      {
        name: "spotify.devices",
        description: "List Spotify Connect playback devices.",
        capability: "media.read",
        async execute() {
          return spotify.devices();
        },
      },
      defineTool({
        name: "spotify.transfer",
        description: "Transfer playback to a Spotify Connect device.",
        capability: "media.control",
        input: z.object({
          deviceId: z.string().min(1),
          play: z.boolean().default(false),
        }),
        async execute(v) {
          return spotify.transfer(v.deviceId, v.play);
        },
      }),
      defineTool({
        name: "spotify.recent",
        description: "Read recently played Spotify tracks.",
        capability: "media.read",
        input: z.object({ limit: z.number().int().min(1).max(50).default(20) }),
        async execute(v) {
          return spotify.recent(v.limit);
        },
      }),
      defineTool({
        name: "spotify.liked",
        description: "Read liked/saved Spotify tracks.",
        capability: "media.read",
        input: z.object({
          limit: z.number().int().min(1).max(50).default(20),
          offset: z.number().int().min(0).default(0),
        }),
        async execute(v) {
          return spotify.liked(v.limit, v.offset);
        },
      }),
      defineTool({
        name: "spotify.like",
        description: "Save Spotify track IDs to the user's library.",
        capability: "media.control",
        input: z.object({ ids: z.array(z.string()).min(1).max(50) }),
        async execute(v) {
          return spotify.like(v.ids);
        },
      }),
      defineTool({
        name: "spotify.unlike",
        description: "Remove Spotify track IDs from the user's library.",
        capability: "media.control",
        input: z.object({ ids: z.array(z.string()).min(1).max(50) }),
        async execute(v) {
          return spotify.unlike(v.ids);
        },
      }),
      defineTool({
        name: "spotify.playlist.create",
        description: "Create a Spotify playlist.",
        capability: "media.control",
        input: z.object({
          name: z.string().min(1),
          description: z.string().default(""),
          public: z.boolean().default(false),
        }),
        async execute(v) {
          const me = (await spotify.me()) as any;
          return spotify.createPlaylist(me.id, v.name, v.description, v.public);
        },
      }),
      defineTool({
        name: "spotify.playlist.add",
        description: "Add track URIs to a Spotify playlist.",
        capability: "media.control",
        input: z.object({
          playlistId: z.string().min(1),
          uris: z.array(z.string()).min(1).max(100),
        }),
        async execute(v) {
          return spotify.addPlaylistItems(v.playlistId, v.uris);
        },
      }),
      defineTool({
        name: "spotify.playlist.remove",
        description: "Remove track URIs from a Spotify playlist.",
        capability: "media.control",
        input: z.object({
          playlistId: z.string().min(1),
          uris: z.array(z.string()).min(1).max(100),
        }),
        async execute(v) {
          return spotify.removePlaylistItems(v.playlistId, v.uris);
        },
      }),
    ],
  };
}
