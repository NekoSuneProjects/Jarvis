import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-media-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");

const { JarvisDatabase } = await import("../src/storage/database.js");
const { Settings } = await import("../src/storage/settings.js");
const { EventBus } = await import("../src/events/event-bus.js");
const { MediaPlayer } = await import("../src/media/player.js");
const { MusicLibrary } = await import("../src/media/library.js");
const { parseIcyMetadata, readStreamInfo } = await import("../src/media/icy.js");
const { RadioFavourites, RadioIntegration } = await import("../src/integrations/radio.js");
const { createMusicPlugin } = await import("../src/plugins/music-plugin.js");
const { NewsService, parseFeed, dedupe, sameStory, citations, spokenHeadlines } = await import("../src/integrations/news.js");
const { WeatherIntegration, compass, describeCode } = await import("../src/integrations/weather.js");
const { WeatherPlaces } = await import("../src/plugins/weather-plugin.js");
const { GithubIntegration, summarizeLog } = await import("../src/integrations/github.js");
const { dockerTarget } = await import("../src/plugins/docker-plugin.js");
const { startupCommand, parseNetworks, parseKeyValues } = await import("../src/plugins/windows-plugin.js");
const { withMockFetch } = await import("../src/testing/integration-harness.js");
type MediaItem = import("../src/media/player.js").MediaItem;
type MediaOutput = import("../src/media/player.js").MediaOutput;
type PlayOptions = import("../src/media/player.js").PlayOptions;
type JarvisEvent = import("../src/events/event-bus.js").JarvisEvent;

