import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseChord } from "../src/computer/win-helper.js";
import { GameAssistant, gameKey, normalisePhrase, parseStarCitizenInput, parseStarCitizenKeymap, similarity } from "../src/games/game-assistant.js";
import { checkFile, protectedPath, scanSizes, secretsIn, StorageCleaner } from "../src/computer/storage.js";
import { detectProject, DevWorkspace, parseErrors } from "../src/computer/dev-tools.js";
import { findText } from "../src/plugins/computer-use-plugin.js";
import { eventMeaning, parseLhm, sensorNumber } from "../src/plugins/hardware-plugin.js";

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `jarvis-${name}-`));

function fakeDesk(foreground = "StarCitizen") {
  const calls: Array<{ cmd: string; args: any }> = [];
  return {
    calls,
    desk: {
      supported: true,
      async call(cmd: string, args: any = {}) {
        calls.push({ cmd, args });
        if (cmd === "foreground") return { title: "Star Citizen", pid: 1, process: foreground };
        return {};
      },
      stop() {}
    } as any
  };
}

function memorySettings() {
  // Real keybind files on this PC are ignored: tests use the packs' default keys.
  const values = new Map<string, unknown>([["games.star-citizen.keymap", "none"]]);
  return { get: <T>(key: string, fallback: T) => (values.has(key) ? (values.get(key) as T) : fallback), set: (key: string, value: unknown) => void values.set(key, value) };
}

const builtIn = path.resolve("games");

test("key names from CachePilot packs and Star Citizen binds map to hardware keys", () => {
  assert.equal(gameKey("leftalt"), "lalt");
  assert.equal(gameKey("num5"), "numpad5");
  assert.equal(gameKey("multiply"), "numpad*");
  assert.deepEqual(parseStarCitizenInput("kb1_lalt+n"), { type: "hotkey", keys: ["lalt", "n"] });
  assert.deepEqual(parseStarCitizenInput("kb1_np_add"), { type: "key", key: "numpadplus" });
  assert.deepEqual(parseStarCitizenInput("mo1_mwheel_up") ?? parseStarCitizenInput("mo1_wheel_up"), { type: "scroll", direction: "up", amount: 3 });
  assert.equal(parseStarCitizenInput("js1_button3"), null);
  assert.equal(parseStarCitizenInput(" "), null);
  assert.deepEqual(parseChord("ctrl+numpad+"), [[0x1d, false], [0x4e, false]]);
  assert.throws(() => parseChord("hyper+q"));
});

test("Star Citizen keybind files override the default keys", () => {
  const xml = `<ActionMaps><ActionProfiles profileName="default"><actionmap name="spaceship_general">
    <action name="v_atc_request_landing"><rebind input="kb1_lalt+l"/></action>
    <action name="v_toggle_landing_system"><rebind input="js1_button5"/></action>
  </actionmap></ActionProfiles></ActionMaps>`;
  const binds = parseStarCitizenKeymap(xml);
  assert.deepEqual(binds.get("v_atc_request_landing"), { type: "hotkey", keys: ["lalt", "l"] });
  assert.equal(binds.has("v_toggle_landing_system"), false);
});

test("phrases match exactly, closely, or inside a longer sentence", async () => {
  assert.equal(normalisePhrase("Hey Jarvis, request landing please!"), "request landing");
  assert.ok(similarity("request landin", "request landing") > 0.9);
  const { desk } = fakeDesk();
  const games = new GameAssistant({ builtInFolder: builtIn, userFolder: tmp("games"), desk, settings: memorySettings() });
  const sc = (await games.activeGame("star-citizen"))!;
  assert.ok(sc, "Star Citizen is bundled");
  assert.equal(games.match(sc, "request landing")?.phrase, "request landing");
  assert.equal(games.match(sc, "Jarvis, hail landing")?.phrase, "request landing");
  assert.equal(games.match(sc, "requst landing")?.phrase, "request landing");
  assert.equal(games.match(sc, "could you request landing for us")?.phrase, "request landing");
  assert.equal(games.match(sc, "what's the weather tomorrow"), null);
});

