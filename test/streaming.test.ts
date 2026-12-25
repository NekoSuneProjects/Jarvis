import assert from "node:assert/strict";
import test from "node:test";
import { findCategory, type Category, type StreamPlatform } from "../src/integrations/streaming.js";
import { cleanTags, composeTitle, fromRoman, gameNameVariants, matchGame, normalizeGame, splitTitle, toRoman } from "../src/integrations/stream-titles.js";
import { gameTags } from "../src/plugins/streaming-plugin.js";
import { OAuthManager } from "../src/security/oauth.js";

test("titles keep !commands, use | between parts and fit the limit", () => {
  assert.deepEqual(splitTitle("Chill GTA RP | Day 3 !lurk !discord"), { parts: ["Chill GTA RP", "Day 3"], commands: ["!lurk", "!discord"] });
  const t = composeTitle("FIRST LOOK | Grand Theft Auto VI", { current: "Old title | stuff !lurk !discord", limit: 140 });
  assert.equal(t.title, "FIRST LOOK | Grand Theft Auto VI | !lurk !discord");
  assert.equal(t.trimmed, false);
  assert.equal(composeTitle("New !lurk | more", { current: "x !lurk", limit: 140 }).title, "New | more | !lurk");
  assert.equal(composeTitle("New", { current: "x !lurk", limit: 140, keepCommands: false }).title, "New");
  const long = composeTitle("A very long first part that keeps going and going | second part | third", { current: "!lurk", limit: 40 });
  assert.ok(long.title.length <= 40, long.title);
  assert.ok(long.title.endsWith("| !lurk"), long.title);
  assert.equal(long.trimmed, true);
});

test("game names match however they are written", () => {
  assert.equal(toRoman(6), "VI");
  assert.equal(fromRoman("XIV"), 14);
  assert.equal(fromRoman("VIX"), null);
  assert.equal(normalizeGame("GTA 6"), normalizeGame("Grand Theft Auto VI"));
  assert.equal(normalizeGame("Grand Theft Auto: Six?"), "grand theft auto six");
  assert.ok(gameNameVariants("GTA 6").includes("Grand Theft Auto VI"));
  assert.ok(gameNameVariants("Final Fantasy XIV").includes("Final Fantasy 14"));
  const results = [{ name: "Grand Theft Auto V" }, { name: "Grand Theft Auto VI" }, { name: "Grand Theft Auto: San Andreas" }];
  assert.equal(matchGame(results, "gta 6")?.name, "Grand Theft Auto VI");
  assert.equal(matchGame(results, "GTA VII"), null);
  assert.equal(matchGame([{ name: "Star Citizen" }], "star citizen")?.name, "Star Citizen");
});

test("a game the platform does not list falls back to Just Chatting", async () => {
  const catalogue: Category[] = [{ id: "1", name: "Grand Theft Auto V" }, { id: "2", name: "Grand Theft Auto VI" }, { id: "9", name: "Just Chatting" }];
  const fake = { name: "Fake", searchCategories: async (q: string) => catalogue.filter((c) => c.name.toLowerCase().includes(q.toLowerCase().split(" ")[0])) } as unknown as StreamPlatform;
  assert.deepEqual(await findCategory(fake, "GTA 6"), { id: "2", name: "Grand Theft Auto VI", fallback: false });
  assert.deepEqual(await findCategory(fake, "Some Unknown Game"), { id: "9", name: "Just Chatting", fallback: true });
});

test("tags are letters and digits, 25 characters, 10 at most", () => {
  assert.deepEqual(cleanTags(["GTA 6", "gta6", "Role-Play", "x".repeat(30)]), ["GTA6", "RolePlay", "x".repeat(25)]);
  assert.equal(cleanTags(Array.from({ length: 15 }, (_, i) => `t${i}`)).length, 10);
  assert.deepEqual(gameTags("Grand Theft Auto VI"), ["GTA6", "GrandTheftAutoVI"]);
});

test("Twitch and Kick sign in through the relay with the stream scopes", () => {
  const vault = { get: () => undefined, set() {}, delete: () => false } as never;
  const credentials = { get: () => "" } as never;
  const events = { publish() {} } as never;
  const oauth = new OAuthManager(vault, credentials, events, 3000, "https://relay.example");
  const twitch = new URL(oauth.start("twitch"));
  assert.equal(twitch.origin + twitch.pathname, "https://relay.example/oauth/twitch/start");
  assert.equal(twitch.searchParams.get("redirect_uri"), "http://127.0.0.1:3000/oauth/callback/twitch");
  assert.match(twitch.searchParams.get("scope") ?? "", /channel:manage:broadcast/);
  assert.ok(twitch.searchParams.get("state"));
  const kick = new URL(oauth.start("kick"));
  assert.match(kick.searchParams.get("scope") ?? "", /channel:write/);
  const status = oauth.status().find((p) => p.id === "kick");
  assert.equal(status?.ready, true);
  assert.equal(status?.relay, true);
});
