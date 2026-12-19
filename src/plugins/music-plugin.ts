import { z } from "zod";
import {
  RadioFavourites,
  RadioIntegration,
  type RadioStation,
} from "../integrations/radio.js";
import { readStreamInfo } from "../media/icy.js";
import { artUrl, type MusicLibrary, type Track } from "../media/library.js";
import type { MediaItem, MediaPlayer } from "../media/player.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface MusicServices {
  player: MediaPlayer;
  library: MusicLibrary;
  radio: RadioIntegration;
  favourites: RadioFavourites;
}

const zones = z
  .array(z.string().min(1))
  .optional()
  .describe(
    'Speakers to play on: satellite names, "here" for this computer, or "all". Leave out to keep the current ones.',
  );
const limit = (max: number, fallback: number) =>
  z.number().int().min(1).max(max).default(fallback);

export const trackItem = (track: Track): MediaItem => ({
  kind: "track",
  title: track.title,
  artist: track.artist,
  album: track.album,
  source: track.path,
  trackId: track.id,
  artUrl: track.hasArt ? artUrl(track.id) : null,
  duration: track.duration,
});

export const stationItem = (station: RadioStation): MediaItem => ({
  kind: "radio",
  title: station.name,
  source: station.url,
  stationId: station.id,
  artUrl: station.favicon,
});

/** Trimmed track rows: enough for the assistant to pick from, without file paths. */
const trackRow = (track: Track) => ({
  id: track.id,
  title: track.title,
  artist: track.artist,
  album: track.album,
  duration: track.duration ? Math.round(track.duration) : null,
  artUrl: track.hasArt ? artUrl(track.id) : null,
});

function streamUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Stream URL is not valid");
  }
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Stream URL must use http or https");
  return url.toString();
}

