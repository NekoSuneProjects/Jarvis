import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// Config is read at import time, so point it at a temporary folder first.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-integrations-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");

const { JarvisDatabase } = await import("../src/storage/database.js");
const { EventBus } = await import("../src/events/event-bus.js");
const { EventQueue } = await import("../src/events/event-queue.js");
const { WebhookService, signature, eventMatches } = await import("../src/events/webhooks.js");
const { SecretVault } = await import("../src/security/secret-vault.js");
const { HomeAssistantIntegration } = await import("../src/integrations/home-assistant.js");
const { MqttIntegration } = await import("../src/integrations/mqtt.js");
const { MockHomeAssistantIntegration, MockMqttIntegration } = await import("../src/integrations/mock.js");
const { IntegrationManager } = await import("../src/integrations/manager.js");
const { PollingService } = await import("../src/assistant/poller.js");
const { offlineCache } = await import("../src/utils/offline-cache.js");
const { withMockFetch, checkIntegrationContract } = await import("../src/testing/integration-harness.js");
type JarvisEvent = import("../src/events/event-bus.js").JarvisEvent;
type JarvisIntegration = import("../src/integrations/types.js").JarvisIntegration;
type ToolRouter = import("../src/tools/tool-router.js").ToolRouter;

const database = new JarvisDatabase();
offlineCache.attach(database);
after(() => {
  database.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

function recordEvents(events: InstanceType<typeof EventBus>) {
  const seen: JarvisEvent[] = [];
  events.subscribe((event) => seen.push(event));
  return seen;
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const haRoutes = [
  { match: /\/api\/$/, respond: () => ({ message: "API running." }) },
  { match: "/api/services", respond: () => [{ domain: "light", services: { turn_on: {}, turn_off: {} } }] },
  { match: "/api/states/light.desk", respond: () => ({ entity_id: "light.desk", state: "on" }) },
  { match: "/api/states", respond: () => [{ entity_id: "light.desk", state: "on" }] }
];

test("Home Assistant passes the integration contract against a mocked server", async () => {
  await withMockFetch(haRoutes, async (requests) => {
    const ha = new HomeAssistantIntegration({ baseUrl: "http://ha.test:8123", token: "secret-token" });
    assert.deepEqual(await checkIntegrationContract(ha, { connects: true }), []);
    assert.equal(requests[0].headers.authorization, "Bearer secret-token");
    const found = await ha.discover();
    assert.deepEqual(found.capabilities, ["home-assistant.light"]);
    assert.equal(found.detail?.entities, 1);
  });
});

test("unconfigured integrations report themselves disabled", async () => {
  const events = new EventBus();
  assert.deepEqual(
    await checkIntegrationContract(new HomeAssistantIntegration({ baseUrl: "", token: "" }), { connects: false }),
    []
  );
  assert.deepEqual(await checkIntegrationContract(new MqttIntegration({ url: "" }, events), { connects: false }), []);
});

test("mock Home Assistant and MQTT behave like the real ones", async () => {
  const ha = new MockHomeAssistantIntegration();
  assert.deepEqual(await checkIntegrationContract(ha, { connects: true }), []);
  await ha.connect();
  await ha.turnOn("light.living_room", { brightness: 120 });
  const light = (await ha.entityState("light.living_room")) as { state: string; attributes: { brightness: number } };
  assert.equal(light.state, "on");
  assert.equal(light.attributes.brightness, 120);
  await assert.rejects(ha.callService("light", "explode", { entity_id: "light.kitchen" }), /unknown service/);
  assert.equal(((await ha.entityState("light.kitchen")) as { state: string }).state, "on");

  const events = new EventBus();
  const seen = recordEvents(events);
  const mqtt = new MockMqttIntegration(events);
  assert.deepEqual(await checkIntegrationContract(mqtt, { connects: true }), []);
  await mqtt.connect();
  await mqtt.subscribe("home/+/temperature");
  await mqtt.publish("home/kitchen/temperature", "21");
  await mqtt.publish("home/kitchen/humidity", "40");
  assert.deepEqual(
    seen.filter((event) => event.type === "mqtt.message").map((event) => event.payload),
    [{ topic: "home/kitchen/temperature", payload: "21" }]
  );
});

test("the manager reconnects with backoff, keeps logs and notifies once", async () => {
  let failures = 2;
  let healthy = true;
  const flaky: JarvisIntegration = {
    id: "flaky",
    name: "Flaky Service",
    capabilities: ["flaky.read"],
    state: "disconnected",
    async connect() {
      if (failures-- > 0) throw new Error("connection refused");
      this.state = "connected";
    },
    async disconnect() {
      this.state = "disconnected";
    },
    async health() {
      return healthy ? { ok: true } : { ok: false, detail: "timed out" };
    }
  };
  const events = new EventBus();
  const seen = recordEvents(events);
  const notices: string[] = [];
  const manager = new IntegrationManager({
    events,
    database,
    notify: (title) => notices.push(title),
    retryBaseMs: 5,
    healthIntervalMs: 60_000
  });
  manager.register(flaky);

  await manager.connect("flaky");
  assert.equal(flaky.state, "error");
  await until(() => flaky.state === "connected");
  assert.deepEqual(notices, ["Flaky Service is not responding", "Flaky Service is back"]);
  assert.equal(manager.status("flaky").retryAttempts, 0);
  assert.ok(manager.logs({ integrationId: "flaky" }).some((entry) => entry.message.startsWith("Reconnecting")));
  assert.ok(seen.some((event) => event.type === "integration.state"));

  // A failed health check marks it errored and reconnects it.
  healthy = false;
  await manager.check("flaky");
  assert.equal(flaky.state, "error");
  assert.equal(manager.status("flaky").lastError, "timed out");
  healthy = true;
  await until(() => flaky.state === "connected");
  assert.deepEqual(notices.slice(2), ["Flaky Service is not responding", "Flaky Service is back"]);
  await manager.disconnectAll();
});

test("reads fall back to the last answer when a service cannot be reached", async () => {
  const ha = new HomeAssistantIntegration({ baseUrl: "http://ha-offline.test", token: "t" });
  await withMockFetch(haRoutes, async () => {
    await ha.entityState("light.desk");
  });
  await withMockFetch(
    [{ match: "/api/", respond: () => Promise.reject(new TypeError("fetch failed")) }],
    async () => {
      const state = (await ha.entityState("light.desk")) as { state: string; offline?: { stale: boolean } };
      assert.equal(state.state, "on");
      assert.equal(state.offline?.stale, true);
      await assert.rejects(ha.entityState("light.never_seen"), /fetch failed/);
    }
  );
  assert.equal(offlineCache.network, "offline");
});

test("the event queue retries failed jobs and gives up after its attempts", async () => {
  const events = new EventBus();
  const seen = recordEvents(events);
  const queue = new EventQueue(database, events, { retryBaseMs: 0 });
  let calls = 0;
  queue.handle("test.flaky", async () => {
    if (++calls < 2) throw new Error("try again");
  });
  queue.handle("test.broken", async () => {
    throw new Error("always broken");
  });

  const flaky = queue.enqueue("test.flaky", { n: 1 });
  const broken = queue.enqueue("test.broken", {}, { maxAttempts: 2 });
  await queue.drain();

  assert.equal(queue.get(flaky)?.status, "done");
  assert.equal(queue.get(flaky)?.attempts, 2);
  assert.equal(queue.get(broken)?.status, "failed");
  assert.equal(queue.get(broken)?.lastError, "always broken");
  assert.ok(seen.some((event) => event.type === "queue.failed"));

  assert.equal(queue.retry(broken), true);
  assert.equal(queue.get(broken)?.status, "pending");
});

test("webhooks: incoming ones need the secret, outgoing ones are signed", async () => {
  const events = new EventBus();
  const seen = recordEvents(events);
  const vault = new SecretVault(database, path.join(temp, "data"), "");
  const queue = new EventQueue(database, events, { retryBaseMs: 0 });
  const webhooks = new WebhookService(database, vault, events, queue);

  const source = webhooks.createSource("github");
  assert.equal(webhooks.receive("github", "wrong", {}), undefined);
  assert.equal(webhooks.receive("nobody", source.secret, {}), undefined);
  assert.ok(webhooks.receive("github", source.secret, { action: "opened" }));
  await queue.drain();
  const received = seen.find((event) => event.type === "webhook.github");
  assert.deepEqual((received?.payload as { body: unknown }).body, { action: "opened" });

  const subscription = webhooks.addSubscription("http://hooks.test/jarvis", ["integration.*"]);
  webhooks.start();
  events.publish("integration.state", { id: "mqtt", state: "error" });
  events.publish("timer.finished", {});
  await withMockFetch([{ method: "POST", match: "hooks.test", respond: () => ({ ok: true }) }], async (requests) => {
    await queue.drain();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].headers["x-jarvis-event"], "integration.state");
    assert.equal(requests[0].headers["x-jarvis-signature"], signature(subscription.secret, requests[0].body!));
  });
  webhooks.stop();

  assert.equal(eventMatches("*", "timer.finished"), true);
  assert.equal(eventMatches("*", "chat.delta"), false);
  assert.equal(eventMatches("chat.delta", "chat.delta"), true);
});

test("polls publish when the watched value changes", async () => {
  const values = [{ state: "off", at: 1 }, { state: "off", at: 2 }, { state: "on", at: 3 }];
  const tools = {
    list: () => [{ name: "home_assistant.state" }],
    execute: async () => values.shift()
  } as unknown as ToolRouter;
  const events = new EventBus();
  const seen = recordEvents(events);
  const polls = new PollingService(database, tools, events);

  assert.throws(() => polls.create({ name: "x", tool: "home_assistant.state", intervalSeconds: 1 }), /at least/);
  assert.throws(() => polls.create({ name: "x", tool: "nope", intervalSeconds: 60 }), /Unknown tool/);
  const poll = polls.create({ name: "door", tool: "home_assistant.state", watch: "state", intervalSeconds: 60 });
  await polls.run(poll.id);
  await polls.run(poll.id);
  await polls.run(poll.id);

  const changes = seen.filter((event) => event.type === "poll.changed").map((event) => event.payload);
  assert.deepEqual(changes, [{ id: poll.id, name: "door", tool: "home_assistant.state", value: "on", previous: "off" }]);
});