test("a game command presses its keys only while the game has the focus", async () => {
  const focused = fakeDesk();
  const games = new GameAssistant({ builtInFolder: builtIn, userFolder: tmp("games"), desk: focused.desk, settings: memorySettings(), cooldownMs: 0 });
  const result = await games.run("request landing", { gameId: "star-citizen" });
  assert.equal(result?.ok, true);
  assert.equal(result?.pressed, "lalt+n");
  assert.deepEqual(focused.calls.filter((c) => c.cmd === "key" && c.args.down).map((c) => c.args.scan), [0x38, 0x31]);
  assert.equal(focused.calls.filter((c) => c.cmd === "key" && !c.args.down).length, 2, "every key is released");

  const other = fakeDesk("Code");
  const blocked = new GameAssistant({ builtInFolder: builtIn, userFolder: tmp("games"), desk: other.desk, settings: memorySettings() });
  const refused = await blocked.run("request landing", { gameId: "star-citizen" });
  assert.equal(refused?.ok, false);
  assert.equal(refused?.error, "focus");
  assert.equal(other.calls.filter((c) => c.cmd === "key").length, 0);
});

test("profiles, confirm codes and custom commands", async () => {
  const { desk, calls } = fakeDesk();
  const user = tmp("games");
  const games = new GameAssistant({ builtInFolder: builtIn, userFolder: user, desk, settings: memorySettings(), cooldownMs: 0 });
  const sc = (await games.activeGame("star-citizen"))!;
  assert.equal(games.profileOf(sc), "ship");
  await games.run("fps mode", { gameId: "star-citizen" });
  assert.equal(games.profileOf(sc), "fps");
  assert.equal(games.match(sc, "request landing"), null, "ship commands are off on foot");
  await games.run("ship mode", { gameId: "star-citizen" });

  const ask = await games.run("self destruct", { gameId: "star-citizen" });
  const code = ask!.reply.match(/code ([\d ]+)/)![1].replace(/ /g, "");
  assert.equal(calls.filter((c) => c.cmd === "key").length, 0, "nothing pressed before the code");
  const wrong = await games.run(code === "0000" ? "1 1 1 1" : "0 0 0 0", { gameId: "star-citizen" });
  assert.match(wrong!.reply, /rejected/i);

  games.saveCommand(sc, "open the doors", { type: "key", key: "k" }, ["Doors opening."]);
  assert.ok(fs.existsSync(path.join(user, "star-citizen", "commands", "custom.json")));
  const custom = await games.run("open the doors", { gameId: "star-citizen" });
  assert.equal(custom?.reply, "Doors opening.");
  assert.equal(custom?.pressed, "k");
  assert.equal(games.removeCommand(sc, "open the doors"), true);
});

test("cleanup never touches protected types, places or files holding secrets", async () => {
  const dir = tmp("clean");
  assert.ok(protectedPath(path.join(dir, "notes.txt")));
  assert.ok(protectedPath(path.join(dir, "wallet.dat")));
  assert.ok(protectedPath("C:\\Users\\me\\Documents\\cache.tmp"));
  assert.ok(protectedPath("C:\\Users\\me\\.ssh\\id_ed25519"));
  assert.equal(protectedPath(path.join(dir, "f_00001")), undefined);
  assert.equal(protectedPath("C:\\Users\\me\\AppData\\Local\\Microsoft\\Windows\\Explorer\\thumbcache_256.db"), undefined);

  const secret = path.join(dir, "setup.log");
  fs.writeFileSync(secret, "installing...\nadmin password = hunter2hunter\n");
  assert.equal(await secretsIn(secret), "password");
  assert.equal((await checkFile(secret)).safe, false);
  const key = path.join(dir, "tmp4411");
  fs.writeFileSync(key, "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n");
  assert.equal((await checkFile(key)).safe, false);
  const junk = path.join(dir, "f_00042");
  fs.writeFileSync(junk, Buffer.alloc(4096, 7));
  assert.equal((await checkFile(junk)).safe, true);
});

