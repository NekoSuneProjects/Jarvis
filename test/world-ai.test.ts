import assert from "node:assert/strict";
import { test } from "node:test";
import { AiProfiles, AiSwitch } from "../src/ai/profiles.js";
import { resolveAiSettings } from "../src/ai/settings.js";
import type { AiProvider } from "../src/ai/types.js";
import { normaliseAtcFrequency, parseCsvLine, parseSpcReports, distanceKm, pirepTime } from "../src/integrations/world-intel.js";
import { splitArgs } from "../src/voice/local-satellite.js";

function fake(id: string, extra: Partial<AiProvider> = {}): AiProvider {
  return {
    id,
    info: { label: id, model: `${id}-model` },
    health: async () => ({ ok: true }),
    chat: async () => ({ content: `hi from ${id}`, model: `${id}-model` }),
    ...extra
  } as unknown as AiProvider;
}

test("AiSwitch passes calls to the current provider and exposes only its optional methods", async () => {
  const a = fake("a");
  const b = fake("b", { models: async () => [{ id: "m" }] } as Partial<AiProvider>);
  const sw = new AiSwitch(a);
  const ai = sw.provider;
  assert.equal((await ai.chat({ messages: [] } as any)).content, "hi from a");
  assert.equal(ai.models, undefined);
  assert.equal("models" in ai, false);
  sw.set(b);
  assert.equal((await ai.chat({ messages: [] } as any)).content, "hi from b");
  assert.equal("models" in ai, true);
  assert.equal(ai.info?.model, "b-model");
  assert.equal(sw.active, b);
});

test("AiProfiles saves keys in the vault, switches, survives a restart and falls back on removal", () => {
  const values = new Map<string, unknown>();
  const settings = { get: <T>(k: string, d: T) => (values.has(k) ? (values.get(k) as T) : d), set: (k: string, v: unknown) => void values.set(k, v) };
  const vault = new Map<string, string>();
  const keys = { get: (n: string) => vault.get(n), set: (n: string, v: string) => void vault.set(n, v), delete: (n: string) => void vault.delete(n), has: (n: string) => vault.has(n) };
  const env = { ...resolveAiSettings({ provider: "ollama" }), fallbacks: [] };
  const sw = new AiSwitch(fake("env"));
  const switched: string[] = [];
  const profiles = new AiProfiles(settings as any, keys as any, env, sw, (p) => switched.push(p.id));

  const saved = profiles.save({ label: "My API", provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "gpt-x", apiKey: "sk-secret" });
  assert.equal(saved.id, "my-api");
  assert.equal(saved.hasKey, true);
  assert.ok(!JSON.stringify(values.get("ai.profiles")).includes("sk-secret"), "key is not in settings");
  assert.equal(vault.get("ai.key.my-api"), "sk-secret");

  profiles.activate("my-api");
  assert.equal(profiles.activeId(), "my-api");
  assert.equal(sw.provider.info?.model, "gpt-x");
  assert.deepEqual(switched, ["my-api"]);

  // A new instance (a restart) restores the choice.
  const sw2 = new AiSwitch(fake("env"));
  new AiProfiles(settings as any, keys as any, env, sw2).restore();
  assert.equal(sw2.provider.info?.model, "gpt-x");

  // A blank key keeps the saved one.
  profiles.save({ id: "my-api", label: "My API", provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "gpt-y" });
  assert.equal(vault.get("ai.key.my-api"), "sk-secret");
  assert.equal(sw.provider.info?.model, "gpt-y", "editing the active profile applies it");

  assert.throws(() => profiles.remove("env"));
  assert.equal(profiles.remove("my-api"), true);
  assert.equal(profiles.activeId(), "env");
  assert.equal(vault.has("ai.key.my-api"), false);
  assert.ok(AiProfiles.presets().some((p) => p.id === "openai-compatible"));
});

test("satellite arguments split with quotes", () => {
  assert.deepEqual(splitArgs(`--device 2 --wake-word "hey jarvis" --name 'living room'`), ["--device", "2", "--wake-word", "hey jarvis", "--name", "living room"]);
  assert.deepEqual(splitArgs(""), []);
});

test("world parsers: ATC channel spacing, CSV quoting, SPC reports, PIREP time, distance", () => {
  assert.equal(normaliseAtcFrequency(118.72), 118.725);
  assert.equal(normaliseAtcFrequency("121.5"), 121.5);
  assert.deepEqual(parseCsvLine(`a,"b, c",,"d ""e"""`), ["a", "b, c", "", `d "e"`]);
  const spc = [
    "Time,F_Scale,Location,County,State,Lat,Lon,Comments",
    "2010,EF4,3 N Tuscaloosa,Tuscaloosa,AL,33.25,-87.55,Big one",
    "Time,Speed,Location,County,State,Lat,Lon,Comments",
    "2100,65,Somewhere,County,MS,32.1,-89.1,Winds"
  ].join("\n");
  const reports = parseSpcReports(spc, "2011-04-27");
  assert.equal(reports.length, 2);
  assert.equal(reports[0].kind, "tornado");
  assert.equal(reports[1].magnitude, "65 kt");
  assert.equal(pirepTime("2026-12-23T10:00:00Z"), "2026-12-23T10:00:00.000Z");
  assert.ok(Math.abs(distanceKm({ lat: 51.47, lon: -0.45 }, { lat: 40.64, lon: -73.78 }) - 5540) < 30);
});