const database = new JarvisDatabase();
after(() => {
  database.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

class FakeOutput implements MediaOutput {
  readonly kind = "local" as const;
  plays: Array<{ title: string; options: PlayOptions }> = [];
  stops = 0;
  fail?: string;
  private finished?: (error?: string) => void;
  constructor(readonly id: string, readonly name = id) {}
  async play(item: MediaItem, options: PlayOptions, finished: (error?: string) => void) {
    if (this.fail) throw new Error(this.fail);
    this.plays.push({ title: item.title, options });
    this.finished = finished;
  }
  async stop() {
    this.stops++;
    this.finished = undefined;
  }
  end(error?: string) {
    const finished = this.finished;
    this.finished = undefined;
    finished?.(error);
  }
}

const items = (...titles: string[]): MediaItem[] => titles.map((title) => ({ kind: "track", title, source: `/music/${title}.mp3` }));
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("the queue advances, repeats and stops at the end", async () => {
  const core = new FakeOutput("core");
  const player = new MediaPlayer(new EventBus(), { outputs: [core] });
  await player.play(items("one", "two", "three"));
  assert.equal(player.current()?.title, "one");

  core.end();
  await tick();
  assert.equal(player.current()?.title, "two");

  player.setRepeat("one");
  core.end();
  await tick();
  assert.equal(player.current()?.title, "two");

  player.setRepeat("all");
  await player.next();
  core.end();
  await tick();
  assert.equal(player.current()?.title, "one", "repeat all wraps around");

  player.setRepeat("off");
  await player.jump(2);
  core.end();
  await tick();
  assert.equal(player.state, "stopped");
  await assert.rejects(player.next(), /last item/);

  await player.previous();
  assert.equal(player.current()?.title, "two");
  assert.deepEqual(core.plays.map((play) => play.title), ["one", "two", "two", "three", "one", "three", "two"]);
});

test("pause remembers the position, shuffle keeps the current track first", async () => {
  const core = new FakeOutput("core");
  const player = new MediaPlayer(new EventBus(), { outputs: [core], random: () => 0.3 });
  await player.play(items("a", "b", "c", "d"));
  (player as any).startedAt = Date.now() - 42_000;
  await player.pause();
  assert.equal(player.state, "paused");
  assert.equal(Math.round(player.elapsed()), 42);
  await player.resume();
  assert.equal(Math.round(core.plays.at(-1)!.options.startAt), 42);

  player.setShuffle(true);
  assert.equal(player.queueItems()[0].title, "a");
  assert.equal(player.queueItems()[0].current, true);
  assert.deepEqual(player.queueItems().map((item) => item.title).sort(), ["a", "b", "c", "d"]);

  await player.setVolume(35);
  assert.equal(core.plays.at(-1)!.options.volume, 35);
  assert.ok(core.plays.at(-1)!.options.startAt >= 42, "changing volume keeps the position");
});

test("multi-room plays everywhere and follows the first speaker", async () => {
  const core = new FakeOutput("core", "This computer");
  const kitchen = new FakeOutput("kitchen");
  const player = new MediaPlayer(new EventBus(), { outputs: [core, kitchen] });
  await player.play(items("x", "y"), { zones: ["all"] });
  assert.deepEqual([core.plays.length, kitchen.plays.length], [1, 1]);

  kitchen.end(); // not the leader
  await tick();
  assert.equal(player.current()?.title, "x");
  core.end();
  await tick();
  assert.equal(player.current()?.title, "y");
  assert.equal(kitchen.plays.at(-1)!.title, "y");

  await player.setZones(["kitchen"]);
  assert.deepEqual(player.status().zones, ["kitchen"]);
  assert.throws(() => player.resolveZones(["garage"]), /Unknown speaker "garage"/);
  assert.deepEqual(player.resolveZones(["here"]), ["core"]);
});

test("broken items are skipped, and a speaker that cannot play is reported", async () => {
  const core = new FakeOutput("core");
  const events = new EventBus();
  const errors: unknown[] = [];
  events.subscribe((event: JarvisEvent) => event.type === "media.error" && errors.push(event.payload));
  const player = new MediaPlayer(events, { outputs: [core] });
  await player.play(items("bad", "good"));
  core.end("Invalid data found");
  await tick();
  assert.equal(player.current()?.title, "good");
  assert.equal(errors.length, 1);
  core.end("Invalid data found");
  await tick();
  assert.equal(player.state, "stopped", "stops once every item failed");

  core.fail = "No media player found";
  await assert.rejects(player.play(items("z")), /No media player found/);
  assert.equal(player.status().lastError, "This computer: No media player found".replace("This computer", "core"));
});

test("satellites get play commands and report when a track ends", async () => {
  const events = new EventBus();
  const sent: any[] = [];
  events.subscribe((event: JarvisEvent) => event.type === "media.output" && sent.push(event.payload));
  const player = new MediaPlayer(events, { defaultZones: [] });
  player.addSatellite("Bedroom");
  await player.play([{ kind: "track", title: "Song", source: "C:/music/song.mp3", trackId: "abc123" }, ...items("next")]);
  assert.equal(sent[0].device, "Bedroom");
  assert.equal(sent[0].url, "/api/v1/media/tracks/abc123/stream", "local files are streamed, paths never leave the Core");

  assert.equal(player.report("bedroom", "ended"), true);
  await tick();
  assert.equal(player.current()?.title, "next");
  assert.equal(player.report("garage", "ended"), false);
});

test("radio shows what is playing from the stream's metadata", async () => {
  assert.equal(parseIcyMetadata("StreamTitle='Daft Punk - One More Time';StreamUrl='';"), "Daft Punk - One More Time");
  assert.equal(parseIcyMetadata("StreamTitle='';"), undefined);

  const block = "StreamTitle='Artist - Track';";
  const padded = Buffer.alloc(Math.ceil(block.length / 16) * 16);
  padded.write(block);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(Buffer.alloc(16, 1)));
      controller.enqueue(new Uint8Array([padded.length / 16]));
      controller.enqueue(new Uint8Array(padded));
      controller.close();
    }
  });
  const fakeFetch = (async () =>
    new Response(stream, { headers: { "icy-metaint": "16", "icy-name": "Test FM", "icy-genre": "Pop" } })) as unknown as typeof fetch;
  assert.deepEqual(await readStreamInfo("http://radio.test/live", { fetchImpl: fakeFetch }), {
    station: "Test FM",
    genre: "Pop",
    bitrate: undefined,
    title: "Artist - Track"
  });

  const core = new FakeOutput("core");
  const states: any[] = [];
  const events = new EventBus();
  events.subscribe((event: JarvisEvent) => event.type === "media.state" && states.push(event.payload));
  const player = new MediaPlayer(events, { outputs: [core], readMetadata: async () => ({ title: "Now: Song" }) });
  await player.play([{ kind: "radio", title: "Test FM", source: "http://radio.test/live" }]);
  await tick();
  assert.equal(player.status().nowPlaying, "Now: Song");
  await player.close();
});

