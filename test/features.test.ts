import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { AiProvider } from "../src/ai/types.js";

// Config is read at import time, so point it at a temporary folder first.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-features-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");
process.env.JARVIS_API_TOKEN = "";
process.env.JARVIS_MOCK_INTEGRATIONS = "home-assistant,mqtt";
process.env.SEARXNG_URL = "";
process.env.OMNIROUTE_URL = "";
process.env.SEARCH_FALLBACK = "duckduckgo";
process.env.QUIET_HOURS = "";
process.env.NOTIFY_READ_ALOUD = "off";
process.env.TTS_ORDER = "custom";
process.env.CUSTOM_TTS_URL = "";
fs.mkdirSync(path.join(temp, "workspace"), { recursive: true });

const { createServer } = await import("../src/server.js");
const { EventBus } = await import("../src/events/event-bus.js");
const { AlertService } = await import("../src/assistant/alerts.js");
const { evaluate, inTimeWindow, compare } = await import("../src/assistant/conditions.js");
const { compileActions } = await import("../src/assistant/routine-engine.js");
const { parseQuietHours, inQuietHours, shouldReadAloud, mayInterrupt } = await import("../src/assistant/notification-policy.js");
const { parseDuckDuckGo, DuckDuckGoSearch } = await import("../src/integrations/duckduckgo.js");
const { WebSearch } = await import("../src/integrations/web-search.js");
const { cite, createSearchPlugin } = await import("../src/plugins/search-plugin.js");
const { CustomTtsProvider, fillTemplate, speedFromRate, DEFAULT_TTS_BODY } = await import("../src/voice/custom-tts.js");
const { SpeechService } = await import("../src/voice/speech.js");
const { parseCsv, toCsv, htmlToText } = await import("../src/plugins/file-formats.js");
const { isReachable } = await import("../src/plugins/wol-plugin.js");
const { daysToRule } = await import("../src/plugins/assistant-plugin.js");
const { MockMqttIntegration } = await import("../src/integrations/mock.js");
const { MqttBridge } = await import("../src/integrations/mqtt-bridge.js");
const { withMockFetch } = await import("../src/testing/integration-harness.js");
type JarvisEvent = import("../src/events/event-bus.js").JarvisEvent;

const ai: AiProvider = {
  id: "fake",
  async chat(request) {
    const last = request.messages.at(-1)?.content ?? "";
    if (last.includes("Is it sunny?")) return { content: "Yes.", model: "fake", provider: "fake", toolCalls: [] };
    if (last.includes("Is it raining?")) return { content: "No", model: "fake", provider: "fake", toolCalls: [] };
    if (last.includes("using only these search results")) {
      return { content: "Jarvis is an assistant [1].", model: "fake", provider: "fake", toolCalls: [] };
    }
    return { content: "done", model: "fake", provider: "fake", toolCalls: [] };
  },
  async health() {
    return { ok: true };
  }
};

