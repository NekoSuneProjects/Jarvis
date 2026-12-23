import { z } from "zod";
import type { NowPlayingDetector } from "../media/now-playing.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

/** Music playing in any app on this computer (Spotify, browsers, VLC...), and its controls. */
export function createNowPlayingPlugin(detector: NowPlayingDetector): JarvisPlugin {
  return {
    id: "now-playing",
    name: "Now Playing",
    version: "0.1.0",
    description: "What any music or video player on this computer is playing, with play, pause and skip.",
    tools: [
      defineTool({
        name: "media.now_playing",
        description: "What is playing on this computer in any app (Spotify, a browser, VLC, Apple Music...): title, artist, app and progress.",
        capability: "media.read",
        input: z.object({}),
        async execute() {
          const now = await detector.get();
          if (!now.found) return { playing: false, sources: now.sessions, error: now.error };
          return {
            playing: now.status === "Playing",
            status: now.status,
            app: now.source,
            title: now.title,
            artist: now.artist,
            album: now.album || undefined,
            position: now.durationMs ? `${clock(now.progressMs)} / ${clock(now.durationMs)}` : undefined,
            sources: now.sessions
          };
        }
      }),
      defineTool({
        name: "media.system.control",
        description: "Play, pause, skip or go back in whatever app is playing on this computer, such as Spotify. Use this for music Jarvis did not start itself.",
        capability: "media.control",
        input: z.object({ action: z.enum(["play", "pause", "toggle", "next", "previous", "stop"]) }),
        async execute({ action }) {
          return detector.control(action);
        }
      }),
      defineTool({
        name: "media.system.source",
        description: 'Which app to follow for now playing: "auto", or part of an app name such as "spotify" or "chrome".',
        capability: "media.control",
        input: z.object({ source: z.string().max(60) }),
        async execute({ source }) {
          detector.setPreferredSource(source);
          return { ok: true, source: detector.preferredSource || "auto" };
        }
      })
    ]
  };
}