export function createMusicPlugin(services: MusicServices): JarvisPlugin {
  const { player, library, radio, favourites } = services;

  async function findStation(value: {
    station?: string;
    stationId?: string;
    url?: string;
    name?: string;
  }) {
    if (value.url) {
      return {
        id: "url",
        name: value.name ?? "Stream",
        url: streamUrl(value.url),
        genres: [],
      } as unknown as RadioStation;
    }
    if (value.stationId) {
      const found =
        favourites.find(value.stationId) ?? (await radio.byId(value.stationId));
      if (!found) throw new Error(`No station with id ${value.stationId}`);
      return found;
    }
    if (value.station) {
      const favourite = favourites.find(value.station);
      if (favourite) return favourite;
      const [best] = await radio.search({ query: value.station, limit: 1 });
      if (!best) throw new Error(`No station found for "${value.station}"`);
      return best;
    }
    throw new Error("Give a station name, a station id or a stream URL");
  }

  async function tracksFor(value: {
    query?: string;
    artist?: string;
    album?: string;
    playlist?: string;
    trackIds?: string[];
  }) {
    if (value.trackIds?.length) {
      return value.trackIds.map((id) => {
        const track = library.track(id);
        if (!track) throw new Error(`Unknown track id ${id}`);
        return track;
      });
    }
    if (value.playlist) return library.playlist(value.playlist).tracks;
    if (!value.query && !value.artist && !value.album)
      throw new Error("Say what to play: a song, artist, album or playlist");
    return library.tracks({
      query: value.query,
      artist: value.artist,
      album: value.album,
      limit: 500,
    });
  }

  const pick = z.object({
    query: z
      .string()
      .optional()
      .describe("Words from a song title, artist or album"),
    artist: z.string().optional(),
    album: z.string().optional(),
    playlist: z.string().optional().describe("A saved playlist name"),
    trackIds: z.array(z.string()).optional(),
  });

  return {
    id: "music",
    name: "Music & Radio",
    version: "0.1.0",
    description:
      "Internet radio, the local music library, playlists and a play queue on this computer or satellites.",
    configured: (tool) =>
      tool.name.startsWith("music.") ? library.configured : true,
    tools: [
      // Internet radio
      defineTool({
        name: "radio.search",
        description:
          "Search internet radio stations by name, country or genre (for example jazz, news, 80s).",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          country: z
            .string()
            .optional()
            .describe("Country name, such as Canada"),
          countryCode: z
            .string()
            .length(2)
            .optional()
            .describe("Two-letter country code, such as CA"),
          genre: z.string().optional(),
          language: z.string().optional(),
          limit: limit(100, 20),
        }),
        async execute(value) {
          return radio.search(value);
        },
      }),
      defineTool({
        name: "radio.top",
        description:
          "List popular internet radio stations, optionally for a country or genre.",
        capability: "media.read",
        input: z.object({
          countryCode: z.string().length(2).optional(),
          genre: z.string().optional(),
          limit: limit(100, 20),
        }),
        async execute(value) {
          return radio.top(value.limit, value);
        },
      }),
      defineTool({
        name: "radio.countries",
        description:
          "List countries that have internet radio stations, with station counts.",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          limit: limit(250, 50),
        }),
        async execute(value) {
          return radio.countries(value.query, value.limit);
        },
      }),
      defineTool({
        name: "radio.genres",
        description: "List internet radio genres, with station counts.",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          limit: limit(250, 50),
        }),
        async execute(value) {
          return radio.genres(value.query, value.limit);
        },
      }),
      defineTool({
        name: "radio.favourites",
        description: "List saved favourite radio stations.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return favourites.list();
        },
      }),
      defineTool({
        name: "radio.favourite.add",
        description:
          "Save a radio station as a favourite, by station id or with a custom stream URL.",
        capability: "media.control",
        input: z.object({
          stationId: z.string().optional(),
          name: z
            .string()
            .optional()
            .describe(
              "Name for a custom stream, or a new name for the station",
            ),
          url: z.string().optional().describe("Custom stream URL"),
          genres: z.array(z.string()).default([]),
        }),
        async execute(value) {
          if (value.url) {
            if (!value.name) throw new Error("A custom stream needs a name");
            return favourites.save({
              name: value.name,
              url: value.url,
              homepage: null,
              favicon: null,
              country: null,
              countryCode: null,
              language: null,
              genres: value.genres,
              codec: null,
              bitrate: null,
              custom: true,
            });
          }
          if (!value.stationId)
            throw new Error(
              "Give a stationId from radio.search, or a custom url",
            );
          const found = await radio.byId(value.stationId);
          if (!found) throw new Error(`No station with id ${value.stationId}`);
          return favourites.save({ ...found, name: value.name ?? found.name });
        },
      }),
      defineTool({
        name: "radio.favourite.remove",
        description: "Remove a favourite radio station.",
        capability: "media.control",
        input: z.object({
          station: z.string().min(1).describe("Favourite name or id"),
        }),
        async execute(value) {
          if (!favourites.remove(value.station))
            throw new Error(`No favourite named "${value.station}"`);
          return { ok: true };
        },
      }),
      defineTool({
        name: "radio.play",
        description:
          "Play an internet radio station: a favourite, a station found by name, or any stream URL.",
        capability: "media.control",
        input: z.object({
          station: z.string().optional().describe("Favourite or station name"),
          stationId: z.string().optional(),
          url: z.string().optional().describe("A stream URL to play directly"),
          name: z.string().optional().describe("Label for a stream URL"),
          zones,
        }),
        async execute(value) {
          const found = await findStation(value);
          await player.play([stationItem(found)], { zones: value.zones });
          if (found.id !== "url" && !found.custom)
            void radio.countClick(found.id);
          return player.status();
        },
      }),
      defineTool({
        name: "radio.now_playing",
        description:
          "Read the song or show currently playing on the radio station.",
        capability: "media.read",
        input: z.object({
          url: z
            .string()
            .optional()
            .describe("Leave out for the station playing now"),
        }),
        async execute(value) {
          const current = player.current();
          const url = value.url
            ? streamUrl(value.url)
            : current?.kind === "radio"
              ? current.source
              : undefined;
          if (!url) throw new Error("No radio station is playing");
          const info = await readStreamInfo(url);
          return {
            station: info.station ?? current?.title ?? null,
            nowPlaying: info.title ?? null,
            genre: info.genre ?? null,
            bitrate: info.bitrate ?? null,
          };
        },
      }),

      // Local music library
      defineTool({
        name: "music.local.scan",
        description:
          "Rescan the local music folder for new, changed and removed files.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return library.scan();
        },
      }),
      defineTool({
        name: "music.local.search",
        description:
          "Search local music tracks by title, artist, album or genre.",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          artist: z.string().optional(),
          album: z.string().optional(),
          genre: z.string().optional(),
          limit: limit(200, 50),
        }),
        async execute(value) {
          return (await library.tracks(value)).map(trackRow);
        },
      }),
      defineTool({
        name: "music.local.artists",
        description: "List or search artists in the local music library.",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          limit: limit(500, 100),
        }),
        async execute(value) {
          return library.artists(value.query, value.limit);
        },
      }),
      defineTool({
        name: "music.local.albums",
        description:
          "List or search albums in the local music library, with album art links.",
        capability: "media.read",
        input: z.object({
          query: z.string().optional(),
          artist: z.string().optional(),
          limit: limit(500, 100),
        }),
        async execute(value) {
          return library.albums(value);
        },
      }),
      defineTool({
        name: "music.play",
        description:
          "Play local music: a song, an artist, an album or a saved playlist, optionally shuffled.",
        capability: "media.control",
        input: pick.extend({ shuffle: z.boolean().optional(), zones }),
        async execute(value) {
          const tracks = await tracksFor(value);
          if (!tracks.length) throw new Error("No matching music found");
          await player.play(tracks.map(trackItem), {
            zones: value.zones,
            shuffle: value.shuffle,
          });
          return player.status();
        },
      }),
      defineTool({
        name: "music.playlists",
        description: "List saved local music playlists.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return library.playlists();
        },
      }),
      defineTool({
        name: "music.playlist.show",
        description: "Show the tracks in a local music playlist.",
        capability: "media.read",
        input: z.object({ playlist: z.string().min(1) }),
        async execute(value) {
          const found = library.playlist(value.playlist);
          return {
            name: found.name,
            tracks: found.tracks.map((track, index) => ({
              position: index + 1,
              ...trackRow(track),
            })),
          };
        },
      }),
      defineTool({
        name: "music.playlist.create",
        description:
          "Create a local music playlist, optionally filled from a search.",
        capability: "media.control",
        input: pick
          .omit({ playlist: true })
          .extend({ name: z.string().min(1) }),
        async execute(value) {
          const tracks =
            value.query || value.artist || value.album || value.trackIds?.length
              ? await tracksFor(value)
              : [];
          const created = library.createPlaylist(
            value.name,
            tracks.map((track) => track.id),
          );
          return { name: created.name, tracks: created.tracks.length };
        },
      }),
      defineTool({
        name: "music.playlist.add",
        description:
          "Add tracks to a local music playlist, by track id or from a search.",
        capability: "media.control",
        input: pick
          .omit({ playlist: true })
          .extend({ playlist: z.string().min(1) }),
        async execute(value) {
          const tracks = await tracksFor({ ...value, playlist: undefined });
          if (!tracks.length) throw new Error("No matching music found");
          const updated = library.addToPlaylist(
            value.playlist,
            tracks.map((track) => track.id),
          );
          return {
            name: updated.name,
            added: tracks.length,
            tracks: updated.tracks.length,
          };
        },
      }),
      defineTool({
        name: "music.playlist.remove",
        description:
          "Remove the track at a position (starting at 1) from a local music playlist.",
        capability: "media.control",
        input: z.object({
          playlist: z.string().min(1),
          position: z.number().int().min(1),
        }),
        async execute(value) {
          const updated = library.removeFromPlaylist(
            value.playlist,
            value.position,
          );
          return { name: updated.name, tracks: updated.tracks.length };
        },
      }),
      defineTool({
        name: "music.playlist.delete",
        description: "Delete a local music playlist.",
        capability: "media.control",
        input: z.object({ playlist: z.string().min(1) }),
        async execute(value) {
          return { ok: library.deletePlaylist(value.playlist) };
        },
      }),

      // Player
      defineTool({
        name: "media.status",
        description:
          "What is playing now, the queue, volume, shuffle, repeat and which speakers are in use.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return { ...player.status(), speakers: player.listOutputs() };
        },
      }),
      defineTool({
        name: "media.queue",
        description: "List the play queue.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          return player.queueItems();
        },
      }),
      defineTool({
        name: "media.queue.add",
        description:
          "Add local music or a radio stream to the play queue, at the end or to play next.",
        capability: "media.control",
        input: pick.extend({
          url: z.string().optional().describe("A stream URL"),
          next: z.boolean().default(false),
        }),
        async execute(value) {
          const items = value.url
            ? [
                {
                  kind: "url" as const,
                  title: "Stream",
                  source: streamUrl(value.url),
                },
              ]
            : (await tracksFor(value)).map(trackItem);
          if (!items.length) throw new Error("No matching music found");
          await player.enqueue(items, { next: value.next });
          return { added: items.length, ...player.status() };
        },
      }),
      defineTool({
        name: "media.queue.clear",
        description: "Clear everything queued after the current item.",
        capability: "media.control",
        input: z.object({}),
        async execute() {
          player.clearUpcoming();
          return player.status();
        },
      }),
      defineTool({
        name: "media.control",
        description:
          "Pause, resume, stop, skip to the next item, go back, or jump to a queue position.",
        capability: "media.control",
        input: z.object({
          action: z.enum([
            "pause",
            "resume",
            "stop",
            "next",
            "previous",
            "jump",
          ]),
          position: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe("Queue position for jump"),
        }),
        async execute(value) {
          if (value.action === "jump") {
            if (!value.position) throw new Error("jump needs a position");
            await player.jump(value.position - 1);
          } else {
            await player[value.action]();
          }
          return player.status();
        },
      }),
      defineTool({
        name: "media.settings",
        description:
          "Set playback volume (0-100), shuffle, or repeat (off, one, all).",
        capability: "media.control",
        input: z.object({
          volume: z.number().min(0).max(100).optional(),
          shuffle: z.boolean().optional(),
          repeat: z.enum(["off", "one", "all"]).optional(),
        }),
        async execute(value) {
          if (value.shuffle !== undefined) player.setShuffle(value.shuffle);
          if (value.repeat) player.setRepeat(value.repeat);
          if (value.volume !== undefined) await player.setVolume(value.volume);
          return player.status();
        },
      }),
      defineTool({
        name: "media.speakers",
        description:
          'List speakers, or choose which rooms play (multi-room): satellite names, "here", or "all".',
        capability: "media.control",
        input: z.object({ zones }),
        async execute(value) {
          if (value.zones?.length) await player.setZones(value.zones);
          return player.listOutputs();
        },
      }),
    ],
  };
}