const app = await createServer(ai);
after(async () => {
  await app.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

async function post(url: string, payload: unknown) {
  const response = await app.inject({ method: "POST", url, payload: payload as object });
  return { status: response.statusCode, body: response.json() };
}

async function run(tool: string, input: object = {}) {
  const { status, body } = await post(`/api/v1/tools/${tool}/execute`, { input });
  assert.equal(status, 200, JSON.stringify(body));
  return body.result;
}

async function allow(capability: string) {
  const response = await app.inject({ method: "PATCH", url: `/api/v1/permissions/${capability}`, payload: { decision: "allow" } });
  assert.equal(response.statusCode, 200);
}

async function until(check: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const workspace = (name: string) => path.join(temp, "workspace", name);

// ------------------------------------------------------------------ conditions

test("conditions combine with all, any and not, and compare loosely", async () => {
  const sources = {
    tool: async (name: string) => {
      if (name === "home_assistant.state") return { state: "on", attributes: { brightness: 200 } };
      if (name === "system.cpu") return { load: 42 };
      throw new Error("Permission denied");
    },
    network: () => "online" as const,
    mqtt: (topic: string) => (topic === "home/door" ? '{"open":true,"battery":80}' : undefined),
    ask: async (question: string) => question.includes("yes")
  };
  const context = { event: { payload: { text: "Turn on the LIGHTS", count: "5" } } };

  assert.equal(await evaluate({ path: "event.payload.text", contains: "lights" }, context, sources), true);
  assert.equal(await evaluate({ path: "event.payload.count", gt: 4, lte: 5 }, context, sources), true);
  assert.equal(await evaluate({ path: "event.payload.count", equals: 5 }, context, sources), true);
  assert.equal(await evaluate({ path: "event.payload.missing", exists: false }, context, sources), true);
  assert.equal(await evaluate({ path: "event.payload.text", matches: "^turn (on|off)" }, context, sources), true);
  assert.equal(await evaluate({ entity: "light.desk", equals: true }, context, sources), true);
  assert.equal(await evaluate({ entity: "light.desk", attribute: "brightness", gte: 255 }, context, sources), false);
  assert.equal(await evaluate({ tool: "system.cpu", path: "load", lt: 50 }, context, sources), true);
  assert.equal(await evaluate({ tool: "files.secret", path: "x", exists: true }, context, sources), false, "a failing tool fails the condition");
  assert.equal(await evaluate({ mqtt: "home/door", path: "battery", gt: 50 }, context, sources), true);
  assert.equal(await evaluate({ mqtt: "home/none", exists: true }, context, sources), false);
  assert.equal(await evaluate({ network: "offline" }, context, sources), false);
  assert.equal(await evaluate({ ai: "say yes" }, context, sources), true);
  assert.equal(
    await evaluate(
      { all: [{ any: [{ network: "offline" }, { entity: "light.desk", equals: "on" }] }, { not: { ai: "no" } }] },
      context,
      sources
    ),
    true
  );
  assert.equal(compare("abc", { in: ["x", "abc"] }), true);
});

test("time windows work across midnight and by weekday", () => {
  const at = (hours: number, minutes: number, day = 1) => new Date(2026, 0, 4 + day, hours, minutes);
  assert.equal(inTimeWindow({ after: "22:00", before: "07:00" }, at(23, 30)), true);
  assert.equal(inTimeWindow({ after: "22:00", before: "07:00" }, at(6, 59)), true);
  assert.equal(inTimeWindow({ after: "22:00", before: "07:00" }, at(7, 0)), false);
  assert.equal(inTimeWindow({ after: "09:00", before: "17:00", days: [1, 2, 3, 4, 5] }, at(12, 0, 6)), false);
  assert.equal(inTimeWindow({ after: "09:00" }, at(12, 0)), true);
});

test("an if action compiles into branches and jumps", () => {
  const ops = compileActions([
    { type: "if", conditions: [], then: [{ type: "delay", ms: 1 }], else: [{ type: "delay", ms: 2 }] },
    { type: "delay", ms: 3 }
  ]);
  assert.deepEqual(ops.map((op) => op.type), ["branch", "delay", "jump", "delay", "delay"]);
  assert.equal((ops[0] as { to: number }).to, 3);
  assert.equal((ops[2] as { to: number }).to, 4);
});

// ------------------------------------------------------------------ routines

test("routines branch on results and device state, and keep a run log", async () => {
  const created = await post("/api/v1/routines", {
    name: "branchy",
    actions: [
      { type: "tool", tool: "assistant.list.add", input: { list: "routine-out", text: "a" } },
      {
        type: "if",
        conditions: [{ path: "last.text", equals: "a" }],
        then: [{ type: "tool", tool: "assistant.list.add", input: { list: "routine-out", text: "then" } }],
        else: [{ type: "tool", tool: "assistant.list.add", input: { list: "routine-out", text: "else" } }]
      },
      {
        type: "if",
        conditions: [{ not: { entity: "light.kitchen", equals: "on" } }],
        then: [{ type: "tool", tool: "assistant.list.add", input: { list: "routine-out", text: "kitchen off" } }],
        else: [{ type: "tool", tool: "assistant.list.add", input: { list: "routine-out", text: "kitchen on" } }]
      }
    ]
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.routine.id;
  const result = await post(`/api/v1/routines/${id}/run`, {});
  assert.equal(result.body.ok, true, JSON.stringify(result.body));

  const items = (await run("assistant.list.read", { list: "routine-out" })).items.map((item: { text: string }) => item.text);
  assert.deepEqual(items, ["a", "then", "kitchen on"]);

  const runs = (await app.inject({ url: `/api/v1/routines/${id}/runs` })).json().runs;
  assert.equal(runs[0].status, "completed");
  assert.equal(runs[0].trigger, "manual");
  assert.ok(Array.isArray(runs[0].results));

  const logs = await run("routines.logs", { name: "branchy" });
  assert.equal(logs[0].routine_id, id);
});

test("bad routines are refused with a clear error", async () => {
  const missing = await post("/api/v1/routines", { name: "nothing" });
  assert.equal(missing.status, 400);
  assert.match(missing.body.error, /actions/);
  const badCondition = await post("/api/v1/routines", {
    name: "bad",
    conditions: [{ time: { after: "25:00" } }],
    actions: [{ type: "delay", ms: 1 }]
  });
  assert.equal(badCondition.status, 400);
});

test("routines export, import (merge, add, replace) and delete", async () => {
  const exported = (await app.inject({ url: "/api/v1/routines/export" })).json();
  assert.equal(exported.format, "jarvis-routines");
  const branchy = exported.routines.find((routine: { name: string }) => routine.name === "branchy");
  assert.ok(branchy);

  const count = async () => (await app.inject({ url: "/api/v1/routines" })).json().routines.length;
  const before = await count();
  const merged = await post("/api/v1/routines/import", { routines: [{ ...branchy, enabled: false }] });
  assert.deepEqual([merged.body.created, merged.body.updated], [0, 1]);
  assert.equal(await count(), before);
  const added = await post("/api/v1/routines/import?mode=add", { routines: [branchy] });
  assert.equal(added.body.created, 1);
  assert.equal(await count(), before + 1);
  assert.equal((await post("/api/v1/routines/import?mode=wipe", { routines: [] })).status, 400);

  const rows = (await app.inject({ url: "/api/v1/routines" })).json().routines as Array<{ id: number; name: string }>;
  const copy = rows.filter((row) => row.name === "branchy").at(-1)!;
  assert.equal((await app.inject({ method: "DELETE", url: `/api/v1/routines/${copy.id}` })).statusCode, 200);
  assert.equal(await count(), before);
});

test("an event trigger respects its cooldown", async () => {
  const created = await post("/api/v1/routines", {
    name: "cool",
    trigger: { type: "event", event: "test.cooldown", cooldownSeconds: 60 },
    actions: [{ type: "tool", tool: "assistant.list.add", input: { list: "cooldown", text: "ran" } }]
  });
  const id = created.body.routine.id;
  // Events go through the voice announcement tool: easier to fire one through an action routine.
  const firer = await post("/api/v1/routines", {
    name: "firer",
    actions: [{ type: "event", event: "test.cooldown" }]
  });
  await post(`/api/v1/routines/${firer.body.routine.id}/run`, {});
  await until(async () => (await run("assistant.list.read", { list: "cooldown" })).items.length === 1);
  await post(`/api/v1/routines/${firer.body.routine.id}/run`, {});
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await run("assistant.list.read", { list: "cooldown" })).items.length, 1);
  await app.inject({ method: "DELETE", url: `/api/v1/routines/${id}` });
  await app.inject({ method: "DELETE", url: `/api/v1/routines/${firer.body.routine.id}` });
});

test("an AI condition asks the AI yes or no", async () => {
  const sunny = await post("/api/v1/routines", {
    name: "sunny",
    conditions: [{ ai: "Is it sunny?" }],
    actions: [{ type: "delay", ms: 1 }]
  });
  const rainy = await post("/api/v1/routines", {
    name: "rainy",
    conditions: [{ ai: "Is it raining?" }],
    actions: [{ type: "delay", ms: 1 }]
  });
  assert.equal((await post(`/api/v1/routines/${sunny.body.routine.id}/run`, {})).body.result.skipped, undefined);
  assert.equal((await post(`/api/v1/routines/${rainy.body.routine.id}/run`, {})).body.result.skipped, true);
  const runs = (await app.inject({ url: `/api/v1/routines/${rainy.body.routine.id}/runs` })).json().runs;
  assert.equal(runs[0].status, "skipped");
});

// ------------------------------------------------------------------ notes, lists, alarms, reminders

test("notes can be edited, tagged, pinned, searched and exported", async () => {
  const note = await run("assistant.note.create", { title: "Garden", body: "Water the **tomatoes**", tags: ["home"] });
  await run("assistant.note.create", { title: "Work", body: "Send report", tags: ["work"] });
  const updated = await run("assistant.note.update", { id: note.id, append: "- buy compost", addTags: ["Garden", "#home"], pinned: true });
  assert.equal(updated.body, "Water the **tomatoes**\n- buy compost");
  assert.deepEqual(JSON.parse(updated.tags), ["home", "Garden"]);
  assert.equal(updated.pinned, 1);

  assert.deepEqual((await run("assistant.note.search", { query: "compost" })).map((n: { title: string }) => n.title), ["Garden"]);
  assert.deepEqual((await run("assistant.note.search", { tag: "WORK" })).map((n: { title: string }) => n.title), ["Work"]);
  assert.equal((await run("assistant.note.list"))[0].title, "Garden", "pinned notes come first");

  const exported = await app.inject({ url: "/api/v1/notes/export?tag=garden" });
  assert.match(exported.headers["content-type"] as string, /markdown/);
  assert.match(exported.body, /## Garden \(pinned\)/);
  assert.match(exported.body, /\*\*tomatoes\*\*/);
  assert.doesNotMatch(exported.body, /Send report/);

  const patched = await app.inject({ method: "PATCH", url: `/api/v1/notes/${note.id}`, payload: { pinned: false, removeTags: ["garden"] } });
  assert.deepEqual(JSON.parse(patched.json().note.tags), ["home"]);
  assert.equal((await app.inject({ method: "PATCH", url: "/api/v1/notes/99999", payload: {} })).statusCode, 404);
});

test("list items can be removed, shared and read aloud", async () => {
  for (const item of ["Milk", "Eggs", "Bread"]) await run("assistant.list.add", { list: "shopping", text: item });
  assert.equal((await run("assistant.list.remove", { list: "shopping", text: "eggs" })).removed.text, "Eggs");
  assert.notEqual((await post("/api/v1/tools/assistant.list.remove/execute", { input: { list: "shopping", text: "caviar" } })).status, 200);

  const shared = await run("assistant.list.share", { list: "shopping", format: "markdown" });
  assert.equal(shared.text, "## shopping\n\n- [ ] Milk\n- [ ] Bread\n");

  const spoken = await run("assistant.list.read_aloud", { list: "shopping" });
  assert.equal(spoken.text, "Your shopping list has 2 items: Milk and Bread.");
  assert.equal((await run("assistant.list.read_aloud", { list: "empty-one" })).text, "Your empty-one list is empty.");

  const lists = (await app.inject({ url: "/api/v1/lists" })).json().lists;
  assert.equal(lists.find((list: { name: string }) => list.name === "shopping").items, 2);
  assert.equal((await app.inject({ method: "DELETE", url: "/api/v1/lists/shopping" })).json().ok, true);
});

test("alarms repeat on chosen days, carry a sound, and can be snoozed and dismissed", async () => {
  assert.equal(daysToRule(["weekdays"]), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  assert.equal(daysToRule(["saturday", "monday"]), "FREQ=WEEKLY;BYDAY=MO,SA");
  assert.equal(daysToRule(["weekdays", "weekends"]), "FREQ=DAILY");

  const soon = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const alarm = await run("assistant.alarm.create", { name: "Wake up", fireAt: soon, days: ["weekdays"], sound: "birds" });
  assert.equal(alarm.repeat_rule, "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
  assert.equal(alarm.sound, "birds");

  // Nothing has rung yet.
  assert.notEqual((await post("/api/v1/tools/assistant.alarm.dismiss/execute", { input: {} })).status, 200);

  // Make it ring now, then snooze the ringing alarm without naming it.
  const due = await post("/api/v1/alarms", { name: "Now", fireAt: new Date(Date.now() - 1000).toISOString(), sound: "chime" });
  await until(async () => {
    const list = (await app.inject({ url: "/api/v1/alarms" })).json().alarms as Array<{ id: number }>;
    return !list.some((item) => item.id === due.body.alarm.id);
  });
  const snoozed = await run("assistant.alarm.snooze", { minutes: 5 });
  assert.equal(snoozed.snoozedFrom, due.body.alarm.id);
  assert.equal(snoozed.sound, "chime");
  assert.ok(Date.parse(snoozed.fire_at) > Date.now() + 4 * 60000);
  assert.equal((await post("/api/v1/alarms/dismiss", {})).status, 404, "a snoozed alarm is no longer ringing");
});

test("reminders have priorities", async () => {
  const later = new Date(Date.now() + 3600000).toISOString();
  await run("assistant.reminder.create", { text: "low one", fireAt: later, priority: "low" });
  const urgent = await run("assistant.reminder.create", { text: "urgent one", fireAt: later, priority: "high" });
  const high = await run("assistant.reminder.list", { minPriority: "high" });
  assert.deepEqual(high.map((item: { text: string }) => item.text), ["urgent one"]);
  await run("assistant.reminder.priority", { id: urgent.id, priority: "low" });
  assert.equal((await run("assistant.reminder.list", { minPriority: "high" })).length, 0);
});

// ------------------------------------------------------------------ notifications

test("quiet hours and read-aloud follow priority", () => {
  const quiet = parseQuietHours("22:00-07:00")!;
  assert.deepEqual(quiet, { start: "22:00", end: "07:00" });
  assert.equal(parseQuietHours("late"), null);
  const night = new Date(2026, 0, 1, 23, 0);
  const day = new Date(2026, 0, 1, 12, 0);
  assert.equal(inQuietHours(quiet, night), true);
  assert.equal(inQuietHours(quiet, day), false);
  const policy = { quietHours: quiet, readAloud: "high" as const };
  assert.equal(mayInterrupt(policy, "high", night), false);
  assert.equal(mayInterrupt(policy, "critical", night), true);
  assert.equal(shouldReadAloud(policy, "high", day), true);
  assert.equal(shouldReadAloud(policy, "normal", day), false);
  assert.equal(shouldReadAloud(policy, "high", night), false);
  assert.equal(shouldReadAloud({ quietHours: null, readAloud: "off" }, "critical", day), false);
});

test("quiet hours hush reminders but not alarms", () => {
  const events = new EventBus();
  const spoken: string[] = [];
  events.subscribe((event) => event.type === "voice.announce" && spoken.push((event.payload as { text: string }).text));
  const saved: string[] = [];
  const allDay = { start: "00:00", end: "23:59" };
  const alerts = new AlertService(
    { createNotification: (_t: string, body: string) => saved.push(body) } as never,
    events,
    async () => {},
    () => ({ quietHours: allDay, readAloud: "off" })
  );
  alerts.start();
  events.publish("reminder.fired", { text: "bins", priority: "normal" });
  events.publish("reminder.fired", { text: "medicine", priority: "critical" });
  events.publish("alarm.fired", { name: "Wake", sound: "birds" });
  alerts.stop();
  assert.deepEqual(saved, ["Reminder: bins", "Reminder: medicine", "Alarm: Wake."]);
  assert.deepEqual(spoken, ["Reminder: medicine", "Alarm: Wake."]);
});

test("notifications filter by priority and can all be marked read", async () => {
  await run("notifications.send", { title: "fyi", body: "x", priority: "low" });
  await run("notifications.send", { title: "fire", body: "y", priority: "critical" });
  const critical = await run("notifications.list", { minPriority: "critical" });
  assert.ok(critical.every((item: { priority: string }) => item.priority === "critical"));
  assert.ok(critical.some((item: { title: string }) => item.title === "fire"));
  assert.ok((await post("/api/v1/notifications/read-all", {})).body.marked >= 2);
  assert.equal((await run("notifications.list", { unreadOnly: true })).length, 0);
});

// ------------------------------------------------------------------ search

const DDG_HTML = `
<div class="result results_links results_links_deep web-result ">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fjarvis&amp;rut=abc">Jarvis &amp; friends</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fjarvis">A <b>self-hosted</b> assistant&#39;s page.</a>
</div>
<div class="result results_links results_links_deep result--ad ">
  <a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Buy now</a>
</div>
<div class="result results_links web-result ">
  <a class="result__a" href="https://second.example.org/">Second</a>
</div>`;

test("DuckDuckGo results are parsed, without ads", () => {
  const results = parseDuckDuckGo(DDG_HTML);
  assert.deepEqual(
    results.map((result) => [result.title, result.url, result.content]),
    [
      ["Jarvis & friends", "https://example.com/jarvis", "A self-hosted assistant's page."],
      ["Second", "https://second.example.org/", undefined]
    ]
  );
});

test("search falls back to DuckDuckGo and numbers its sources", async () => {
  const broken = { id: "searxng", configured: true, search: async () => { throw new Error("down"); } };
  const web = new WebSearch([broken, new DuckDuckGoSearch(true, "https://ddg.test/html/")]);
  await withMockFetch([{ match: "ddg.test", respond: () => new Response(DDG_HTML, { headers: { "content-type": "text/html" } }) }], async (requests) => {
    const found = cite("jarvis", await web.search("jarvis", { limit: 1 }));
    assert.equal(found.results.length, 1);
    assert.equal(found.results[0].n, 1);
    assert.equal(found.results[0].source, "example.com");
    assert.deepEqual(found.sources, ["[1] Jarvis & friends - https://example.com/jarvis"]);
    assert.match(requests[0].url, /q=jarvis/);

    const plugin = createSearchPlugin(web, async (prompt) => {
      assert.match(prompt, /\[1\] Jarvis & friends \(example\.com\)/);
      return " An assistant [1]. ";
    });
    const summarise = plugin.tools.find((tool) => tool.name === "web.search.summarise")!;
    const summary = (await summarise.execute({ query: "what is jarvis" })) as { summary: string; sources: string[] };
    assert.equal(summary.summary, "An assistant [1].");
    assert.equal(summary.sources.length, 2);
  });
  await assert.rejects(new DuckDuckGoSearch(true).search("x", { categories: "images" }), /does not do images/);
});

test("the summarise tool runs through the server with the AI", async () => {
  await withMockFetch([{ match: "duckduckgo.com", respond: () => new Response(DDG_HTML, { headers: { "content-type": "text/html" } }) }], async () => {
    const result = await run("web.search.summarise", { query: "jarvis" });
    assert.equal(result.summary, "Jarvis is an assistant [1].");
  });
});

// ------------------------------------------------------------------ voice

test("custom TTS fills its template, sends the key, and streams audio to a file", async () => {
  assert.equal(speedFromRate("+10%"), 1.1);
  assert.equal(speedFromRate("-50%"), 0.5);
  assert.equal(speedFromRate("1.5"), 1.5);
  assert.deepEqual(fillTemplate({ input: "{{text}}", speed: "{{speed}}", note: "say {{text}}!" }, { text: "hi", speed: 1.2 }), {
    input: "hi",
    speed: 1.2,
    note: "say hi!"
  });

  const tts = new CustomTtsProvider({
    url: "http://tts.test/v1/audio/speech",
    apiKey: () => "sekret",
    authHeader: "Authorization",
    authScheme: "Bearer",
    method: "POST",
    bodyTemplate: DEFAULT_TTS_BODY,
    voice: "alloy",
    voiceMap: { sonia: "en_GB-alba" },
    format: "wav",
    timeoutMs: 5000
  });
  const output = path.join(temp, "tts", "custom.wav");
  await withMockFetch(
    [{ match: "tts.test", respond: () => new Response(new Uint8Array([82, 73, 70, 70, 1, 2, 3]), { headers: { "content-type": "audio/wav" } }) }],
    async (requests) => {
      await tts.synthesize({ text: "Hello", outputPath: output, voice: "sonia", rate: "+20%" });
      assert.equal(requests[0].headers.authorization, "Bearer sekret");
      assert.deepEqual(requests[0].json(), { model: "tts-1", input: "Hello", voice: "en_GB-alba", response_format: "wav", speed: 1.2 });
      assert.equal(fs.readFileSync(output).length, 7);
      const check = await tts.test(path.join(temp, "tts"));
      assert.equal(check.ok, true);
      assert.equal(check.bytes, 7);
    }
  );
  await withMockFetch([{ match: "tts.test", respond: () => ({ error: "bad voice" }) }], async () => {
    await assert.rejects(tts.synthesize({ text: "Hello", outputPath: output }), /instead of audio/);
  });
});

test("speech falls through to the next provider when one fails", async () => {
  const dir = path.join(temp, "speech");
  fs.mkdirSync(dir, { recursive: true });
  const failing = { id: "piper", available: async () => true, synthesize: async () => { throw new Error("no model"); } };
  const missing = { id: "custom", available: async () => false, synthesize: async () => { throw new Error("never"); } };
  const working = {
    id: "edge",
    available: async () => true,
    synthesize: async (request: { outputPath: string }) => {
      fs.writeFileSync(request.outputPath, "mp3");
      return { outputPath: request.outputPath };
    }
  };
  const speech = new SpeechService(
    [
      { provider: failing, format: "wav", mimeType: "audio/wav" },
      { provider: missing, format: "mp3", mimeType: "audio/mpeg" },
      { provider: working, format: "mp3", mimeType: "audio/mpeg" }
    ],
    dir
  );
  const audio = await speech.audio("hi");
  assert.equal(audio.provider, "edge");
  assert.deepEqual(audio.failed, ["piper: no model"]);
  await assert.rejects(speech.audio("hi", { provider: "piper" }), /no model/);
  await assert.rejects(speech.audio("hi", { provider: "bogus" }), /Unknown/);
});

test("the voice API refuses unknown providers and tests the custom one", async () => {
  assert.equal((await post("/api/v1/voice/tts/test", { provider: "nope" })).status, 400);
  const custom = await post("/api/v1/voice/tts/test", { provider: "custom" });
  assert.equal(custom.body.ok, false);
  assert.match(custom.body.error, /CUSTOM_TTS_URL/);
  assert.equal((await app.inject({ url: "/api/v1/voice/preview?provider=nope" })).statusCode, 400);
});

// ------------------------------------------------------------------ home assistant

test("Home Assistant tools cover areas, devices, lights, climate, scenes, media, alarms and presence", async () => {
  await allow("smart-home.control");
  const test = (await post("/api/v1/integrations/home-assistant/test", {})).body;
  assert.equal(test.ok, true);
  assert.equal(test.version, "2026.12.0-mock");

  const areas = await run("home_assistant.areas");
  assert.deepEqual(areas.map((area: { name: string }) => area.name), ["Living Room", "Kitchen"]);
  const kitchen = await run("home_assistant.devices", { area: "kitchen" });
  assert.deepEqual(kitchen.map((device: { name: string }) => device.name), ["Kitchen Light"]);

  const temperature = await run("home_assistant.sensors", { deviceClass: "temperature" });
  assert.deepEqual(temperature, [
    { entityId: "sensor.living_room_temperature", name: "Living Room Temperature", state: "21.5", unit: "°C", deviceClass: "temperature", lastChanged: temperature[0].lastChanged }
  ]);

  await run("home_assistant.light.set", { entityId: "light.living_room", brightnessPct: 40, color: "#ff8800" });
  const light = await run("home_assistant.state", { entityId: "light.living_room" });
  assert.equal(light.state, "on");
  assert.equal(light.attributes.brightness, 102);
  assert.deepEqual(light.attributes.rgb_color, [255, 136, 0]);
  await run("home_assistant.light.set", { entityId: "light.living_room", color: "warm white" });
  assert.equal((await run("home_assistant.state", { entityId: "light.living_room" })).attributes.color_name, "warmwhite");
  const wrongDomain = await post("/api/v1/tools/home_assistant.light.set/execute", { input: { entityId: "switch.coffee_maker" } });
  assert.notEqual(wrongDomain.status, 200);

  await run("home_assistant.climate.set", { entityId: "climate.hallway", temperature: 22.5, hvacMode: "heat" });
  assert.equal((await run("home_assistant.state", { entityId: "climate.hallway" })).attributes.temperature, 22.5);

  await run("home_assistant.scene.activate", { entityId: "scene.movie_night" });
  await run("home_assistant.script.run", { entityId: "script.goodnight", variables: { room: "bedroom" } });
  assert.equal((await run("home_assistant.scripts")).length, 2);

  await run("home_assistant.automation.trigger", { entityId: "automation.morning_lights" });
  await run("home_assistant.automation.enable", { entityId: "automation.morning_lights", enabled: false });
  const [automation] = await run("home_assistant.automations");
  assert.equal(automation.enabled, false);
  assert.ok(automation.lastTriggered);

  await run("home_assistant.media_player", { entityId: "media_player.living_room_tv", action: "play" });
  await run("home_assistant.media_player", { entityId: "media_player.living_room_tv", action: "volume", volume: 60 });
  const tv = await run("home_assistant.state", { entityId: "media_player.living_room_tv" });
  assert.equal(tv.state, "playing");
  assert.equal(tv.attributes.volume_level, 0.6);

  await run("home_assistant.alarm_panel", { entityId: "alarm_control_panel.home", action: "arm_away" });
  assert.equal((await run("home_assistant.state", { entityId: "alarm_control_panel.home" })).state, "armed_away");

  const presence = await run("home_assistant.presence");
  assert.equal(presence.anyoneHome, true);
  assert.equal(presence.people[0].name, "Alex");
});

// ------------------------------------------------------------------ mqtt

test("the MQTT bridge publishes status, events and Home Assistant discovery", async () => {
  const events = new EventBus();
  const mqtt = new MockMqttIntegration(events);
  const published: Array<{ topic: string; payload: string; retain?: boolean }> = [];
  const original = mqtt.publish.bind(mqtt);
  mqtt.publish = async (topic, payload, options = {}) => {
    published.push({ topic, payload, retain: options.retain });
    return original(topic, payload);
  };
  const bridge = new MqttBridge(mqtt, events, {
    baseTopic: "jarvis",
    publish: ["timer.", "voice."],
    homeAssistantDiscovery: true,
    discoveryPrefix: "homeassistant",
    nodeId: "Neko Test",
    name: "Jarvis Test",
    version: "0.1.0"
  });
  bridge.start();
  await mqtt.connect();
  await until(() => published.some((item) => item.topic.endsWith("/status/config")));

  assert.deepEqual(published[0], { topic: "jarvis/status", payload: "online", retain: true });
  const config = JSON.parse(published.find((item) => item.topic === "homeassistant/binary_sensor/jarvis_neko_test/status/config")!.payload);
  assert.equal(config.state_topic, "jarvis/status");
  assert.equal(config.device.identifiers[0], "jarvis_neko_test");

  events.publish("timer.finished", { name: "pizza" });
  events.publish("notification.created", { title: "not forwarded" });
  events.publish("mqtt.message", { topic: "x", payload: "never echoed" });
  await until(() => published.some((item) => item.topic === "jarvis/events/timer/finished"));
  const sent = published.find((item) => item.topic === "jarvis/events/timer/finished")!;
  assert.deepEqual(JSON.parse(sent.payload).payload, { name: "pizza" });
  assert.ok(!published.some((item) => item.topic.includes("notification") || item.topic.includes("/mqtt/")));

  await bridge.stop();
  assert.deepEqual(published.filter((item) => item.topic === "jarvis/status").at(-1), { topic: "jarvis/status", payload: "offline", retain: true });
});

// ------------------------------------------------------------------ files

test("CSV parsing handles quotes, commas and line breaks", () => {
  const rows = parseCsv('name,notes\r\n"Smith, J","said ""hi""\nthen left"\r\nLee,\n');
  assert.deepEqual(rows, [["name", "notes"], ["Smith, J", 'said "hi"\nthen left'], ["Lee", ""]]);
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test("HTML is turned into readable text with links", () => {
  const page = htmlToText(
    "<html><head><title>Hi &amp; bye</title><style>p{}</style></head><body><h1>Head</h1><p>One<br>Two</p><script>x()</script><ul><li><a href=\"/a\">Link A</a></li></ul></body></html>"
  );
  assert.equal(page.title, "Hi & bye");
  assert.equal(page.text, "Hi & bye\nHead\nOne\nTwo\n- Link A");
  assert.deepEqual(page.links, [{ href: "/a", text: "Link A" }]);
});

test("file tools read and write CSV, zip and unzip, rename and watch", async () => {
  await allow("files.read");
  await allow("files.write");
  await run("files.write_csv", { path: "data/people.csv", rows: [{ name: "Ana", age: 31 }, { name: "Bo, Jr", age: 4 }] });
  assert.equal(fs.readFileSync(workspace("data/people.csv"), "utf8"), 'name,age\r\nAna,31\r\n"Bo, Jr",4\r\n');
  const read = await run("files.read_csv", { path: "data/people.csv" });
  assert.deepEqual(read.rows, [{ name: "Ana", age: "31" }, { name: "Bo, Jr", age: "4" }]);

  fs.writeFileSync(workspace("data/page.html"), "<title>T</title><p>Body text</p>");
  assert.equal((await run("files.read_html", { path: "data/page.html" })).text, "T\nBody text");

  const zipped = await run("files.zip", { paths: ["data"], to: "backup/data.zip" });
  assert.equal(zipped.files, 2);
  const listing = await run("files.zip.list", { path: "backup/data.zip" });
  assert.ok(listing.some((entry: { name: string }) => entry.name === "data/people.csv"));
  const unzipped = await run("files.unzip", { path: "backup/data.zip", to: "restored" });
  assert.equal(unzipped.written, 2);
  assert.equal(fs.readFileSync(workspace("restored/data/people.csv"), "utf8"), fs.readFileSync(workspace("data/people.csv"), "utf8"));
  assert.equal((await run("files.unzip", { path: "backup/data.zip", to: "restored" })).skipped, 2);

  const JSZip = (await import("jszip")).default;
  const evil = new JSZip();
  evil.file("../../escape.txt", "nope");
  fs.writeFileSync(workspace("evil.zip"), await evil.generateAsync({ type: "nodebuffer" }));
  // Either refused, or (as JSZip cleans "../" from names) written inside the target folder.
  await post("/api/v1/tools/files.unzip/execute", { input: { path: "evil.zip", to: "out" } });
  assert.equal(fs.existsSync(path.join(temp, "escape.txt")), false);
  assert.equal(fs.existsSync(path.join(temp, "workspace", "escape.txt")), false);

  assert.equal((await run("files.rename", { path: "data/page.html", newName: "index.html" })).to, path.join("data", "index.html"));
  assert.ok(fs.existsSync(workspace("data/index.html")));
  assert.notEqual((await post("/api/v1/tools/files.rename/execute", { input: { path: "data/index.html", newName: "../x.html" } })).status, 200);

  await run("files.watch", { path: "data" });
  assert.equal((await run("files.watches")).length, 1);
  const routine = await post("/api/v1/routines", {
    name: "on file change",
    trigger: { type: "event", event: "files.changed" },
    conditions: [{ path: "event.payload.path", contains: "new.txt" }],
    actions: [{ type: "tool", tool: "assistant.list.add", input: { list: "file-events", text: "changed" } }]
  });
  fs.writeFileSync(workspace("data/new.txt"), "hello");
  await until(async () => (await run("assistant.list.read", { list: "file-events" })).items.length > 0, 5000);
  assert.equal((await run("files.unwatch", { path: "data" })).ok, true);
  await app.inject({ method: "DELETE", url: `/api/v1/routines/${routine.body.routine.id}` });
});

// ------------------------------------------------------------------ wake-on-lan

test("a host counts as online when it answers, even by refusing", async () => {
  const server = http.createServer((_req, res) => res.end("ok"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const open = (server.address() as net.AddressInfo).port;
  const closed = await new Promise<number>((resolve) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
  try {
    assert.deepEqual(await isReachable("127.0.0.1", [open]), { online: true, port: open });
    assert.equal((await isReachable("127.0.0.1", [closed])).online, true);
    // TEST-NET-1 is never routed.
    assert.equal((await isReachable("192.0.2.1", [9], 300)).online, false);
  } finally {
    server.close();
  }
});
