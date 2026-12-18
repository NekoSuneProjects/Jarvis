import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { AiProvider, AiToolCall, ChatRequest } from "../src/ai/types.js";

// Config is read at import time, so point it at a temporary folder first.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-test-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");
process.env.JARVIS_API_TOKEN = "";
process.env.MQTT_URL = "";
process.env.SPOTIFY_ACCESS_TOKEN = "";
process.env.SPOTIFY_CLIENT_ID = "spotify-client";
process.env.GOOGLE_CLIENT_ID = "";
process.env.GITHUB_TOKEN = "";
process.env.JARVIS_PORT = "3000";
process.env.AI_MAX_TOOLS = "24";
process.env.HOME_ASSISTANT_URL = "";

const { createServer } = await import("../src/server.js");
const { AlertService } = await import("../src/assistant/alerts.js");
const { EventBus } = await import("../src/events/event-bus.js");
const { speakable } = await import("../src/voice/speech.js");
const { OpenAiCompatibleProvider } = await import("../src/ai/openai-compatible.js");

let nextCalls: AiToolCall[] = [];
let lastRequest: ChatRequest | undefined;
const ai: AiProvider = {
  id: "fake",
  async chat(request) {
    lastRequest = request;
    const toolCalls = nextCalls;
    nextCalls = [];
    return { content: toolCalls.length ? "" : "done", model: "fake", provider: "fake", toolCalls };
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

const workspaceFile = (name: string) => path.join(temp, "workspace", name);

async function post(url: string, payload: object) {
  const response = await app.inject({ method: "POST", url, payload });
  return { status: response.statusCode, body: response.json() };
}

async function setPermission(capability: string, decision: string) {
  const response = await app.inject({
    method: "PATCH",
    url: `/api/v1/permissions/${capability}`,
    payload: { decision }
  });
  return response.statusCode;
}

async function run(tool: string, input: object) {
  const { status, body } = await post(`/api/v1/tools/${tool}/execute`, { input });
  assert.equal(status, 200, JSON.stringify(body));
  return body.result;
}

test("an agent tool call waits for approval, then runs once", async () => {
  nextCalls = [
    { id: "1", name: "files.write_text", arguments: { path: "hello.txt", content: "hi" } }
  ];
  const chat = await post("/api/v1/chat", { message: "write a file" });
  assert.equal(chat.body.approvals.length, 1);
  assert.equal(fs.existsSync(workspaceFile("hello.txt")), false);

  const url = `/api/v1/approvals/${chat.body.approvals[0].id}`;
  assert.equal((await post(url, { decision: "maybe" })).status, 400);
  assert.equal((await post(url, { decision: "once" })).body.ok, true);
  assert.equal(fs.readFileSync(workspaceFile("hello.txt"), "utf8"), "hi");
  assert.equal((await post(url, { decision: "once" })).status, 404);

  // The outcome is in the conversation for the next turn.
  await post("/api/v1/chat", { message: "did it work?", conversationId: chat.body.conversationId });
  assert.ok(lastRequest!.messages.some((m) => m.content.includes("was approved and ran")));
});

test("a denied approval does not run", async () => {
  const blocked = await post("/api/v1/tools/files.write_text/execute", {
    input: { path: "no.txt", content: "x" }
  });
  assert.equal(blocked.status, 403);
  await post(`/api/v1/approvals/${blocked.body.approval.id}`, { decision: "deny" });
  assert.equal(fs.existsSync(workspaceFile("no.txt")), false);
});

test("approval cannot override a rule changed to deny", async () => {
  const blocked = await post("/api/v1/tools/files.write_text/execute", {
    input: { path: "no.txt", content: "x" }
  });
  await setPermission("files.write", "deny");
  const result = await post(`/api/v1/approvals/${blocked.body.approval.id}`, { decision: "always" });
  assert.equal(result.body.ok, false);
  assert.equal(fs.existsSync(workspaceFile("no.txt")), false);
});

test("always allow works, and files.delete has its own permission", async () => {
  await setPermission("files.write", "ask");
  const blocked = await post("/api/v1/tools/files.write_text/execute", {
    input: { path: "keep.txt", content: "x" }
  });
  await post(`/api/v1/approvals/${blocked.body.approval.id}`, { decision: "always" });
  await run("files.write_text", { path: "keep.txt", content: "y" });

  const remove = await post("/api/v1/tools/files.delete/execute", { input: { path: "keep.txt" } });
  assert.equal(remove.status, 403);
  assert.equal(remove.body.approval, undefined);
  assert.ok(fs.existsSync(workspaceFile("keep.txt")));
});

test("permission decisions are validated and survive a restart", async () => {
  assert.equal(await setPermission("files.read", "sure"), 400);
  assert.equal(await setPermission("files.read", "allow"), 200);

  const second = await createServer(ai);
  const response = await second.inject({ url: "/api/v1/permissions" });
  await second.close();
  const rule = response.json().permissions.find((r: any) => r.capability === "files.read");
  assert.equal(rule.decision, "allow");
});

test("documents can be created, read, searched and edited", async () => {
  const content = { title: "Server Guide", paragraphs: ["Restart nginx & check logs."] };
  await run("documents.pdf.create", { path: "a.pdf", ...content });
  await run("documents.docx.create", { path: "a.docx", ...content });
  await run("documents.pptx.create", {
    path: "a.pptx",
    title: "Deck",
    slides: [{ title: "One", bullets: ["Restart nginx & check logs."] }, { title: "Two" }]
  });

  const pdf = await run("documents.pdf.read", { path: "a.pdf" });
  assert.equal(pdf.pages, 1);
  assert.match(pdf.text, /Restart nginx & check logs/);
  assert.match((await run("documents.docx.read", { path: "a.docx" })).text, /nginx & check/);
  const deck = await run("documents.pptx.read", { path: "a.pptx" });
  assert.equal(deck.slides.length, 2);
  assert.match(deck.slides[0].text, /nginx & check/);

  for (const file of ["a.pdf", "a.docx", "a.pptx"]) {
    const found = await run("documents.search", { path: file, query: "NGINX & check" });
    assert.equal(found.total, 1, file);
  }

  await run("documents.xlsx.create", { path: "a.xlsx", rows: [["Item", "Cost"], ["Fan", 5]] });
  await run("documents.xlsx.edit", {
    path: "a.xlsx",
    edits: [{ cell: "B2", value: 9 }, { cell: "B3", formula: "=SUM(B2:B2)" }]
  });
  const { cells } = await run("documents.xlsx.read", { path: "a.xlsx" });
  assert.equal(String(cells.find((c: any) => c.cell === "B2").value), "9");
  assert.equal(cells.find((c: any) => c.cell === "B3").formula, "SUM(B2:B2)");
});

const offeredNames = () => lastRequest!.tools!.map((tool) => tool.name);

test("the AI is offered relevant tools it can use", async () => {
  await post("/api/v1/chat", { message: "Restart my docker container" });
  assert.ok(offeredNames().includes("docker.restart"));
  assert.ok(offeredNames().includes("assistant.timer.create"));
  assert.ok(offeredNames().length <= 25);

  // Not configured, and denied by default.
  await post("/api/v1/chat", { message: "Skip this song on spotify and delete the file" });
  assert.ok(!offeredNames().some((name) => name.startsWith("spotify.")));
  assert.ok(!offeredNames().includes("files.delete"));
});

test("the AI can search for a tool it was not offered", async () => {
  nextCalls = [{ id: "1", name: "tools.find", arguments: { query: "list docker images" } }];
  await post("/api/v1/chat", { message: "hello" });
  assert.ok(offeredNames().includes("docker.images"));
});

test("tool inputs are described and validated by the same schema", async () => {
  const { tools } = (await app.inject({ url: "/api/v1/tools" })).json();
  const logs = tools.find((tool: any) => tool.name === "docker.logs").parameters;
  assert.equal(logs.type, "object");
  assert.deepEqual(logs.required, ["container"]);
  assert.equal(logs.properties.tail.maximum, 5000);
  const bad = await post("/api/v1/tools/docker.logs/execute", { input: {} });
  assert.equal(bad.status, 500);
});

test("alarm times with an offset are stored as UTC", async () => {
  const alarm = await run("assistant.alarm.create", { fireAt: "2099-01-01T07:00:00+02:00" });
  assert.equal(alarm.fire_at, "2099-01-01T05:00:00.000Z");
});

test("tool names are sent without dots and mapped back", async () => {
  const realFetch = globalThis.fetch;
  let sent: any;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    return Response.json({
      choices: [{ message: { tool_calls: [{ id: "1", function: { name: "docker__ps", arguments: "{}" } }] } }]
    });
  };
  try {
    const reply = await new OpenAiCompatibleProvider().chat({
      messages: [{ role: "user", content: "x" }],
      tools: [{ name: "docker.ps", description: "", parameters: {} }]
    });
    assert.equal(sent.tools[0].function.name, "docker__ps");
    assert.equal(reply.toolCalls[0].name, "docker.ps");
  } finally {
    globalThis.fetch = realFetch;
  }
});

async function withFetch(
  handler: (url: string, init: RequestInit) => Response | Promise<Response>,
  body: () => Promise<void>
) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => handler(String(url), init ?? {});
  try {
    await body();
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("sign-in stores tokens, refreshes them and handles expiry", async () => {
  const callback = (query: string) =>
    app.inject({ url: `/oauth/callback/spotify?${query}` });
  const spotify = async () =>
    (await app.inject({ url: "/api/v1/oauth" })).json().providers.find((p: any) => p.id === "spotify");

  assert.equal((await post("/api/v1/oauth/google/start", {})).status, 400);

  const url = new URL((await post("/api/v1/oauth/spotify/start", {})).body.url);
  assert.equal(url.searchParams.get("client_id"), "spotify-client");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), "http://127.0.0.1:3000/oauth/callback/spotify");
  const state = url.searchParams.get("state");

  const grants: URLSearchParams[] = [];
  const used: string[] = [];
  let expired = false;
  await withFetch(async (target, init) => {
    if (target.endsWith("/api/token")) {
      const form = init.body as URLSearchParams;
      grants.push(form);
      // Slow enough that parallel calls overlap.
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (expired) return Response.json({ error: "invalid_grant" }, { status: 400 });
      // Expires at once, so every API call has to refresh.
      return Response.json(
        form.get("grant_type") === "refresh_token"
          ? { access_token: "fresh", expires_in: 0 }
          : { access_token: "first", refresh_token: "keep-me", expires_in: 0 }
      );
    }
    used.push((init.headers as Record<string, string>).authorization);
    return Response.json({ ok: true });
  }, async () => {
    assert.equal((await callback("state=wrong&code=abc")).statusCode, 400);
    assert.equal((await spotify()).connected, false);
    assert.equal((await callback(`state=${state}&code=abc`)).statusCode, 200);
    assert.equal((await callback(`state=${state}&code=abc`)).statusCode, 400);
    assert.equal((await spotify()).connected, true);
    assert.ok(grants[0].get("code_verifier"));

    // Parallel calls share a refresh, and the refresh token survives not being re-issued.
    await Promise.all([run("spotify.current", {}), run("spotify.devices", {})]);
    assert.equal(grants.length, 2);
    await run("spotify.current", {});
    assert.equal(grants[2].get("refresh_token"), "keep-me");
    assert.deepEqual(used, ["Bearer fresh", "Bearer fresh", "Bearer fresh"]);

    expired = true;
    assert.equal((await post("/api/v1/tools/spotify.current/execute", {})).status, 500);
    assert.equal((await spotify()).connected, false);
  });
});