test("a cleanup plan removes only checked junk, and keeps what changed or holds secrets", async () => {
  const temp = tmp("tempdir");
  const old = Date.now() / 1000 - 10 * 86400;
  const files = {
    junk: path.join(temp, "a.tmp"),
    note: path.join(temp, "keep.txt"),
    secret: path.join(temp, "install.log"),
    changed: path.join(temp, "b.tmp")
  };
  fs.writeFileSync(files.junk, "x".repeat(1000));
  fs.writeFileSync(files.note, "my notes");
  fs.writeFileSync(files.secret, "api_key = sk-abcdefghijklmnopqrstuvwxyz123456");
  fs.writeFileSync(files.changed, "y".repeat(500));
  for (const f of Object.values(files)) fs.utimesSync(f, old, old);
  const before = process.env.TEMP;
  process.env.TEMP = temp;
  try {
    const cleaner = new StorageCleaner();
    const plan = await cleaner.plan({ categories: ["temp"], seconds: 20 });
    const planned = plan.files.get("temp")!.map((f) => f.path);
    assert.ok(planned.includes(files.junk));
    assert.ok(!planned.includes(files.note), ".txt is never planned");
    assert.ok(!planned.includes(files.secret), "a file with a key in it is never planned");
    fs.writeFileSync(files.changed, "changed after the plan");
    const result = await cleaner.apply(plan.id);
    assert.equal(fs.existsSync(files.junk), false);
    assert.equal(fs.existsSync(files.note), true);
    assert.equal(fs.existsSync(files.secret), true);
    assert.equal(fs.existsSync(files.changed), true, "changed since the plan: kept");
    assert.equal(result.results[0].skipped["changed since the plan"], 1);
    await assert.rejects(cleaner.apply(plan.id), /expired/);
  } finally {
    process.env.TEMP = before;
  }
});

test("size scans add files up into their folders", async () => {
  const root = tmp("scan");
  fs.mkdirSync(path.join(root, "big", "inner"), { recursive: true });
  fs.writeFileSync(path.join(root, "big", "inner", "x.bin"), Buffer.alloc(50_000));
  fs.writeFileSync(path.join(root, "small.bin"), Buffer.alloc(10));
  const scan = await scanSizes(root, { seconds: 10 });
  assert.equal(scan.scannedFiles, 2);
  assert.equal(scan.folders[0].path, path.join(root, "big"));
  assert.equal(scan.folders[0].bytes, 50_000);
  assert.equal(scan.files[0].bytes, 50_000);
});

test("build errors are read from compiler output", () => {
  const errors = parseErrors(
    [
      "src/app.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.",
      "C:\\p\\Foo.cs(10,4): error CS1002: ; expected [C:\\p\\Foo.csproj]",
      "  error - The method 'x' isn't defined - lib/main.dart:7:3 - undefined_method",
      "error[E0308]: mismatched types",
      "  --> src/main.rs:4:5",
      "main.go:9:2: undefined: foo",
      '  File "app.py", line 3, in <module>',
      "NameError: name 'y' is not defined"
    ].join("\n")
  );
  const at = errors.map((e) => `${path.basename(e.file)}:${e.line}`);
  assert.deepEqual(at.sort(), ["Foo.cs:10", "app.py:3", "app.ts:12", "main.dart:7", "main.go:9", "main.rs:4"].sort());
  assert.equal(errors.find((e) => e.file.endsWith("app.ts"))?.code, "TS2322");
});

test("projects are detected, and edits stay inside the project folders with a backup", async () => {
  const root = tmp("dev");
  const project = path.join(root, "app");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ scripts: { build: "tsc", test: "node --test" } }));
  fs.writeFileSync(path.join(project, "index.js"), "const a = 1;\r\nconsole.log(a);\r\n");
  assert.equal(detectProject(project).commands.build, "npm run build");
  const dev = new DevWorkspace([root], path.join(root, "..", path.basename(root) + "-backups"), {} as any, () => false);
  assert.equal((await dev.projects())[0].name, "app");
  const edit = await dev.edit("app/index.js", { oldText: "const a = 1;\nconsole", newText: "const a = 2;\nconsole" });
  assert.ok(edit.backup && fs.existsSync(edit.backup));
  assert.equal(fs.readFileSync(path.join(project, "index.js"), "utf8"), "const a = 2;\r\nconsole.log(a);\r\n");
  assert.throws(() => dev.resolve(path.join(os.tmpdir(), "elsewhere.txt")), /not inside/);
  assert.throws(() => dev.resolve("../../etc/passwd"), /not inside/);
});

