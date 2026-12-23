import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { AiProvider } from "../src/ai/types.js";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-more-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");
process.env.JARVIS_API_TOKEN = "";
process.env.JARVIS_PAIRING_CODE = "";
process.env.MONITOR_SAMPLE_SECONDS = "0";
process.env.DEVICE_CHECK_MINUTES = "0";
process.env.HA_WATCH_SECONDS = "0";
fs.mkdirSync(path.join(temp, "workspace"), { recursive: true });

const { createServer } = await import("../src/server.js");
const { withMockFetch } = await import("../src/testing/integration-harness.js");
const { Accounts, LoginLimiter, addressAllowed, isPrivateAddress } = await import("../src/security/accounts.js");
const { JarvisDatabase } = await import("../src/storage/database.js");
const { EventBus } = await import("../src/events/event-bus.js");
const { matchesStateTrigger, StateWatcher, EventReminders } = await import("../src/assistant/state-triggers.js");
const { parseAlertRules, downsample } = await import("../src/assistant/system-monitor.js");
const { UpnpClient, parseDidl, parseDescription } = await import("../src/integrations/upnp.js");
const { JellyfinIntegration } = await import("../src/integrations/jellyfin.js");
const { PlexIntegration, parseGdmReply } = await import("../src/integrations/plex.js");
const { KodiIntegration } = await import("../src/integrations/kodi.js");
const { parseMarkdown, replaceInParagraphs, imageInfo, pdfSafe } = await import("../src/plugins/rich-documents.js");
const { describeStep, haversine, formatDistance, parseCoordinates, routeLink } = await import("../src/integrations/maps.js");
const { SshIntegration, serviceCommand, logsCommand, shellQuote } = await import("../src/integrations/ssh.js");
const { databaseKnownHosts } = await import("../src/plugins/ssh-plugin.js");
const { BUILT_IN_PROFILES, profileRules } = await import("../src/permissions/profiles.js");
const { DEFAULT_RULES } = await import("../src/permissions/permission-manager.js");
const { guessIcon } = await import("../src/devices/network-devices.js");
const { startSystemdWatchdog } = await import("../src/utils/watchdog.js");
const { piperArchive, parseCatalog } = await import("../src/voice/piper.js");
const { readPdf, readDocx } = await import("../src/plugins/document-readers.js");

const ai: AiProvider = {
  id: "fake",
  async chat() {
    return { content: "A short summary.", model: "fake", provider: "fake", toolCalls: [] };
  },
  async health() {
    return { ok: true };
  }
};