test("radio search filters, favourites and custom streams", async () => {
  const radio = new RadioIntegration("http://radio.test/json");
  const favourites = new RadioFavourites(database);
  const core = new FakeOutput("core");
  const player = new MediaPlayer(new EventBus(), { outputs: [core] });
  const library = new MusicLibrary(database, "");
  const plugin = createMusicPlugin({ player, library, radio, favourites });
  const tool = (name: string) => plugin.tools.find((item) => item.name === name)!;

  await withMockFetch(
    [
      {
        match: "/stations/search",
        respond: () => [{ stationuuid: "u1", name: " Jazz FM ", url: "http://a", url_resolved: "http://jazz.test/stream", tags: "jazz,smooth", countrycode: "CA", bitrate: 128 }]
      },
      { match: "/url/", respond: () => ({ ok: true }) }
    ],
    async (requests) => {
      const found = await radio.search({ countryCode: "ca", genre: "Jazz", limit: 5 });
      const url = new URL(requests[0].url);
      assert.equal(url.searchParams.get("countrycode"), "CA");
      assert.equal(url.searchParams.get("tag"), "jazz");
      assert.deepEqual(found[0].genres, ["jazz", "smooth"]);
      assert.equal(found[0].name, "Jazz FM");
      assert.equal(found[0].url, "http://jazz.test/stream");

      await tool("radio.play").execute({ station: "jazz" });
      assert.equal(core.plays.at(-1)!.title, "Jazz FM");
    }
  );

  await tool("radio.favourite.add").execute({ name: "My Stream", url: "https://stream.test/live.mp3", genres: [] });
  await assert.rejects(tool("radio.favourite.add").execute({ name: "Bad", url: "file:///etc/passwd", genres: [] }), /http or https/);
  await tool("radio.play").execute({ station: "my stream" });
  assert.equal(player.current()?.source, "https://stream.test/live.mp3");
  assert.equal(favourites.list().length, 1);
  await tool("radio.favourite.remove").execute({ station: "My Stream" });
  assert.equal(favourites.list().length, 0);
  plugin.tools.length && (await player.close());
});

/** A tiny MP3 file: an ID3v2.3 tag and a little audio-like padding. */
function mp3(tags: Record<string, string>): Buffer {
  const frames = Object.entries(tags).map(([id, value]) => {
    const body = Buffer.concat([Buffer.from([0]), Buffer.from(value, "latin1")]);
    const header = Buffer.alloc(10);
    header.write(id, 0, "latin1");
    header.writeUInt32BE(body.length, 4);
    return Buffer.concat([header, body]);
  });
  const content = Buffer.concat(frames);
  const size = content.length;
  const header = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]);
  return Buffer.concat([header, content, Buffer.alloc(64)]);
}

test("the music library indexes tags and keeps playlists", async () => {
  const root = path.join(temp, "music");
  fs.mkdirSync(path.join(root, "Album One"), { recursive: true });
  fs.writeFileSync(path.join(root, "Album One", "01.mp3"), mp3({ TIT2: "Opening", TPE1: "The Band", TALB: "Album One", TRCK: "1" }));
  fs.writeFileSync(path.join(root, "Album One", "02.mp3"), mp3({ TIT2: "Closing", TPE1: "The Band", TALB: "Album One", TRCK: "2" }));
  fs.writeFileSync(path.join(root, "loose song.flac"), Buffer.from("not really audio"));
  fs.writeFileSync(path.join(root, "notes.txt"), "ignored");

  const library = new MusicLibrary(database, root);
  const first = await library.scan();
  assert.equal(first.total, 3);
  assert.equal(first.added, 3);
  assert.equal((await library.scan()).added, 0, "unchanged files are not read again");

  const band = await library.tracks({ artist: "band" });
  assert.deepEqual(band.map((track) => track.title), ["Opening", "Closing"]);
  assert.deepEqual((await library.tracks({ query: "loose" })).map((track) => track.title), ["loose song"]);
  assert.deepEqual(await library.artists(), [{ name: "The Band", tracks: 2, albums: 1 }]);
  assert.equal((await library.albums())[0].name, "Album One");
  assert.deepEqual((await library.tracks({ query: "100%_" })), [], "LIKE wildcards are escaped");

  library.createPlaylist("Road Trip", band.map((track) => track.id));
  assert.throws(() => library.createPlaylist("road trip"), /already exists/);
  library.addToPlaylist("road trip", [band[0].id]);
  assert.deepEqual(library.playlist("Road Trip").tracks.map((track) => track.title), ["Opening", "Closing", "Opening"]);
  library.removeFromPlaylist("Road Trip", 1);
  assert.deepEqual(library.playlist("Road Trip").tracks.map((track) => track.title), ["Closing", "Opening"]);

  fs.rmSync(path.join(root, "Album One", "02.mp3"));
  const rescan = await library.scan();
  assert.equal(rescan.removed, 1);
  assert.deepEqual(library.playlist("Road Trip").tracks.map((track) => track.title), ["Opening"]);
  assert.equal(library.deletePlaylist("Road Trip"), true);
  assert.throws(() => library.playlist("Road Trip"), /No playlist/);
});