test("screen text lookup and hardware sensor parsing", () => {
  const lines = [{ text: "File", x: 0, y: 0, x2: 10, y2: 10 }, { text: "Save as", x: 20, y: 0, x2: 50, y2: 10 }, { text: "Save", x: 60, y: 0, x2: 80, y2: 10 }];
  assert.equal(findText(lines, "save")?.x, 60, "an exact match wins");
  assert.equal(findText(lines, "save as")?.x, 20);
  assert.equal(sensorNumber("45,5 °C"), 45.5);
  assert.equal(sensorNumber("1.234 RPM"), 1234);
  assert.equal(sensorNumber("00:15:23"), null);
  const sensors = parseLhm({
    Text: "Sensor",
    Children: [{ Text: "PC", Children: [{ Text: "AMD Ryzen 7", HardwareId: "/amdcpu/0", Children: [{ Text: "Temperatures", Children: [{ Text: "Core (Tctl)", SensorId: "/amdcpu/0/temperature/2", Value: "61.3 °C", Min: "40.0 °C", Max: "80.1 °C" }] }] }] }]
  });
  assert.equal(sensors.length, 1);
  assert.equal(sensors[0].family, "CPU");
  assert.equal(sensors[0].type, "temperature");
  assert.equal(sensors[0].value, 61.3);
});

test("event IDs are named by their source", () => {
  assert.equal(eventMeaning(153, "nvlddmkm"), "Graphics driver error");
  assert.equal(eventMeaning(153, "disk"), "Disk I/O retried");
  assert.equal(eventMeaning(55, "Ntfs"), "File system corruption");
  assert.equal(eventMeaning(1002, "Microsoft-Windows-Winlogon"), "Windows shell (Explorer) restarted");
  assert.equal(eventMeaning(41, "Microsoft-Windows-Kernel-Power"), "Unexpected restart or power loss (Kernel-Power)");
});

test("VRChat events are mapped with a link to the group calendar", async () => {
  const { mapEvent } = await import("../src/integrations/vrchat.js");
  const e = mapEvent({ id: "cal_1", title: "Dance night", startsAt: new Date("2027-01-02T20:00:00Z"), endsAt: new Date("2027-01-02T22:00:00Z"), ownerId: "grp_9", ownerName: "Dancers", category: "music", accessType: "public", interestedUserCount: 12, description: "x" });
  assert.equal(e.startsAt, "2027-01-02T20:00:00.000Z");
  assert.equal(e.group, "Dancers");
  assert.equal(e.url, "https://vrchat.com/home/group/grp_9/calendar/cal_1");
});

test("mail accounts keep passwords in the vault and use provider presets", async () => {
  const { MailAccounts } = await import("../src/integrations/mail-accounts.js");
  const vault = new Map<string, string>();
  const settings = memorySettings();
  const mail = new MailAccounts(settings, { get: (k) => vault.get(k), set: (k, v) => void vault.set(k, v), delete: (k) => void vault.delete(k) });
  const account = mail.save({ provider: "gmail", email: "someone@example.com", label: "Personal", password: "app-pass" } as any);
  assert.equal(account.imap?.host, "imap.gmail.com");
  assert.equal(account.smtp?.port, 465);
  assert.equal(vault.get("mail.someone-example-com.password"), "app-pass");
  assert.equal(JSON.stringify(settings.get("mail.accounts", [])).includes("app-pass"), false, "no password in settings");
  assert.equal((mail.publicList()[0] as any).hasPassword, true);
  assert.throws(() => mail.save({ provider: "custom", email: "x@y.z", password: "p" } as any), /server/);
  assert.throws(() => mail.save({ provider: "yahoo", email: "new@y.z" } as any), /password/);
  mail.save({ provider: "gmail", email: "someone@example.com", label: "Renamed" } as any);
  assert.equal(mail.get("someone@example.com").label, "Renamed", "an edit without a password keeps the saved one");
  mail.remove("Renamed");
  assert.equal(vault.size, 0);
});