test("integrations use vault secrets, which the API never returns", async () => {
  assert.equal((await post("/api/v1/secrets", { name: "GITHUB_TOKEN", value: "s3cret" })).status, 200);
  assert.equal((await post("/api/v1/secrets", { name: "oauth.google", value: "x" })).status, 400);
  const list = await app.inject({ url: "/api/v1/secrets" });
  assert.match(list.body, /GITHUB_TOKEN/);
  assert.doesNotMatch(list.body, /s3cret/);

  let sent = "";
  await withFetch((_url, init) => {
    sent = (init.headers as Record<string, string>).authorization;
    return Response.json([]);
  }, async () => {
    await run("github.repos", {});
  });
  assert.equal(sent, "Bearer s3cret");
});

test("opening a missing program fails without crashing the server", async () => {
  await setPermission("computer.open_app", "allow");
  const result = await post("/api/v1/tools/computer.open_app/execute", {
    input: { command: "jarvis-no-such-program" }
  });
  assert.equal(result.status, 500);
  assert.match(result.body.message, /Could not start/);
});

test("alarms, timers and reminders notify and speak", async () => {
  const events = new EventBus();
  const seen: any[] = [];
  const saved: string[] = [];
  const toasts: string[] = [];
  events.subscribe((event) => seen.push(event));
  const alerts = new AlertService(
    { createNotification: (_title: string, body: string) => saved.push(body) } as any,
    events,
    async (_title, body) => {
      toasts.push(body);
      throw new Error("no desktop");
    }
  );
  alerts.start();
  events.publish("timer.finished", { name: "pizza" });
  events.publish("alarm.fired", { name: "Alarm" });
  events.publish("reminder.fired", { text: "call mum" });
  alerts.stop();
  events.publish("alarm.fired", { name: "ignored" });

  const expected = ["Your pizza timer has finished.", "Your alarm is going off.", "Reminder: call mum"];
  const spoken = seen.filter((event) => event.type === "voice.announce").map((event) => event.payload);
  assert.deepEqual(spoken.map((item) => item.text), expected);
  assert.deepEqual(spoken.map((item) => item.repeat), [2, 3, 1]);
  assert.deepEqual(saved, expected);
  assert.deepEqual(toasts, expected);
});

test("replies are cleaned up before being spoken", () => {
  assert.equal(
    speakable("## Status\n- **nginx** is `up`\n- See [docs](https://x.y/z)\n```\ncode\n```"),
    "Status. nginx is up. See docs. Code omitted."
  );
  assert.equal(speakable("2 * 3 * 4 = 24, file my_file_name"), "2 * 3 * 4 = 24, file my_file_name");
});

test("speech and announcements need text", async () => {
  assert.equal((await post("/api/v1/voice/speak", { text: "  " })).status, 400);
  assert.equal((await post("/api/v1/announce", {})).status, 400);
  assert.equal((await post("/api/v1/announce", { text: "Dinner" })).status, 200);
});

test("window titles cannot run PowerShell", { skip: process.platform !== "win32" }, async () => {
  await setPermission("computer.window", "allow");
  const marker = path.join(temp, "injected.txt");
  const { status } = await post("/api/v1/tools/computer.window.close/execute", {
    input: { title: `zz’; Set-Content -Path "${marker}" -Value x; ‘` }
  });
  assert.equal(status, 500);
  assert.equal(fs.existsSync(marker), false);
});