const RSS = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Google News</title><link>https://news.google.com</link>
<item><title>Storm hits the coast - CBC News</title><link>https://news.google.com/a1</link><pubDate>Fri, 18 Dec 2026 10:00:00 GMT</pubDate><source url="https://www.cbc.ca">CBC News</source></item>
<item><title>Coast hit by storm, thousands without power - Global News</title><link>https://news.google.com/a2</link><pubDate>Fri, 18 Dec 2026 11:00:00 GMT</pubDate><source url="https://globalnews.ca">Global News</source></item>
<item><title>Storm hits the coast &amp; leaves damage - Spam Daily</title><link>https://news.google.com/a3</link><pubDate>Fri, 18 Dec 2026 12:00:00 GMT</pubDate><source url="https://spam.example">Spam Daily</source></item>
<item><title><![CDATA[New phone launched]]></title><link>https://news.google.com/a4</link><pubDate>Fri, 18 Dec 2026 09:00:00 GMT</pubDate><source url="https://www.theverge.com">The Verge</source></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>The Verge</title>
<entry><title>Hands-on with the new phone</title><link rel="alternate" href="https://www.theverge.com/p/1"/><published>2026-12-18T08:00:00Z</published><summary>&lt;p&gt;We tried it.&lt;/p&gt;</summary></entry>
</feed>`;

test("news feeds are parsed, merged and cited", async () => {
  const items = parseFeed(RSS);
  assert.equal(items.length, 4);
  assert.equal(items[0].title, "Storm hits the coast");
  assert.equal(items[0].source, "CBC News");
  assert.equal(items[0].sourceUrl, "https://www.cbc.ca");
  assert.equal(items[3].title, "New phone launched");
  const atom = parseFeed(ATOM);
  assert.equal(atom[0].url, "https://www.theverge.com/p/1");
  assert.equal(atom[0].summary, "We tried it.");
  assert.equal(atom[0].source, "The Verge");

  assert.ok(sameStory("Storm hits the coast", "Storm hits the coast & leaves damage"));
  assert.ok(!sameStory("Storm hits the coast", "New phone launched"));
  const merged = dedupe(items);
  assert.equal(merged.length, 3);
  assert.deepEqual(merged[0].alsoReportedBy, ["Spam Daily"]);
  assert.match(citations(merged)[0], /^\[1\] CBC News: Storm hits the coast <https:\/\/news\.google\.com\/a1>$/);
  assert.match(spokenHeadlines("top", merged.slice(0, 1)), /^Here is the latest top headline\. From CBC News: Storm hits the coast\.$/);

  const news = new NewsService(database, { locale: "en-CA" });
  news.addSource({ kind: "blocked", domain: "spam.example" });
  news.addSource({ kind: "favourite", name: "The Verge", feedUrl: "https://www.theverge.com/rss/index.xml" });
  assert.ok(news.feedsFor("general").includes("https://www.theverge.com/rss/index.xml"), "favourite feeds join the headlines");
  assert.ok(news.feedsFor("general")[0].includes("gl=CA"));

  await withMockFetch(
    [
      { match: "news.google.com/rss/search", respond: () => new Response(RSS) },
      { match: "theverge.com", respond: () => new Response(ATOM) },
      { match: "news.google.com/rss", respond: () => new Response(RSS) },
      { match: "globalnews.ca", respond: () => new Response(RSS) },
      { match: "cbc.ca/webfeed", respond: () => new Response("nope", { status: 500 }) }
    ],
    async (requests) => {
      const general = await news.headlines("general", 10);
      assert.equal(general.stories[0].source, "The Verge", "favourite sources come first");
      assert.ok(!general.stories.some((story) => story.source === "Spam Daily"), "blocked sources are dropped");
      assert.ok(!general.stories.some((story) => story.alsoReportedBy.includes("Spam Daily")));
      assert.equal(general.failedFeeds.length, 1);

      news.addTopic("Weather", "storm warning");
      const custom = await news.headlines("weather", 5);
      assert.equal(custom.topic, "Weather");
      assert.equal(new URL(requests.at(-1)!.url).searchParams.get("q"), "storm warning when:7d");
    }
  );

  const fresh = news.unseen(merged);
  assert.equal(fresh.length, 3);
  news.markSeen(fresh.slice(0, 1));
  assert.deepEqual(news.unseen(merged).map((story) => story.title), ["Coast hit by storm, thousands without power", "New phone launched"].filter((title) => merged.some((story) => story.title === title)));
  assert.equal(news.removeSource("spam.example"), 1);
});

test("weather forecasts, alerts, saved places and units", async () => {
  assert.equal(compass(350), "N");
  assert.equal(compass(225), "SW");
  assert.equal(describeCode(63), "rain");

  const settings = new Settings(database);
  const places = new WeatherPlaces(database, settings);
  await assert.rejects(places.resolve({}), /no home location/);
  await places.save({ name: "Cottage", latitude: 45.4, longitude: -75.7, home: true });
  assert.equal((await places.resolve({})).name, "Cottage");
  assert.equal((await places.resolve({ location: "home" })).name, "Cottage");
  assert.deepEqual(places.setUnits({ temperature: "fahrenheit" }), { temperature: "fahrenheit", wind: "kmh", precipitation: "mm" });

  const hour = (offset: number) => new Date(Date.now() + offset * 3600_000).toISOString().slice(0, 13) + ":00";
  const times = Array.from({ length: 48 }, (_, i) => hour(i - 3));
  const weather = new WeatherIntegration();
  await withMockFetch(
    [
      {
        match: "api.open-meteo.com",
        respond: () => ({
          latitude: 45.4,
          longitude: -75.7,
          timezone: "America/Toronto",
          utc_offset_seconds: 0,
          hourly: {
            time: times,
            temperature_2m: times.map((_, i) => i),
            precipitation_probability: times.map(() => 40),
            wind_direction_10m: times.map(() => 90),
            weather_code: times.map(() => 3)
          },
          daily: {
            time: ["2026-12-19", "2026-12-20"],
            temperature_2m_max: [2, 4],
            temperature_2m_min: [-5, -3],
            precipitation_probability_max: [80, 10],
            sunrise: ["2026-12-19T07:40", "2026-12-20T07:41"],
            sunset: ["2026-12-19T16:22", "2026-12-20T16:23"],
            weather_code: [71, 0]
          }
        })
      },
      {
        match: "api.weather.gc.ca",
        respond: () => ({
          features: [
            { properties: { alert_code: "SFW", alert_name_en: "snowfall warning", status_en: "active", alert_text_en: "15 cm", feature_name_en: "Ottawa" } },
            { properties: { alert_code: "SFW", alert_name_en: "snowfall warning", status_en: "active", alert_text_en: "15 cm", feature_name_en: "Ottawa North" } },
            { properties: { alert_code: "WW", alert_name_en: "wind warning", status_en: "ended", alert_text_en: "over" } }
          ]
        })
      },
      { match: "api.weather.gov", respond: () => new Response("outside the US", { status: 404 }) }
    ],
    async (requests) => {
      const forecast = await weather.forecast(45.4, -75.7, { hours: 6, days: 2, units: places.units() });
      assert.equal(forecast.hourly.length, 6);
      assert.equal(forecast.hourly[0].time, hour(0), "starts at the current hour");
      assert.equal(forecast.hourly[0].rainChance, 40);
      assert.equal(forecast.hourly[0].windDirection, "E");
      assert.equal(forecast.daily[0].sunrise, "2026-12-19T07:40");
      assert.equal(forecast.daily[0].conditions, "light snow");
      assert.equal(forecast.units.temperature, "°F");
      assert.match(requests[0].url, /temperature_unit=fahrenheit/);

      const alerts = await weather.alerts(45.4, -75.7);
      assert.deepEqual(alerts.alerts.map((alert) => alert.title), ["snowfall warning"], "ended and duplicate alerts are dropped");
      assert.deepEqual(alerts.errors, []);
    }
  );
});

test("GitHub: commits several files at once and trims build logs", async () => {
  const github = new GithubIntegration(() => "token");
  const routes = [
    { method: "GET", match: /\/repos\/me\/app$/, respond: () => ({ default_branch: "main" }) },
    { method: "GET", match: "/git/ref/heads/main", respond: () => ({ object: { sha: "parent" } }) },
    { method: "GET", match: "/git/commits/parent", respond: () => ({ tree: { sha: "base-tree" } }) },
    { method: "POST", match: "/git/blobs", respond: () => ({ sha: "blob-sha" }) },
    { method: "POST", match: "/git/trees", respond: () => ({ sha: "new-tree" }) },
    { method: "POST", match: "/git/commits", respond: () => ({ sha: "new-commit", html_url: "https://github.com/me/app/commit/new-commit" }) },
    { method: "PATCH", match: "/git/refs/heads/main", respond: () => ({}) }
  ];
  await withMockFetch(routes, async (requests) => {
    const result = await github.commitFiles("me", "app", {
      message: "Update docs",
      files: [
        { path: "README.md", content: "# Hello" },
        { path: "logo.png", content: "iVBORw0KGgo=", encoding: "base64" },
        { path: "old.txt", delete: true }
      ]
    });
    assert.equal(result.sha, "new-commit");
    const tree = requests.find((request) => request.url.endsWith("/git/trees"))!.json();
    assert.equal(tree.base_tree, "base-tree");
    assert.deepEqual(tree.tree, [
      { path: "README.md", mode: "100644", type: "blob", content: "# Hello" },
      { path: "logo.png", mode: "100644", type: "blob", sha: "blob-sha" },
      { path: "old.txt", mode: "100644", type: "blob", sha: null }
    ]);
    assert.deepEqual(requests.find((request) => request.method === "PATCH")!.json(), { sha: "new-commit" });
    assert.equal(requests[0].headers.authorization, "Bearer token");
  });
  await assert.rejects(github.commitFiles("me", "app", { message: "x", files: [{ path: "../escape", content: "" }] }), /Invalid path/);
  await assert.rejects(github.repo("me", "app/../../user"), /Invalid repository/);

  const log = ["2026-12-19T10:00:00.0000000Z step 1", "2026-12-19T10:00:01.0000000Z ##[error]Tests failed", "2026-12-19T10:00:02.0000000Z done"].join("\n");
  assert.deepEqual(summarizeLog(log, 2), { totalLines: 3, errors: ["##[error]Tests failed"], tail: "##[error]Tests failed\ndone" });

  await withMockFetch(
    [
      { match: "/actions/runs/7/jobs", respond: () => ({ jobs: [{ id: 1, name: "lint", conclusion: "success", steps: [] }, { id: 2, name: "test", conclusion: "failure", steps: [{ name: "npm test", conclusion: "failure" }] }] }) },
      { match: "/actions/jobs/2/logs", respond: () => new Response(log) },
      { method: "POST", match: "/actions/runs/7/rerun-failed-jobs", respond: () => new Response(null, { status: 201 }) }
    ],
    async () => {
      const logs = await github.buildLogs("me", "app", 7);
      assert.deepEqual(logs.jobs.map((job) => job.name), ["test"], "only failed jobs");
      assert.deepEqual(logs.jobs[0].failedSteps, ["npm test"]);
      assert.deepEqual(await github.rerun("me", "app", 7), { ok: true, runId: 7, failedOnly: true });
    }
  );
});

test("Docker hosts, Windows helpers and parsers", () => {
  const aliases = { nas: "ssh://me@nas" };
  assert.deepEqual(dockerTarget(undefined, aliases), []);
  assert.deepEqual(dockerTarget("nas", aliases), ["-H", "ssh://me@nas"]);
  assert.deepEqual(dockerTarget("tcp://10.0.0.5:2375", aliases), ["-H", "tcp://10.0.0.5:2375"]);
  assert.deepEqual(dockerTarget("context:prod", aliases), ["--context", "prod"]);
  assert.throws(() => dockerTarget("--help", aliases), /Unknown Docker host/);
  assert.throws(() => dockerTarget("context:--x", aliases), /Invalid docker context/);

  assert.equal(
    startupCommand("C:\\Jarvis O'Neil", "C:\\node\\node.exe", ["dist/index.js"]),
    `powershell.exe -NoProfile -WindowStyle Hidden -Command "Set-Location -LiteralPath 'C:\\Jarvis O''Neil'; & 'C:\\node\\node.exe' 'dist/index.js'"`
  );

  const networks = parseNetworks(`