test("Windows system folders and credential stores are never read", { skip: process.platform !== "win32" }, async () => {
  const { isSystemPath, inspectPath } = await import("../src/computer/storage.js");
  for (const p of ["C:\\Windows", "C:\\Windows\\WinSxS\\x", "C:\\System Volume Information", "C:\\Recovery", "C:\\$Recycle.Bin\\S-1", "C:\\Users\\me\\AppData\\Roaming\\Microsoft\\Protect\\k", "C:\\Users\\me\\AppData\\Local\\Microsoft\\Credentials", "C:\\ProgramData\\Microsoft\\Crypto\\RSA"]) {
    assert.equal(isSystemPath(p), true, p);
  }
  for (const p of ["C:\\Program Files\\App", "C:\\Program Files (x86)\\App", "C:\\ProgramData\\Docker", "C:\\Users\\me\\Downloads", "D:\\Windows Games"]) {
    assert.equal(isSystemPath(p), false, p);
  }
  await assert.rejects(scanSizes("C:\\Windows", { seconds: 2 }), /part of Windows/);
  assert.equal((await inspectPath("C:\\Windows\\System32")).kind, "system");
  assert.ok(protectedPath("C:\\Windows\\Temp\\x.tmp"));
});

test("junk finder knows leftovers on any drive and keeps database logs", async () => {
  const { classifyJunk, protectedPath } = await import("../src/computer/storage.js");
  const now = Date.now();
  const old = now - 120 * 86_400_000;
  const fresh = now - 2 * 86_400_000;
  assert.equal(classifyJunk("D:\\Games\\Foo\\crash.dmp", old, now), "crash dump");
  assert.equal(classifyJunk("D:\\Games\\Foo\\crash.dmp", fresh, now), undefined);
  assert.equal(classifyJunk("E:\\Tools\\App\\logs\\run.log", now - 40 * 86_400_000, now), "old log");
  assert.equal(classifyJunk("E:\\Tools\\App\\run.log", now - 40 * 86_400_000, now), undefined, "outside log folders logs need 90 days");
  assert.equal(classifyJunk("C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Local Storage\\leveldb\\000003.log", old, now), undefined);
  assert.equal(classifyJunk("C:\\Users\\me\\AppData\\Roaming\\App\\IndexedDB\\x\\LOG.old.log", old, now), undefined);
  assert.equal(classifyJunk("\\\\nas\\share\\FOUND.000\\FILE0001.CHK", fresh, now), "disk check fragment");
  assert.equal(classifyJunk("D:\\Work\\notes.txt", old, now), undefined);
  assert.equal(classifyJunk("D:\\x\\upload.tmp", old, now), "temp file");
  // Program Files is off limits unless a rule names a program's own logs; .txt only where a rule allows it.
  assert.ok(protectedPath("C:\\Program Files (x86)\\Steam\\logs\\content_log.txt"));
  assert.equal(protectedPath("C:\\Program Files (x86)\\Steam\\logs\\content_log.txt", { allowProgramFiles: true, allowExt: ["txt"] }), undefined);
  assert.ok(protectedPath("C:\\Program Files (x86)\\Steam\\logs\\content_log.txt", { allowProgramFiles: true }));
  assert.ok(protectedPath("C:\\Program Files\\WindowsApps\\x\\a.log", { allowProgramFiles: true }));
});

test("replies are made speakable and questions keep the microphone open", async () => {
  const { spokenText, asksQuestion } = await import("../src/voice/spoken.js");
  const names = Array.from({ length: 40 }, (_, i) => `- Friend${i}`).join("\n");
  const speech = spokenText(`Here's who's online on VRChat:\n\n**In a world (can join):**\n${names}`);
  assert.ok(!speech.includes("**") && !speech.includes("- "), speech);
  assert.match(speech, /Friend0, Friend1/);
  assert.match(speech, /and 34 more/);
  assert.match(speech, /full answer is on screen/);
  assert.equal(spokenText("See [BBC News](https://bbc.co.uk/news) for more."), "See BBC News for more.");
  assert.ok(asksQuestion("I can search the news. Which topic would you like? For example politics or sport."));
  assert.ok(asksQuestion("Would you like to know more about Bon Jovi."));
  assert.ok(!asksQuestion("Bon Jovi is still alive and touring."));
  assert.ok(!asksQuestion("Read more [here](https://news.google.com/rss/articles/x?oc=5)."));
});