test("now playing: Spotify window parsing, fallback rules, artwork URLs and source names", async () => {
  const { parseSpotifyWindowTitle, parseSpotifyWindowResult, shouldTrySpotifyFallback, safeArtworkUrl, normaliseSourceName, NowPlayingDetector } = await import("../src/media/now-playing.js");
  assert.deepEqual(parseSpotifyWindowTitle("Daft Punk - One More Time"), { artist: "Daft Punk", title: "One More Time" });
  assert.equal(parseSpotifyWindowTitle("Spotify Premium"), null);
  assert.equal(parseSpotifyWindowTitle("Spotify Free - x"), null);

  // The accessibility tree still on the old song: the window title wins and the old slider is dropped.
  const stale = parseSpotifyWindowResult(JSON.stringify({ windowTitle: "Artist B - New Song", title: "Old Song", artist: "Artist A", durationMs: 200000, progressMs: 5000, status: "Playing" }));
  assert.equal(stale?.title, "New Song");
  assert.equal(stale?.durationMs, 0);
  assert.equal(stale?.detectionMethod, "spotify-window-title");
  const live = parseSpotifyWindowResult(JSON.stringify({ windowTitle: "Artist - Song", title: "Song", artist: "Artist", trackLabel: "Now playing: Song by Artist", durationMs: 180000, progressMs: 60000, status: "Paused", sampledAt: 5 }));
  assert.equal(live?.detectionMethod, "spotify-accessibility");
  assert.equal(live?.progressMs, 60000);
  assert.equal(live?.status, "Paused");

  assert.equal(shouldTrySpotifyFallback({ found: false, sessions: [] }, ""), true);
  assert.equal(shouldTrySpotifyFallback({ found: true, title: "x", status: "Playing", sourceAppId: "chrome.exe" }, ""), false);
  assert.equal(shouldTrySpotifyFallback({ found: true, sourceAppId: "Spotify.exe", title: "Song", status: "Paused" }, "spotify"), false);
  assert.equal(shouldTrySpotifyFallback({ found: false, sessions: [{ appId: "Spotify.exe", status: "Paused" }] }, ""), false);
  assert.equal(shouldTrySpotifyFallback({ found: false }, "chrome"), false);

  assert.equal(safeArtworkUrl("https://e-cdns-images.dzcdn.net/a.jpg", "dzcdn.net"), "https://e-cdns-images.dzcdn.net/a.jpg");
  assert.equal(safeArtworkUrl("http://e-cdns-images.dzcdn.net/a.jpg", "dzcdn.net"), "");
  assert.equal(safeArtworkUrl("https://dzcdn.net.evil.com/a.jpg", "dzcdn.net"), "");
  assert.equal(safeArtworkUrl("https://127.0.0.1/a.jpg", "dzcdn.net"), "");

  assert.equal(normaliseSourceName("Spotify.exe"), "Spotify");
  assert.equal(normaliseSourceName("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"), "Media Player");
  assert.equal(normaliseSourceName("vlc.exe"), "VLC");

  const mac = await new NowPlayingDetector({ platform: "darwin" }).get();
  assert.equal(mac.found, false);
  assert.equal(mac.unavailable, true);
});

test("app browser address must be local, and search pages are built from the template", async () => {
  const { appCdpUrl } = await import("../src/browser/automation.js");
  const { searchPageUrl } = await import("../src/plugins/browser-plugin.js");
  assert.equal(appCdpUrl("http://127.0.0.1:53131"), "http://127.0.0.1:53131");
  assert.equal(appCdpUrl("http://localhost:9222/json"), "http://127.0.0.1:9222");
  assert.throws(() => appCdpUrl("http://192.168.1.5:9222"));
  assert.throws(() => appCdpUrl("http://evil.com:9222"));
  assert.throws(() => appCdpUrl("http://127.0.0.1"));
  assert.throws(() => appCdpUrl("file:///etc/passwd"));
  assert.equal(searchPageUrl("iron man & jarvis", "https://www.google.com/search?q=%s"), "https://www.google.com/search?q=iron%20man%20%26%20jarvis");
  assert.equal(searchPageUrl("x", "https://duckduckgo.com/?q="), "https://duckduckgo.com/?q=x");
});
