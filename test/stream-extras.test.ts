import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { obsAuth } from "../src/integrations/obs.js";
import { alertLine, parseIrc } from "../src/integrations/stream-chat.js";
import { findDuplicates, oldDownloads } from "../src/computer/disk-helper.js";

test("OBS password answer follows obs-websocket 5", () => {
  const secret = createHash("sha256").update("pw" + "salt").digest("base64");
  const expected = createHash("sha256").update(secret + "challenge").digest("base64");
  assert.equal(obsAuth("pw", "salt", "challenge"), expected);
});

test("Twitch chat lines and sub notices parse", () => {
  const chat = parseIrc("@badge-info=;color=#FF0000;display-name=Neko_Fan;bits=100 :neko_fan!neko_fan@neko_fan.tmi.twitch.tv PRIVMSG #me :Cheer100 hello there?");
  assert.equal(chat.command, "PRIVMSG");
  assert.equal(chat.tags["display-name"], "Neko_Fan");
  assert.equal(chat.tags.bits, "100");
  assert.equal(chat.text, "Cheer100 hello there?");
  const raid = parseIrc("@msg-id=raid;msg-param-displayName=BigStreamer;msg-param-viewerCount=42;display-name=BigStreamer :tmi.twitch.tv USERNOTICE #me");
  assert.equal(raid.command, "USERNOTICE");
  assert.equal(raid.tags["msg-param-viewerCount"], "42");
  assert.equal(parseIrc("@system-msg=Hi\\sthere :tmi.twitch.tv USERNOTICE #me").tags["system-msg"], "Hi there");
  assert.equal(parseIrc("PING :tmi.twitch.tv").command, "PING");
});

test("alerts read naturally", () => {
  assert.equal(alertLine({ platform: "twitch", kind: "raid", user: "Big", amount: 42 }), "Big is raiding with 42 viewers!");
  assert.equal(alertLine({ platform: "kick", kind: "gift", user: "Kind", amount: 5 }), "Kind gifted 5 subs on Kick!");
  assert.equal(alertLine({ platform: "twitch", kind: "follow", user: "New" }), "New just followed.");
});

test("duplicates are found by content and old downloads by age", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-dupes-"));
  try {
    const same = Buffer.alloc(200_000, 7);
    await fs.writeFile(path.join(dir, "a.bin"), same);
    await fs.mkdir(path.join(dir, "sub"));
    await fs.writeFile(path.join(dir, "sub", "b.bin"), same);
    const different = Buffer.from(same);
    different[150_000] = 1; // Same size, same start and end, different middle.
    await fs.writeFile(path.join(dir, "c.bin"), different);
    const result = await findDuplicates([dir], { minBytes: 1000, seconds: 10 });
    assert.equal(result.groups.length, 1);
    assert.equal(result.groups[0].files.length, 2);
    assert.equal(result.wasted, 200_000);
    const old = new Date(Date.now() - 200 * 86_400_000);
    await fs.utimes(path.join(dir, "c.bin"), old, old);
    const downloads = await oldDownloads({ folder: dir, days: 90, minBytes: 1000 });
    assert.deepEqual(downloads.files.map((f) => path.basename(f.path)), ["c.bin"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