test("Spicetify bridge pairs, accepts only this PC, and passes requests to Spotify", async () => {
  const { SpicetifyBridge } = await import("../src/integrations/spicetify.js");
  const vault = new Map<string, string>();
  const published: string[] = [];
  const bridge = new SpicetifyBridge({ get: (k) => vault.get(k), set: (k, v) => void vault.set(k, v) }, { publish: (t) => void published.push(t) }, "http://127.0.0.1:3000");
  const fake = () => {
    const handlers: Record<string, (data?: any) => void> = {};
    const sock = {
      readyState: 1, OPEN: 1, sent: [] as string[], closed: 0 as number,
      send(data: string) {
        this.sent.push(data);
        const command = JSON.parse(data);
        // Spotify's side: answers the play request.
        setTimeout(() => handlers.message?.(JSON.stringify({ type: "result", id: command.id, ok: true, played: { name: "Livin' on a Prayer", artists: ["Bon Jovi"], uri: "spotify:track:x" }, state: { playing: true, track: "Livin' on a Prayer", artists: ["Bon Jovi"] } })), 5);
      },
      close(code?: number) { this.closed = code ?? 1000; this.readyState = 3; handlers.close?.(); },
      on(event: string, listener: (data?: any) => void) { handlers[event] = listener; }
    };
    return sock;
  };
  const code = bridge.token();
  const wrong = fake();
  assert.equal(bridge.attach(wrong as any, "nope", "127.0.0.1"), false);
  assert.equal(wrong.closed, 4001);
  const remote = fake();
  assert.equal(bridge.attach(remote as any, code, "192.168.1.5"), false);
  assert.equal(remote.closed, 4003);
  await assert.rejects(bridge.call("state"), /not connected/);
  const good = fake();
  assert.equal(bridge.attach(good as any, code, "::1"), true);
  assert.ok(bridge.connected);
  const result = await bridge.call("play", { query: "livin on a prayer", kind: "track" });
  assert.equal(result.played.artists[0], "Bon Jovi");
  assert.equal(bridge.status().state?.track, "Livin' on a Prayer");
  assert.equal(JSON.parse(good.sent[0]).action, "play");
});

test("games Jarvis does not support yet are still recognised", async () => {
  const { otherGameFrom } = await import("../src/games/game-assistant.js");
  assert.equal(otherGameFrom({ process: "eldenring", title: "ELDEN RING", path: "D:\\SteamLibrary\\steamapps\\common\\ELDEN RING\\Game\\eldenring.exe" })?.name, "ELDEN RING");
  assert.equal(otherGameFrom({ process: "FiveM", title: "FiveM", path: "E:\\Games\\FiveMLegacy\\FiveM.exe" })?.name, "FiveM");
  assert.equal(otherGameFrom({ process: "steam", title: "Steam", path: "C:\\Program Files (x86)\\Steam\\steam.exe" }), null);
  assert.equal(otherGameFrom({ process: "Code", title: "VS Code", path: "C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" }), null);
});

test("mail errors say what to do", async () => {
  const { mailHelp } = await import("../src/integrations/mail-accounts.js");
  const zoho = { imap: { host: "imap.zoho.com", port: 993, secure: true }, smtp: { host: "smtp.zoho.com", port: 465, secure: true } };
  assert.match(mailHelp("You are yet to enable IMAP for your account. Please contact your administrator (Failure)", zoho), /Settings > Mail Accounts > IMAP/);
  assert.match(mailHelp("Application-specific password required", { imap: { host: "imap.gmail.com", port: 993, secure: true } }), /app password/);
  assert.equal(mailHelp("Connection timed out", zoho), "Connection timed out");
});