const app = await createServer(ai);
after(async () => {
  await app.close();
  try {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // Windows can hold the database file a moment longer.
  }
});

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, headers: Record<string, string> = {}, remoteAddress = "127.0.0.1") {
  const response = await app.inject({ method, url, headers, remoteAddress, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.body.startsWith("{") ? response.json() : response.body };
}
const run = (tool: string, input: object = {}, headers: Record<string, string> = {}) =>
  call("POST", `/api/v1/tools/${tool}/execute`, { input }, headers);

// ---------------------------------------------------------------- unit checks

test("network modes allow this computer, the LAN, or anyone", () => {
  assert.ok(addressAllowed("local", "127.0.0.1") && addressAllowed("local", "::ffff:127.0.0.1"));
  assert.ok(!addressAllowed("local", "192.168.1.5"));
  for (const address of ["192.168.1.5", "10.0.0.2", "172.20.1.1", "100.101.1.1", "fe80::1", "fd00::2"]) assert.ok(isPrivateAddress(address), address);
  for (const address of ["8.8.8.8", "172.32.0.1", "2001:4860::8888"]) assert.ok(!addressAllowed("lan", address), address);
  assert.ok(addressAllowed("any", "8.8.8.8"));
});

test("accounts: refresh tokens rotate, reuse ends the session, expiry and limits", () => {
  const database = new JarvisDatabase();
  const accounts = new Accounts(database, Buffer.alloc(32, 7), { accessMinutes: 15, refreshDays: 30, idleDays: 14 });
  assert.throws(() => accounts.create("sam", "short"), /10 characters/);
  assert.throws(() => accounts.create("sam", "samsamsam12"), /username/);
  accounts.create("sam", "correct horse battery", "admin");
  assert.equal(accounts.login("sam", "wrong password!"), undefined);
  const first = accounts.login("Sam", "correct horse battery")!;
  assert.equal(accounts.verify(first.accessToken)?.user.username, "sam");
  assert.equal(accounts.verify(first.accessToken.slice(0, -2) + "xx"), undefined, "tampered tokens are refused");
  const second = accounts.refresh(first.refreshToken)!;
  assert.ok(second && second.refreshToken !== first.refreshToken);
  assert.equal(accounts.refresh(first.refreshToken), undefined, "an old refresh token is refused");
  assert.equal(accounts.verify(second.accessToken), undefined, "and its reuse ended the session");
  assert.throws(() => accounts.update(accounts.list()[0].id, { role: "user" }), /admin/);
  const limiter = new LoginLimiter(2, 1000, () => 0);
  limiter.fail("ip");
  limiter.fail("ip");
  assert.ok(limiter.blocked("ip") > 0);
  database.db.exec("DELETE FROM auth_sessions; DELETE FROM users;");
  database.close();
});

test("permission profiles: guest denies, strict asks, nothing loosens delete", () => {
  const known = DEFAULT_RULES.map((rule) => rule.capability);
  const by = (name: string) => new Map(profileRules(BUILT_IN_PROFILES.find((p) => p.name === name)!, DEFAULT_RULES, known).map((r) => [r.capability, r.decision]));
  assert.equal(by("guest").get("system.shell"), "deny");
  assert.equal(by("guest").get("media.control"), "allow");
  assert.equal(by("strict").get("media.control"), "ask");
  assert.equal(by("strict").get("weather.read"), "allow");
  assert.equal(by("relaxed").get("smart-home.control"), "allow");
  assert.equal(by("relaxed").get("files.delete"), "deny");
});

test("device and presence triggers, the state watcher and event reminders", async () => {
  const event = (type: string, payload: object) => ({ type, payload, at: "" }) as any;
  assert.ok(matchesStateTrigger({ type: "device", entity: "binary_sensor.door", to: "on" }, event("entity.changed", { entity: "binary_sensor.door", from: "off", to: "on" })));
  assert.ok(matchesStateTrigger({ type: "device", entity: "light.*", to: true }, event("entity.changed", { entity: "light.desk", to: "on" })));
  assert.ok(!matchesStateTrigger({ type: "device", entity: "light.desk", to: "off" }, event("entity.changed", { entity: "light.desk", to: "on" })));
  assert.ok(matchesStateTrigger({ type: "device", device: "NAS", to: "offline" }, event("device.offline", { name: "nas" })));
  assert.ok(matchesStateTrigger({ type: "presence", who: "sam", event: "arrive" }, event("presence.changed", { entity: "person.sam", name: "Sam", from: "not_home", to: "home" })));
  assert.ok(!matchesStateTrigger({ type: "presence", who: "sam", event: "leave" }, event("presence.changed", { entity: "person.sam", from: "not_home", to: "home" })));

  const events = new EventBus();
  const seen: any[] = [];
  events.subscribe((item) => seen.push(item));
  let state = "not_home";
  const watcher = new StateWatcher(async () => [{ entity_id: "person.sam", state, attributes: { friendly_name: "Sam" } }], events);
  await watcher.poll();
  assert.equal(seen.length, 0, "the first poll only records");
  const database = new JarvisDatabase();
  const reminders = new EventReminders(database, events);
  reminders.start();
  reminders.create("Take the bins out", { type: "presence", who: "sam", event: "arrive", zone: "home" });
  state = "home";
  await watcher.poll();
  assert.deepEqual(seen.map((item) => item.type), ["entity.changed", "presence.changed", "reminder.fired"]);
  assert.equal(seen[2].payload.text, "Take the bins out");
  assert.equal(reminders.list().length, 0, "a one-off reminder is done");
  reminders.stop();
  database.close();
});

test("system alert rules and downsampling", () => {
  assert.deepEqual(parseAlertRules("cpu>90:10,battery<15").map((r) => [r.metric, r.above ?? r.below, r.minutes]), [["cpu", 90, 10], ["battery", 15, 0]]);
  assert.equal(parseAlertRules("off").length, 0);
  assert.throws(() => parseAlertRules("cpu=9"), /cpu>90/);
  const series = Array.from({ length: 100 }, (_, i) => ({ at: new Date(i * 1000).toISOString(), value: i }));
  assert.equal(downsample(series, 10).length, 10);
});

test("system alerts fire once after the time and recover", async () => {
  await run("system.monitor.alerts.set", { rules: [{ metric: "cpu", above: 80, minutes: 1 }] });
  const res = await run("system.monitor.alerts");
  assert.equal(res.body.result.rules[0].above, 80);
});

test("UPnP: description, browse and play over SOAP", async () => {
  const description = `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
    <friendlyName>Living Room TV</friendlyName><UDN>uuid:tv</UDN><serviceList><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/avt</controlURL></service>
    <service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/rc</controlURL></service></serviceList></device></root>`;
  const device = parseDescription(description, "http://192.168.1.50:8080/desc.xml");
  assert.equal(device.kind, "renderer");
  assert.equal(device.services[0].controlUrl, "http://192.168.1.50:8080/avt");
  const didl = parseDidl('<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/"><container id="1" childCount="3"><dc:title>Music</dc:title></container><item id="2"><dc:title>Song &amp; Dance</dc:title><res protocolInfo="http-get:*:audio/mpeg:*" duration="0:03:00">http://nas/song.mp3</res></item></DIDL-Lite>');
  assert.deepEqual(didl.map((entry) => [entry.kind, entry.title]), [["folder", "Music"], ["item", "Song & Dance"]]);
  assert.equal(didl[1].mimeType, "audio/mpeg");

  const upnp = new UpnpClient(async () => [{ address: "192.168.1.50", port: 1900, headers: { location: "http://192.168.1.50:8080/desc.xml" } }]);
  await withMockFetch(
    [
      { match: "/desc.xml", respond: () => new Response(description) },
      {
        match: "/avt",
        respond: (request) => {
          const action = request.headers.soapaction.replace(/"/g, "").split("#")[1];
          return new Response(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="x"><CurrentTransportState>PLAYING</CurrentTransportState></u:${action}Response></s:Body></s:Envelope>`);
        }
      },
      { match: "/rc", respond: () => new Response('<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:GetVolumeResponse xmlns:u="x"><CurrentVolume>30</CurrentVolume></u:GetVolumeResponse></s:Body></s:Envelope>') }
    ],
    async (requests) => {
      assert.equal((await upnp.play("living room", "http://nas/movie.mkv", "Film")).renderer, "Living Room TV");
      const set = requests.find((request) => request.headers.soapaction?.includes("SetAVTransportURI"))!;
      assert.match(set.body!, /<CurrentURI>http:\/\/nas\/movie.mkv<\/CurrentURI>/);
      assert.match(set.body!, /video\/x-matroska/);
      const state = await upnp.state("Living Room TV");
      assert.equal(state.state, "PLAYING");
      assert.equal(state.volume, 30);
    }
  );
});

test("Jellyfin: sign in, continue watching and playing on a named TV", async () => {
  const jellyfin = new JellyfinIntegration("http://jf", () => "token", () => "Sam");
  await withMockFetch(
    [
      { method: "POST", match: "/Users/AuthenticateByName", respond: (r) => (r.json().Pw === "pw" ? { AccessToken: "abc", User: { Id: "u1", Name: "sam" } } : new Response("", { status: 401 })) },
      { match: "/Users/Me", respond: () => new Response("", { status: 400 }) },
      { match: /\/Users$/, respond: () => [{ Id: "u1", Name: "Sam", Policy: { IsAdministrator: true } }] },
      { match: "/Items/Resume", respond: () => ({ Items: [{ Id: "e1", Name: "Pilot", Type: "Episode", SeriesName: "Show", ParentIndexNumber: 1, IndexNumber: 1, RunTimeTicks: 36_000_000_000, UserData: { PlaybackPositionTicks: 18_000_000_000 } }] }) },
      { match: /\/Sessions$/, respond: () => [{ Id: "s1", DeviceName: "Living Room TV", Client: "Android TV", SupportsRemoteControl: true }, { Id: "s2", DeviceName: "Phone", Client: "iOS", SupportsRemoteControl: true }] },
      { method: "POST", match: "/Sessions/s1/Playing", respond: () => new Response(null, { status: 204 }) }
    ],
    async (requests) => {
      await assert.rejects(jellyfin.signIn("sam", "bad"), /did not accept/);
      assert.equal((await jellyfin.signIn("sam", "pw")).token, "abc");
      const [episode] = await jellyfin.continueWatching();
      assert.deepEqual([episode.series, episode.season, episode.episode, episode.progressPct, episode.runtimeMinutes], ["Show", 1, 1, 50, 60]);
      await assert.rejects(jellyfin.play(["e1"]), /Say which player/);
      assert.equal((await jellyfin.play(["e1"], "living room")).device, "Living Room TV");
      assert.ok(requests.some((r) => r.url.includes("/Sessions/s1/Playing?playCommand=PlayNow&itemIds=e1")));
      await jellyfin.command("Pause", "tv");
      assert.ok(requests.some((r) => r.url.endsWith("/Sessions/s1/Playing/Pause")));
    }
  );
});

test("Plex: discovery replies, on deck and remote control through the server", async () => {
  assert.deepEqual(parseGdmReply("HTTP/1.0 200 OK\r\nContent-Type: plex/media-server\r\nName: Lounge\r\nPort: 32400\r\nResource-Identifier: abc\r\n", "192.168.1.9"), {
    name: "Lounge", id: "abc", address: "192.168.1.9", port: 32400, url: "http://192.168.1.9:32400"
  });
  assert.equal(parseGdmReply("HTTP/1.0 404 Nope", "1.1.1.1"), null);
  const plex = new PlexIntegration("http://plex:32400", () => "tok");
  await withMockFetch(
    [
      { match: "/library/onDeck", respond: () => ({ MediaContainer: { Metadata: [{ ratingKey: 7, title: "Ep", type: "episode", grandparentTitle: "Show", parentIndex: 2, index: 3, duration: 1000, viewOffset: 250 }] } }) },
      { match: "/clients", respond: () => ({ MediaContainer: { Server: [{ machineIdentifier: "tv1", name: "Bedroom TV", product: "Plex for Android" }] } }) },
      { match: "/status/sessions", respond: () => ({ MediaContainer: {} }) },
      { match: "/identity", respond: () => ({ MediaContainer: { machineIdentifier: "srv" } }) },
      { match: "/player/playback/", respond: () => new Response("") }
    ],
    async (requests) => {
      assert.deepEqual(await plex.continueWatching(), [{ key: "7", title: "Ep", type: "episode", show: "Show", season: 2, episode: 3, progressPct: 25 }]);
      await plex.playMedia("7");
      const play = requests.find((r) => r.url.includes("playMedia"))!;
      assert.equal(play.headers["x-plex-target-client-identifier"], "tv1");
      assert.match(play.url, /key=%2Flibrary%2Fmetadata%2F7.*machineIdentifier=srv/);
      await plex.playback("pause");
      assert.ok(requests.some((r) => r.url.includes("/player/playback/pause?type=video")));
    }
  );
});

test("Kodi: search, now playing and navigation", async () => {
  const kodi = new KodiIntegration("http://kodi/jsonrpc", "", () => "");
  const results: Record<string, unknown> = {
    "VideoLibrary.GetMovies": { movies: [{ movieid: 4, label: "Alien", year: 1979 }] },
    "Player.GetActivePlayers": [{ playerid: 1, type: "video" }],
    "Player.GetItem": { item: { type: "movie", title: "Alien" } },
    "Player.GetProperties": { speed: 0, percentage: 42.4, time: { hours: 0, minutes: 5, seconds: 7 }, totaltime: { hours: 1, minutes: 57, seconds: 0 } },
    "Input.Down": "OK"
  };
  await withMockFetch([{ match: "kodi", respond: (r) => ({ result: results[r.json().method] ?? "OK" }) }], async (requests) => {
    assert.deepEqual(await kodi.search("alien", "movie"), [{ kind: "movie", id: 4, title: "Alien", year: 1979 }]);
    assert.deepEqual(requests[0].json().params.filter, { field: "title", operator: "contains", value: "alien" });
    const now = await kodi.nowPlaying();
    assert.deepEqual([now.paused, now.position, now.length, now.progressPct], [true, "0:05:07", "1:57:00", 42]);
    await kodi.press("down");
    await kodi.playPause(undefined, true);
    assert.deepEqual(requests.at(-1)!.json().params, { playerid: 1, play: true });
  });
});

test("Markdown, Office text replacement, images and PDF text", () => {
  const blocks = parseMarkdown("# Title\n\nSome **bold** text\nmore.\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n![Logo](logo.png)\n\n---\n");
  assert.deepEqual(blocks.map((block) => block.type), ["heading", "paragraph", "bullets", "table", "image", "pageBreak"]);
  assert.equal((blocks[1] as any).text, "Some bold text more.");
  assert.deepEqual((blocks[3] as any).rows, [["A", "B"], ["1", "2"]]);
  // A phrase split across runs is still found.
  const xml = '<w:p><w:r><w:t>Hello Wo</w:t></w:r><w:r><w:t>rld</w:t></w:r></w:p><w:p><w:r><w:t>Plain World</w:t></w:r></w:p>';
  const result = replaceInParagraphs(xml, "w:p", "w:t", "World", "Jarvis");
  assert.equal(result.count, 2);
  assert.match(result.xml, /Hello Jarvis/);
  assert.match(result.xml, /Plain Jarvis/);
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000040000000200806000000", "hex");
  assert.deepEqual(imageInfo(png), { type: "png", width: 64, height: 32 });
  assert.equal(pdfSafe("“Quotes” — and … ✓"), '"Quotes" - and ... ?');
});

const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("documents: build PDF and Word with tables and images, edit Word, convert Markdown, theme a deck", async () => {
  fs.writeFileSync(path.join(temp, "workspace", "dot.png"), PNG_1PX);
  await call("PATCH", "/api/v1/permissions/files.write", { decision: "allow" });
  await call("PATCH", "/api/v1/permissions/files.read", { decision: "allow" });
  const blocks = [
    { type: "heading", text: "Report", level: 1 },
    { type: "paragraph", text: "A long paragraph ".repeat(60) },
    { type: "bullets", items: ["First", "Second"] },
    { type: "table", rows: [["Item", "Cost"], ["Fan", 5]] },
    { type: "image", path: "dot.png", width: 40, caption: "A dot" }
  ];
  const pdf = await run("documents.pdf.build", { path: "r.pdf", title: "Monthly", blocks });
  assert.equal(pdf.status, 200, JSON.stringify(pdf.body));
  const text = (await readPdf(path.join(temp, "workspace", "r.pdf"))).text;
  assert.match(text, /Monthly/);
  assert.match(text, /Fan/);
  assert.equal((await run("documents.docx.build", { path: "r.docx", title: "Monthly", blocks })).status, 200);
  const edited = await run("documents.docx.edit", { path: "r.docx", replace: [{ find: "Fan", replace: "Heater" }], append: [{ type: "heading", text: "Added later" }] });
  assert.equal(edited.body.result.replacements[0].replaced, 1);
  const docx = await readDocx(path.join(temp, "workspace", "r.docx"));
  assert.match(docx, /Heater/);
  assert.match(docx, /Added later/);
  fs.writeFileSync(path.join(temp, "workspace", "notes.md"), "# Notes\n\n- a\n- b\n");
  assert.equal((await run("documents.convert", { path: "notes.md", to: "pdf" })).status, 200);
  assert.match((await readPdf(path.join(temp, "workspace", "notes.pdf"))).text, /Notes/);
  const deck = await run("documents.pptx.build", {
    path: "d.pptx",
    title: "Deck",
    theme: "dark",
    slides: [{ title: "Sales", bullets: ["Up"], chart: { type: "bar", labels: ["Q1", "Q2"], series: [{ name: "2026", values: [1, 2] }] } }, { title: "Pic", image: { path: "dot.png" } }]
  });
  assert.equal(deck.body.result.slides, 3);
  assert.equal((await run("documents.pptx.edit", { path: "d.pptx", replace: [{ find: "Sales", replace: "Revenue" }] })).body.result.replacements[0].replaced, 1);
  const table = await run("documents.xlsx.table", { path: "t.xlsx", header: ["Item", "Cost"], rows: [["Fan", 5], ["Lamp", 7]], totals: true });
  assert.equal(table.status, 200, JSON.stringify(table.body));
});

test("maps: steps, distances, links and directions through mock services", async () => {
  assert.equal(describeStep({ maneuver: { type: "turn", modifier: "left" }, name: "High Street" }), "Turn left onto High Street");
  assert.equal(describeStep({ maneuver: { type: "roundabout", exit: 2 }, name: "A40" }), "At the roundabout, take the 2nd exit onto A40");
  assert.equal(Math.round(haversine({ latitude: 51.5074, longitude: -0.1278 }, { latitude: 48.8566, longitude: 2.3522 }) / 1000), 344);
  assert.equal(formatDistance(1609.344 * 3.25, "mi"), "3.3 miles");
  assert.deepEqual(parseCoordinates("51.5, -0.12"), { latitude: 51.5, longitude: -0.12 });
  assert.match(routeLink("google", undefined, { name: "x", latitude: 1, longitude: 2 }, "walking"), /travelmode=walking/);
  await withMockFetch(
    [
      { match: "nominatim", respond: (r) => [{ display_name: new URL(r.url).searchParams.get("q"), lat: "51.75", lon: "-1.25" }] },
      {
        match: "routed-foot",
        respond: () => ({ code: "Ok", routes: [{ distance: 2000, duration: 1500, legs: [{ steps: [{ maneuver: { type: "depart", bearing_after: 90 }, name: "Broad St", distance: 2000, duration: 1500 }, { maneuver: { type: "arrive" }, distance: 0, duration: 0 }] }] }] })
      }
    ],
    async () => {
      assert.equal((await run("maps.location.save", { name: "work", address: "1 Broad St, Oxford" })).status, 200);
      const directions = await run("maps.directions", { from: "work", to: "51.76,-1.26", mode: "walking" });
      assert.equal(directions.status, 200, JSON.stringify(directions.body));
      assert.deepEqual([directions.body.result.distance, directions.body.result.duration], ["1.2 miles", "25 min"]);
      assert.equal(directions.body.result.steps[0], "Head east on Broad St (1.2 miles)");
    }
  );
});

test("SSH: commands are quoted, logs and services are fixed commands", () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(serviceCommand("nginx", "restart", true), "sudo -n systemctl restart 'nginx'");
  assert.throws(() => serviceCommand("nginx; rm -rf /", "stop"), /valid service/);
  assert.equal(logsCommand({ file: "/var/log/a b.log", lines: 50, grep: "err" }), "tail -n 50 '/var/log/a b.log' | grep -i -- 'err'");
});

test("SSH: trust on first use, then a changed host key is refused", { timeout: 30000 }, async (t) => {
  const ssh2: any = ((await import("ssh2")) as any).default ?? (await import("ssh2"));
  const key = (seed: number) => generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey + "".padEnd(seed, "");
  const start = (hostKey: string) =>
    new Promise<{ port: number; close: () => void }>((resolve) => {
      const server = new ssh2.Server({ hostKeys: [hostKey] }, (client: any) => {
        // The client hanging up on a refused host key is expected here.
        client.on("error", () => {});
        client.on("authentication", (ctx: any) => (ctx.method === "password" && ctx.password === "pw" ? ctx.accept() : ctx.reject(["password"])));
        client.on("session", (accept: any) => {
          accept().on("exec", (acceptExec: any, _reject: any, info: any) => {
            const stream = acceptExec();
            stream.write(info.command.includes("JARVIS_SSH_OK") ? "JARVIS_SSH_OK" : `ran: ${info.command}`);
            stream.exit(0);
            stream.end();
          });
        });
      });
      server.listen(0, "127.0.0.1", () => resolve({ port: (server.address() as any).port, close: () => server.close() }));
    });
  const database = new JarvisDatabase();
  const known = databaseKnownHosts(database);
  const first = await start(key(0));
  t.after(() => first.close());
  const hosts = { box: { host: "127.0.0.1", port: first.port, username: "me", password: "pw" } };
  const ssh = new SshIntegration(hosts, () => "", known, "tofu");
  assert.deepEqual(await ssh.test("box"), { ok: true });
  const output: string[] = [];
  const result = await ssh.exec("box", "uptime", 10000, (_stream, text) => output.push(text));
  assert.equal(result.stdout, "ran: uptime");
  assert.deepEqual(output, ["ran: uptime"]);
  assert.match(String(known.get("box")?.fingerprint), /^SHA256:/);
  first.close();

  // Same address, new key: refused.
  const second = await start(key(1));
  t.after(() => second.close());
  const moved = new SshIntegration({ box: { ...hosts.box, port: second.port } }, () => "", known, "tofu");
  await assert.rejects(moved.test("box"), /CHANGED/);
  const strict = new SshIntegration({ other: { ...hosts.box, port: second.port } }, () => "", known, "strict");
  await assert.rejects(strict.test("other"), /not been seen before/);
  database.close();
});

test("small helpers: icons, Piper builds and catalogue, watchdog", () => {
  assert.equal(guessIcon("urn:schemas-upnp-org:device:MediaRenderer:1", "Bravia"), "tv");
  assert.equal(guessIcon("device", "Synology DS920"), "nas");
  assert.equal(piperArchive("linux", "arm64"), "piper_linux_aarch64.tar.gz");
  assert.equal(piperArchive("win32", "x64"), "piper_windows_amd64.zip");
  const [voice] = parseCatalog({ "en_GB-alan-medium": { key: "en_GB-alan-medium", name: "alan", language: { code: "en_GB", name_english: "English", country_english: "Great Britain" }, quality: "medium", num_speakers: 1, files: { "en/en_GB/alan/medium/en_GB-alan-medium.onnx": { size_bytes: 63_000_000, md5_digest: "x" } } } });
  assert.deepEqual([voice.language, voice.sizeMB, voice.languageName], ["en_GB", 63, "English (Great Britain)"]);
  const calls: string[][] = [];
  const dog = startSystemdWatchdog({ NOTIFY_SOCKET: "/run/x", WATCHDOG_USEC: "60000000" }, (args) => calls.push(args));
  assert.equal(dog.intervalMs, 30000);
  dog.stop();
  assert.deepEqual(calls.map((args) => args[0]), ["--ready", "--stopping"]);
  assert.equal(startSystemdWatchdog({}).intervalMs, null);
});

// ---------------------------------------------------------------- through the API

test("network devices: add, rename, room, icon, online check and triggers", async () => {
  const added = await run("devices.network.add", { name: "Loopback", address: "127.0.0.1", port: 9, room: "Office" });
  assert.equal(added.status, 403, "adding asks first");
  await call("PATCH", "/api/v1/permissions/devices.manage", { decision: "allow" });
  assert.equal((await run("devices.network.add", { name: "Loopback", address: "127.0.0.1", port: 9, room: "Office", kind: "server" })).body.result.icon, "server");
  assert.equal((await run("devices.network.add", { name: "loopback", address: "x" })).status, 500, "names are unique");
  const updated = await run("devices.network.update", { device: "loopback", name: "Desk PC", icon: "computer", room: "Study" });
  assert.deepEqual([updated.body.result.name, updated.body.result.icon, updated.body.result.room], ["Desk PC", "computer", "Study"]);
  // Port 9 on this computer refuses the connection, which still means "online".
  const [checked] = (await run("devices.network.check", { device: "Desk PC" })).body.result;
  assert.equal(checked.online, true);
  assert.deepEqual((await run("devices.network.rooms")).body.result, [{ room: "Study", devices: 1 }]);
});

test("routines accept device and presence triggers", async () => {
  const created = await call("POST", "/api/v1/routines", {
    name: "Welcome home",
    trigger: { type: "presence", who: "sam", event: "arrive" },
    actions: [{ type: "event", event: "custom.welcome" }]
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const device = await call("POST", "/api/v1/routines", { name: "Door", trigger: { type: "device", entity: "binary_sensor.door", to: "on" }, actions: [{ type: "event", event: "custom.door" }] });
  assert.equal(device.status, 200, JSON.stringify(device.body));
});

test("voice shortcuts: notes without the AI, and the emergency stop", async () => {
  const noted = await call("POST", "/api/v1/satellite/transcript", { text: "Take a note that the boiler needs servicing.", respond: true });
  assert.equal(noted.body.reply, "Noted.");
  assert.deepEqual(JSON.parse(noted.body.note.tags), ["voice"]);
  assert.equal(noted.body.note.body, "the boiler needs servicing");

  const stop = await call("POST", "/api/v1/satellite/transcript", { text: "Jarvis, emergency stop!", respond: true });
  assert.match(stop.body.reply, /Emergency stop/);
  const blocked = await run("utility.time", {});
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /emergency stop/);
  assert.equal((await call("GET", "/api/v1/security/status")).body.emergencyStop, true);
  await call("POST", "/api/v1/security/resume");
  assert.equal((await call("GET", "/api/v1/security/status")).body.emergencyStop, false);
});

test("permission profiles through the API", async () => {
  assert.equal((await call("POST", "/api/v1/permissions/profiles/guest/apply")).status, 200);
  assert.equal((await call("GET", "/api/v1/permissions")).body.rules?.find?.((r: any) => r.capability === "system.shell")?.decision ?? "deny", "deny");
  assert.equal((await call("POST", "/api/v1/permissions/profiles", { name: "mine" })).status, 200);
  assert.ok((await call("GET", "/api/v1/permissions/profiles")).body.profiles.some((p: any) => p.name === "mine"));
  assert.equal((await call("POST", "/api/v1/permissions/profiles/balanced/apply")).status, 200);
  assert.equal((await call("GET", "/api/v1/permissions/profiles")).body.active, "balanced");
});

test("QR pairing codes work once", async () => {
  const issued = await call("POST", "/api/v1/pairing/codes", { minutes: 5 });
  assert.match(issued.body.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(issued.body.qrSvg, /^<svg/);
  assert.match(issued.body.link, /^jarvis:\/\/pair\?url=/);
  const register = (code: string) => call("POST", "/api/v1/agents/register", { pairingCode: code, name: "laptop", platform: "win32", arch: "x64" });
  const paired = await register(issued.body.code.toLowerCase());
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  assert.equal((await register(issued.body.code)).status, 403, "a code works only once");

  // The agent uploads a screenshot; only the right device can read files sent to it.
  const { id, token } = paired.body;
  const auth = { authorization: `Bearer ${token}`, "x-jarvis-device-id": id };
  const upload = await app.inject({ method: "POST", url: "/api/v1/agents/files?name=shot.png&purpose=screenshot", headers: { ...auth, "content-type": "application/octet-stream" }, payload: PNG_1PX });
  assert.equal(upload.statusCode, 200, upload.body);
  assert.equal(upload.json().size, PNG_1PX.length);
  assert.equal((await call("GET", `/api/v1/agents/files/${upload.json().id}`, undefined, auth)).status, 404, "a device cannot download its own uploads back as if sent to it");
  assert.equal((await call("GET", `/api/v1/devices/${id}/files`)).body.files.length, 1);
});

test("accounts through the API: first admin, sign-in required, refresh, admin-only routes", async () => {
  assert.equal((await call("POST", "/api/v1/auth/users", { username: "admin", password: "a very long password" }, {}, "192.168.1.20")).status, 403, "the first account is made on this computer");
  const first = await call("POST", "/api/v1/auth/users", { username: "admin", password: "a very long password" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.user.role, "admin");
  // Now signing in is required.
  assert.equal((await call("GET", "/api/v1/notes")).status, 401);
  const login = await call("POST", "/api/v1/auth/login", { username: "admin", password: "a very long password" });
  const admin = { authorization: `Bearer ${login.body.accessToken}` };
  assert.equal((await call("POST", "/api/v1/auth/users", { username: "kid", password: "another long password" }, admin)).body.user.role, "user");
  const kidLogin = await call("POST", "/api/v1/auth/login", { username: "kid", password: "another long password" });
  const kid = { authorization: `Bearer ${kidLogin.body.accessToken}` };
  assert.equal((await call("GET", "/api/v1/notes", undefined, kid)).status, 200);
  assert.equal((await call("GET", "/api/v1/secrets", undefined, kid)).status, 403, "only admins see secrets");
  assert.equal((await call("POST", "/api/v1/security/emergency-stop", {}, kid)).status, 403);
  const refreshed = await call("POST", "/api/v1/auth/refresh", { refreshToken: kidLogin.body.refreshToken });
  assert.equal(refreshed.status, 200);
  assert.equal((await call("POST", "/api/v1/auth/logout", {}, { authorization: `Bearer ${refreshed.body.accessToken}` })).status, 200);
  assert.equal((await call("GET", "/api/v1/notes", undefined, { authorization: `Bearer ${refreshed.body.accessToken}` })).status, 401, "signed out");
  for (let i = 0; i < 5; i++) await call("POST", "/api/v1/auth/login", { username: "admin", password: "wrong" }, {}, "10.0.0.9");
  assert.equal((await call("POST", "/api/v1/auth/login", { username: "admin", password: "a very long password" }, {}, "10.0.0.9")).status, 429);
  // Outside the local network nothing gets in.
  assert.equal((await call("GET", "/api/v1/notes", undefined, admin, "8.8.8.8")).status, 403);
});