Interface name : WiFi
There are 2 networks currently visible.

SSID 1 : Home Net
    Network type            : Infrastructure
    Authentication          : WPA2-Personal
    BSSID 1                 : aa:bb:cc:dd:ee:ff
         Signal             : 54%
         Channel            : 6
    BSSID 2                 : aa:bb:cc:dd:ee:00
         Signal             : 91%
         Channel            : 36

SSID 2 : Cafe
    Authentication          : Open
    BSSID 1                 : 11:22:33:44:55:66
         Signal             : 30%
         Channel            : 11
`);
  assert.deepEqual(networks.map((network) => [network.ssid, network.signal, network.accessPoints]), [["Home Net", 91, 2], ["Cafe", 30, 1]]);
  assert.deepEqual(parseKeyValues("    Name                   : WiFi\n    State                  : connected\n    SSID                   : Home Net"), { name: "WiFi", state: "connected", ssid: "Home Net" });
});

test("cmd commands run untouched on Windows", { skip: process.platform !== "win32" }, async () => {
  const { shellPlugin } = await import("../src/plugins/shell-plugin.js");
  const exec = shellPlugin.tools.find((tool) => tool.name === "system.shell.exec")!;
  const result = (await exec.execute({ command: 'echo "a b" & echo %OS%', shell: "cmd" })) as { code: number; stdout: string };
  assert.equal(result.code, 0);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/).map((line) => line.trim()), ['"a b"', "Windows_NT"]);
});

test("OmniRoute search: request, result shapes and fallback to SearXNG", async () => {
  const { OmniRouteSearch, parseOmniRouteResults } = await import("../src/integrations/omniroute-search.js");
  const { SearxngIntegration } = await import("../src/integrations/searxng.js");
  const { WebSearch } = await import("../src/integrations/web-search.js");

  assert.deepEqual(parseOmniRouteResults({ results: [{ title: "A", url: "https://a.test", content: "x" }] }, "p").map((r) => r.url), ["https://a.test"]);
  assert.deepEqual(parseOmniRouteResults({ data: [{ name: "B", link: "https://b.test", snippet: "y" }] }, "p")[0], {
    title: "B", url: "https://b.test", content: "y", engine: "p", score: undefined, publishedDate: undefined, img_src: undefined, thumbnail_src: undefined
  });
  assert.throws(() => parseOmniRouteResults({ error: { message: "quota exceeded" } }, "p"), /OmniRoute: quota exceeded/);
  assert.throws(() => parseOmniRouteResults({ answer: "hi" }, "p"), /unexpected format \(fields: answer\)/);

  let key = "";
  const omni = new OmniRouteSearch({ url: "https://omni.test/", apiKey: () => key, provider: "searxng-search" });
  const searx = new SearxngIntegration("https://searx.test");
  assert.equal(omni.configured, false, "needs a key");
  key = "secret";

  await withMockFetch(
    [
      { method: "POST", match: "https://omni.test/v1/search", respond: () => ({ results: [{ title: "Omni", url: "https://omni.result" }] }) },
      { match: "searx.test/search", respond: () => ({ results: [{ title: "Searx", url: "https://searx.result" }] }) }
    ],
    async (requests) => {
      const web = new WebSearch([omni, searx]);
      assert.equal((await web.search("What is OmniRoute?", { limit: 5 }))[0].title, "Omni");
      assert.equal(requests[0].headers.authorization, "Bearer secret");
      assert.deepEqual(requests[0].json(), { query: "What is OmniRoute?", max_results: 5, provider: "searxng-search" });
      assert.equal((await web.search("storm", { categories: "news" }))[0].title, "Searx", "category searches prefer SearXNG");
    }
  );

  for (const [url, expected] of [["https://omni.test/v1", "https://omni.test/v1/search"], ["https://omni.test/api/v1/search", "https://omni.test/api/v1/search"]]) {
    await withMockFetch([{ match: expected, respond: () => ({ results: [] }) }], async (requests) => {
      await new OmniRouteSearch({ url, apiKey: () => "k", provider: "p" }).search("q");
      assert.equal(requests[0].url, expected);
    });
  }

  await withMockFetch(
    [
      { match: "omni.test", respond: () => Response.json({ error: { code: "AUTH_002", message: "Authentication required" } }, { status: 401 }) },
      { match: "searx.test/search", respond: () => ({ results: [{ title: "Searx", url: "https://searx.result" }] }) }
    ],
    async () => {
      assert.equal((await new WebSearch([omni, searx]).search("q"))[0].title, "Searx", "SearXNG takes over when OmniRoute fails");
      await assert.rejects(new WebSearch([omni]).search("q"), /omniroute: OmniRoute HTTP 401: Authentication required/);
    }
  );
  await assert.rejects(new WebSearch([new SearxngIntegration("")]).search("q"), /No web search is configured/);
});

test("OmniRoute REST endpoints save media and guard raw paths", async () => {
  const { OmniRouteClient, omniRouteRoot } = await import("../src/integrations/omniroute.js");
  const { resolveAiSettings } = await import("../src/ai/settings.js");
  const fs = await import("node:fs/promises");

  assert.equal(omniRouteRoot("https://omni.test/v1/search"), "https://omni.test");
  assert.equal(omniRouteRoot("https://omni.test/api/v1/"), "https://omni.test");
  assert.throws(() => resolveAiSettings({ provider: "omniroute", baseUrl: "https://omni.test/v1", apiKey: "k" }), /needs a model/);

  const omni = new OmniRouteClient({ url: "https://omni.test/v1", apiKey: () => "secret" });
  await withMockFetch(
    [
      { method: "GET", match: "https://omni.test/v1/models", respond: () => ({ data: [{ id: "openai/gpt-image-1", owned_by: "openai" }, { id: "tts-1" }] }) },
      { method: "POST", match: "/v1/images/generations", respond: () => ({ data: [{ b64_json: Buffer.from("png-bytes").toString("base64"), revised_prompt: "a cat" }] }) },
      { method: "POST", match: "/v1/audio/speech", respond: () => new Response(Buffer.from("mp3-bytes"), { headers: { "content-type": "audio/mpeg" } }) },
      { method: "POST", match: "/v1/videos/generations", respond: () => ({ id: "job-1", status: "queued" }) },
      { method: "GET", match: "/v1/batches", respond: () => ({ data: [] }) }
    ],
    async (requests) => {
      assert.deepEqual((await omni.models("image")).map((m) => m.id), ["openai/gpt-image-1"]);
      assert.equal(requests[0].headers.authorization, "Bearer secret");

      const image = await omni.generateImage({ model: "openai/gpt-image-1", prompt: "cat" });
      assert.equal(image.files[0].revisedPrompt, "a cat");
      assert.match(image.files[0].path, /^omniroute\/images\/.+\.png$/);
      assert.equal(await fs.readFile(path.join(process.env.JARVIS_FILES_ROOT!, image.files[0].path), "utf8"), "png-bytes");

      const speech = await omni.speech({ model: "tts-1", input: "hello" });
      assert.match(speech.files[0].path, /^omniroute\/speech\/.+\.mp3$/);

      assert.deepEqual(await omni.generate("video", { model: "v", prompt: "p" }), { files: [], response: { id: "job-1", status: "queued" } });
      assert.deepEqual(await omni.raw("GET", "/v1/batches"), { data: [] });
    }
  );
  await assert.rejects(omni.raw("GET", "/v1/../admin"), /must start with \/v1\//);
  await assert.rejects(omni.raw("GET", "https://evil.test/v1/x"), /must start with \/v1\//);
  await assert.rejects(new OmniRouteClient({ url: "https://omni.test", apiKey: () => "" }).models(), /OMNIROUTE_API_KEY/);
});