test("news requests are recognised so real stories are fetched", async () => {
  const { newsIntent, newsBrief } = await import("../src/agent/news-intent.js");
  const { findRegion } = await import("../src/integrations/news.js");
  assert.deepEqual(newsIntent("Can you search up, What's the United Kingdoms news."), { kind: "headlines", topic: "general", region: "gb" });
  assert.deepEqual(newsIntent("any sport news in the US?"), { kind: "headlines", topic: "sports", region: "us" });
  assert.deepEqual(newsIntent("Bon Jovi news"), { kind: "search", query: "Bon Jovi", region: undefined });
  assert.equal(newsIntent("turn the lights off"), null);
  const last = { region: "gb", label: "news for United Kingdom", stories: [], at: Date.now() };
  assert.deepEqual(newsIntent("I want to know about AI.", last), { kind: "search", query: "AI", region: "gb" });
  assert.deepEqual(newsIntent("Read them, please.", last), { kind: "again" });
  assert.equal(findRegion("uk")?.id, "gb");
  const brief = newsBrief("news for United Kingdom", [{ title: "Storm hits coast", source: "BBC News", url: "https://bbc.co.uk/x", publishedAt: null, summary: null }]);
  assert.match(brief, /1\. Storm hits coast \(BBC News\)/);
  assert.match(brief, /Do not invent/);
});

test("play requests go straight to Spotify", async () => {
  const { musicIntent } = await import("../src/agent/music-intent.js");
  assert.deepEqual(musicIntent("Play Skrillex Bangarang."), { query: "Skrillex Bangarang", kind: "track", queue: false });
  assert.deepEqual(musicIntent("Hey Jarvis, can you play Livin' on a Prayer by Bon Jovi please"), { query: "Livin' on a Prayer Bon Jovi", kind: "track", queue: false });
  assert.deepEqual(musicIntent("play my workout playlist"), { query: "workout", kind: "my-playlist", queue: false });
  assert.deepEqual(musicIntent("add Bangarang to the queue"), { query: "Bangarang", kind: "track", queue: true });
  assert.deepEqual(musicIntent("Q Unlimited Hyperlink by Cabario."), { query: "Unlimited Hyperlink Cabario", kind: "track", queue: true });
  assert.equal(musicIntent("play the next song"), null);
  const { playsPrevious } = await import("../src/agent/music-intent.js");
  assert.equal(musicIntent("play it immediately on spotify"), null);
  assert.deepEqual(playsPrevious("play it immediately on spotify"), { queue: false });
  assert.deepEqual(playsPrevious("queue it"), { queue: true });
  assert.equal(playsPrevious("play Bangarang"), null);
  assert.equal(musicIntent("play a youtube video"), null);
  assert.equal(musicIntent("turn the lights off"), null);
});

test("update check compares versions and picks this system's download", async () => {
  const { compareVersions, pickAsset, UpdateChecker } = await import("../src/updates/update-check.js");
  assert.equal(compareVersions("2.0.1", "2.0.0"), 1);
  assert.equal(compareVersions("v2.0.0", "2.0.0"), 0);
  assert.equal(compareVersions("2.0.0-rc.1", "2.0.0"), -1);
  assert.equal(compareVersions("2.10.0", "2.9.9"), 1);
  const assets = [
    { name: "NekoSune-Jarvis-2.0.1-Setup.exe", url: "https://example.test/setup", size: 1 },
    { name: "NekoSune-Jarvis-2.0.1-Windows-Portable.zip", url: "https://example.test/zip", size: 1 },
    { name: "NekoSune-Jarvis-2.0.1-Linux-x64.tar.gz", url: "https://example.test/linux", size: 1 }
  ];
  assert.equal(pickAsset(assets, "win32", "x64")?.url, "https://example.test/setup");
  assert.equal(pickAsset(assets, "linux", "x64")?.url, "https://example.test/linux");
  assert.equal(pickAsset(assets, "darwin", "arm64"), null);

  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return new Response(JSON.stringify({ tag_name: "v2.0.1", name: "NekoSune Jarvis v2.0.1", html_url: "https://example.test/release", assets: assets.map((a) => ({ name: a.name, browser_download_url: a.url, size: 1 })) }));
  }) as typeof fetch;
  const checker = new UpdateChecker({ repo: "x/y", current: "2.0.0", enabled: () => true, platform: "linux", arch: "x64", fetcher });
  const status = await checker.check();
  assert.equal(status.available, true);
  assert.equal(status.latest, "2.0.1");
  assert.equal(status.asset?.url, "https://example.test/linux");
  await checker.check();
  assert.equal(calls, 1, "the answer is cached");
  const off = new UpdateChecker({ repo: "x/y", current: "2.0.0", enabled: () => false, fetcher });
  assert.equal((await off.check()).enabled, false);
  assert.equal(calls, 1, "nothing is fetched when turned off");
});
