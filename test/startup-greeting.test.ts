import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { legacyConfig } from "../src/voice/piper.js";
import { audioExtension, directDownloadUrl, installBundledIntro, isLink } from "../src/assistant/startup-music.js";
import { DEFAULT_AFTERNOON, DEFAULT_NIGHT, DEFAULT_WELCOME, greetingKind, isMorning, morningText, spokenTime, updateLine, withAddress } from "../src/assistant/startup-greeting.js";

test("welcome line uses the owner's name, or drops it cleanly", () => {
  assert.match(withAddress(DEFAULT_WELCOME, "sir"), /^Welcome home, sir\. Our services/);
  assert.match(withAddress(DEFAULT_WELCOME, ""), /^Welcome home\. Our services/);
});

test("times are spoken in words", () => {
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 0)), "seven o'clock in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 5)), "seven oh five in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 7, 25)), "seven twenty-five in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 0, 40)), "twelve forty in the morning");
  assert.equal(spokenTime(new Date(2026, 11, 24, 13, 30)), "one thirty in the afternoon");
});

test("afternoon and late-night greetings by the hour", () => {
  assert.equal(greetingKind(new Date(2026, 11, 24, 11, 59)), "welcome");
  assert.equal(greetingKind(new Date(2026, 11, 24, 12, 0)), "afternoon");
  assert.equal(greetingKind(new Date(2026, 11, 24, 17, 59)), "afternoon");
  assert.equal(greetingKind(new Date(2026, 11, 24, 18, 0)), "welcome");
  assert.equal(greetingKind(new Date(2026, 11, 24, 22, 0)), "night");
  assert.equal(greetingKind(new Date(2026, 11, 24, 0, 30)), "night");
  assert.equal(greetingKind(new Date(2026, 11, 24, 5, 0)), "welcome");
  assert.match(withAddress(DEFAULT_AFTERNOON, "Alex"), /^Good afternoon, Alex\. Welcome back\./);
  assert.match(withAddress(DEFAULT_NIGHT, ""), /^Burning the midnight oil\? Welcome home\./);
});

test("morning window", () => {
  assert.equal(isMorning(new Date(2026, 11, 24, 7)), true);
  assert.equal(isMorning(new Date(2026, 11, 24, 4)), false);
  assert.equal(isMorning(new Date(2026, 11, 24, 12)), false);
});

test("morning briefing reads headlines, weather and the time", () => {
  const text = morningText({
    address: "sir",
    topic: "technology",
    headlines: [
      { source: "BBC News", title: "New chip announced - BBC News" },
      { source: "The Verge", title: "A phone that folds twice!" }
    ],
    weather: { place: "London", conditions: "Light rain", temperature: 7.6, high: 10.2, low: 3.9, rainChance: 60 },
    now: new Date(2026, 11, 24, 7, 25)
  });
  assert.equal(
    text,
    "Good morning, sir. We have some headlines for your daily review, under technology top headlines. From BBC News: New chip announced. From The Verge: A phone that folds twice. The weather in London is light rain, 8 degrees, with a high of 10 degrees and a low of 4 degrees, and a 60 percent chance of rain. Also, it's seven twenty-five in the morning, and I hope you have a good day."
  );
  const bare = morningText({ address: "sir", topic: "technology", headlines: [], weather: null, now: new Date(2026, 11, 24, 8, 0) });
  assert.match(bare, /couldn't reach the technology headlines/);
  assert.doesNotMatch(bare, /weather/);
  const home = morningText({ address: "sir", topic: "technology", headlines: [], weather: { place: "Home", conditions: "Clear", temperature: 5 }, now: new Date(2026, 11, 24, 8, 0) });
  assert.match(home, /The weather at home is clear, 5 degrees\./);
});

test("the downloaded 2023 Piper gets a voice config without multi-letter sounds", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "piper-legacy-"));
  const model = path.join(dir, "voice.onnx");
  fs.writeFileSync(`${model}.json`, JSON.stringify({ audio: { sample_rate: 22050 }, phoneme_id_map: { a: [1], "ɪ": [2], "aɪ": [3], "^": [4] } }));
  const legacy = await legacyConfig(model);
  assert.ok(legacy);
  assert.deepEqual(JSON.parse(fs.readFileSync(legacy, "utf8")).phoneme_id_map, { a: [1], "ɪ": [2], "^": [4] });
  fs.writeFileSync(`${model}.json`, JSON.stringify({ phoneme_id_map: { a: [1] } }));
  fs.rmSync(legacy);
  assert.equal(await legacyConfig(model), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a bundled intro is restored only when there is no local intro", async t => {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-intro-"));
  t.after(() => fs.rmSync(source, { recursive: true, force: true }));
  const folder = path.join(source, "data", "sounds");
  const local = path.join(folder, "startup.mp3");
  fs.writeFileSync(path.join(source, "startup.mp3"), "bundle");
  await installBundledIntro(source, folder);
  assert.equal(fs.readFileSync(local, "utf8"), "bundle");
  fs.writeFileSync(local, "personal");
  await installBundledIntro(source, folder);
  assert.equal(fs.readFileSync(local, "utf8"), "personal");
  fs.renameSync(local, path.join(folder, "startup.wav"));
  await installBundledIntro(source, folder);
  assert.equal(fs.existsSync(local), false);
});

test("start-up music links turn into direct downloads", () => {
  assert.equal(directDownloadUrl("https://cloud.example.com/s/AbCd123"), "https://cloud.example.com/s/AbCd123/download");
  assert.equal(directDownloadUrl("https://cloud.example.com/index.php/s/AbCd123/"), "https://cloud.example.com/index.php/s/AbCd123/download");
  assert.equal(directDownloadUrl("https://cloud.example.com/s/AbCd123/download"), "https://cloud.example.com/s/AbCd123/download");
  assert.equal(directDownloadUrl("https://www.dropbox.com/scl/fi/x/song.mp3?rlkey=k&dl=0"), "https://www.dropbox.com/scl/fi/x/song.mp3?rlkey=k&dl=1");
  assert.equal(directDownloadUrl("https://example.com/intro.mp3"), "https://example.com/intro.mp3");
  assert.equal(isLink(" https://x.test/a.mp3"), true);
  assert.equal(isLink("C:\\Music\\a.mp3"), false);
  assert.equal(audioExtension("audio/mpeg", null, "https://x.test/s/a/download"), ".mp3");
  assert.equal(audioExtension("application/octet-stream", 'attachment; filename="Back In Black.mp3"', "https://x.test/s/a/download"), ".mp3");
  assert.equal(audioExtension("application/octet-stream", null, "https://x.test/intro.flac"), ".flac");
  assert.equal(audioExtension("text/plain", null, "https://x.test/s/a/download"), null);
});

test("greetings mention a new version only when there is one", () => {
  assert.equal(updateLine({ available: true, latest: "2.0.3" }), "By the way, a new version of Jarvis, 2 point 0 point 3, is ready. Press the update button at the top when you have a moment.");
  assert.equal(updateLine({ available: false, latest: "2.0.1" }), "");
  assert.equal(updateLine(null), "");
});
