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
const { OllamaProvider } = await import("../src/ai/ollama.js");
const { AnthropicProvider } = await import("../src/ai/anthropic.js");
const { CustomHttpProvider } = await import("../src/ai/custom-http.js");
const { FallbackProvider } = await import("../src/ai/fallback.js");
const { resolveAiSettings, settingsFor } = await import("../src/ai/settings.js");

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

const sseBody = (lines: string[]) =>
  new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/event-stream" } });

const toolMessages = (): ChatRequest => ({
  messages: [
    { role: "system", content: "You are Jarvis." },
    { role: "user", content: "check docker" },
    {
      role: "assistant",
      content: "",
      toolCalls: [
        { id: "call_a", name: "docker.ps", arguments: {} },
        { id: "call_b", name: "docker.images", arguments: {} }
      ]
    },
    { role: "tool", toolCallId: "call_a", content: JSON.stringify({ ok: true, result: [] }) },
    { role: "tool", toolCallId: "call_b", content: JSON.stringify({ ok: false, error: "boom" }) }
  ],
  tools: [{ name: "docker.ps", description: "List containers", parameters: { type: "object", properties: {} } }]
});

test("provider presets fill in URLs and require what cloud services need", () => {
  const groq = resolveAiSettings({ provider: "groq", model: "m", apiKeyEnv: "TEST_KEY" }, { TEST_KEY: "k" });
  assert.equal(groq.baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(groq.apiKey, "k");
  assert.throws(() => resolveAiSettings({ provider: "groq", model: "m" }), /API key/);
  assert.throws(() => resolveAiSettings({ provider: "openai", apiKey: "k" }), /model name/);
  assert.throws(() => resolveAiSettings({ provider: "custom-http" }), /base URL/);
  assert.equal(resolveAiSettings({ provider: "lmstudio" }).baseUrl, "http://127.0.0.1:1234/v1");
  assert.equal(resolveAiSettings({ provider: "anthropic" }).model, "claude-opus-5-5");

  const ollama = resolveAiSettings({
    provider: "ollama",
    contextLength: 4096,
    modelSettings: { "qwen*": { contextLength: 8192 }, "qwen2.5:3b": { temperature: 0.2 } }
  });
  assert.equal(settingsFor(ollama, "qwen2.5:3b").temperature, 0.2);
  assert.equal(settingsFor(ollama, "qwen2.5:3b").contextLength, 4096);
  assert.equal(settingsFor(ollama, "qwen3:8b").contextLength, 8192);
});

test("Ollama chats natively with the model's context length", async () => {
  const provider = new OllamaProvider(
    resolveAiSettings({
      provider: "ollama",
      modelSettings: { "qwen2.5:3b": { contextLength: 8192, systemPrompt: "Be brief." } }
    })
  );
  let url = "";
  let sent: any;
  await withFetch(
    (requestUrl, init) => {
      url = requestUrl;
      sent = JSON.parse(String(init.body));
      return Response.json({
        model: "qwen2.5:3b",
        message: { content: "", tool_calls: [{ function: { name: "docker__ps", arguments: { all: true } } }] },
        done: true
      });
    },
    async () => {
      const reply = await provider.chat(toolMessages());
      assert.equal(reply.toolCalls[0].name, "docker.ps");
      assert.deepEqual(reply.toolCalls[0].arguments, { all: true });
    }
  );
  assert.equal(url, "http://127.0.0.1:11434/api/chat");
  assert.equal(sent.options.num_ctx, 8192);
  assert.equal(sent.messages[0].content, "You are Jarvis.\n\nBe brief.");
  assert.equal(sent.messages[3].tool_name, "docker__ps");

  const deltas: string[] = [];
  await withFetch(
    () =>
      new Response(
        [
          JSON.stringify({ model: "qwen2.5:3b", message: { content: "Hel" }, done: false }),
          JSON.stringify({ message: { content: "lo" }, done: false }),
          JSON.stringify({ message: { content: "" }, done: true })
        ].join("\n")
      ),
    async () => {
      const reply = await provider.chatStream({ messages: [{ role: "user", content: "hi" }] }, (text) =>
        deltas.push(text)
      );
      assert.equal(reply.content, "Hello");
    }
  );
  assert.deepEqual(deltas, ["Hel", "lo"]);
});

test("OpenAI-compatible streaming joins text and tool call pieces", async () => {
  const provider = new OpenAiCompatibleProvider(resolveAiSettings({ provider: "lmstudio", model: "local" }));
  const deltas: string[] = [];
  await withFetch(
    () =>
      sseBody([
        'data: {"model":"local","choices":[{"delta":{"content":"On it"}}]}',
        "",
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"docker__ps","arguments":"{\\"al"}}]}}]}',
        "",
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"l\\":true}"}}]}}]}',
        "",
        "data: [DONE]"
      ]),
    async () => {
      const reply = await provider.chatStream(toolMessages(), (text) => deltas.push(text));
      assert.equal(reply.content, "On it");
      assert.equal(reply.toolCalls[0].id, "call_1");
      assert.equal(reply.toolCalls[0].name, "docker.ps");
      assert.deepEqual(reply.toolCalls[0].arguments, { all: true });
    }
  );
  assert.deepEqual(deltas, ["On it"]);
});

test("Anthropic gets tool results in one message and its turns replayed", async () => {
  const provider = new AnthropicProvider(resolveAiSettings({ provider: "anthropic", apiKey: "test-key" }));
  let sent: any;
  let headers: Headers | undefined;
  const event = (type: string, data: object) => [`event: ${type}`, `data: ${JSON.stringify({ type, ...data })}`, ""];
  const deltas: string[] = [];

  await withFetch(
    (_url, init) => {
      sent = JSON.parse(String(init.body));
      headers = new Headers(init.headers);
      return sseBody([
        ...event("message_start", {
          message: {
            id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [],
            stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }
          }
        }),
        ...event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
        ...event("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Checking" } }),
        ...event("content_block_stop", { index: 0 }),
        ...event("content_block_start", {
          index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "docker__ps", input: {} }
        }),
        ...event("content_block_delta", { index: 1, delta: { type: "input_json_delta", partial_json: '{"all":true}' } }),
        ...event("content_block_stop", { index: 1 }),
        ...event("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 5 } }),
        ...event("message_stop", {})
      ]);
    },
    async () => {
      const reply = await provider.chatStream(toolMessages(), (text) => deltas.push(text));
      assert.equal(reply.content, "Checking");
      assert.equal(reply.toolCalls[0].name, "docker.ps");
      assert.deepEqual(reply.toolCalls[0].arguments, { all: true });
      assert.equal((reply.providerData?.content as unknown[]).length, 2);

      // A turn this provider produced goes back exactly as it came.
      const next = toolMessages();
      next.messages[2] = { ...next.messages[2], providerData: reply.providerData };
      await provider.chat(next).catch(() => undefined);
      assert.deepEqual(sent.messages[1].content, reply.providerData?.content);
    }
  );

  assert.deepEqual(deltas, ["Checking"]);
  assert.equal(sent.system, "You are Jarvis.");
  assert.equal(sent.tools[0].name, "docker__ps");
  assert.equal(sent.temperature, undefined);
  assert.equal(sent.fallbacks, "default");
  assert.equal(sent.thinking.block_binding.prefix_mismatch_behavior, "drop_block");
  assert.match(headers?.get("anthropic-beta") ?? "", /thinking-binding-controls-2026-08-01/);
  const results = sent.messages[2];
  assert.equal(results.role, "user");
  assert.deepEqual(results.content.map((block: any) => block.tool_use_id), ["call_a", "call_b"]);
  assert.equal(results.content[1].is_error, true);
});

test("custom HTTP fills its template and reads the reply path", async () => {
  const provider = new CustomHttpProvider(
    resolveAiSettings({
      provider: "custom-http",
      baseUrl: "http://127.0.0.1:9999/generate",
      model: "house-model",
      requestTemplate: '{"model":"{{model}}","input":"{{messages}}","t":"{{temperature}}","q":"Q: {{prompt}}"}',
      responsePath: "data.0.text"
    })
  );
  let sent: any;
  await withFetch(
    (_url, init) => {
      sent = JSON.parse(String(init.body));
      return Response.json({ data: [{ text: " hi there " }] });
    },
    async () => {
      const reply = await provider.chat({ messages: [{ role: "user", content: "hello" }] });
      assert.equal(reply.content, "hi there");
    }
  );
  assert.deepEqual(sent, {
    model: "house-model",
    input: [{ role: "user", content: "hello" }],
    t: 0.7,
    q: "Q: hello"
  });
});

test("fallback routing moves on until a provider answers", async () => {
  const failing: AiProvider = {
    id: "down",
    async chat() {
      throw new Error("connection refused");
    },
    async chatStream(_request, onDelta) {
      onDelta("partial");
      throw new Error("dropped");
    },
    async health() {
      return { ok: false, detail: "down" };
    }
  };
  const router = new FallbackProvider([failing, ai]);
  const reply = await router.chat({ messages: [{ role: "user", content: "hi" }] });
  assert.equal(reply.provider, "fake");
  assert.match(reply.fallbackFrom?.[0] ?? "", /connection refused/);
  assert.equal((await router.health()).ok, true);
  // Once text has streamed, a failure is reported rather than mixing two replies.
  await assert.rejects(router.chatStream({ messages: [{ role: "user", content: "hi" }] }, () => {}), /dropped/);
});

test("chat streams as server-sent events and providers can be tested", async () => {
  const response = await app.inject({ method: "POST", url: "/api/v1/chat/stream", payload: { message: "hello" } });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers["content-type"] as string, /text\/event-stream/);
  assert.match(response.body, /event: delta\ndata: \{"text":"done","step":0\}/);
  assert.match(response.body, /event: done\ndata: .*"conversationId"/);

  const test = await post("/api/v1/ai/test", {});
  assert.equal(test.body.ok, true);
  assert.equal(test.body.results[0].chat.text, "done");
  const providers = await app.inject({ url: "/api/v1/ai/providers" });
  assert.ok(providers.json().presets.some((preset: { id: string }) => preset.id === "anthropic"));
});

async function until(check: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("Timed out waiting");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("device rules can only make a capability stricter", async () => {
  await setPermission("utility.read", "allow");
  const setRule = async (decision: string | null) =>
    (
      await app.inject({
        method: "PATCH",
        url: "/api/v1/devices/kitchen-pi/permissions/utility.read",
        payload: { decision }
      })
    ).json();

  assert.equal((await setRule("deny")).effective, "deny");
  nextCalls = [{ id: "d1", name: "utility.time", arguments: {} }];
  const kitchen = await post("/api/v1/chat", { message: "what time is it", deviceId: "kitchen-pi" });
  assert.equal(kitchen.body.trace[0].ok, false);
  assert.match(kitchen.body.trace[0].error, /Permission denied/);

  nextCalls = [{ id: "d2", name: "utility.time", arguments: {} }];
  const desk = await post("/api/v1/chat", { message: "what time is it", deviceId: "desk" });
  assert.equal(desk.body.trace[0].ok, true);

  // A device rule cannot loosen the global one.
  await setPermission("utility.read", "ask");
  assert.equal((await setRule("allow")).effective, "ask");
  const rules = (await app.inject({ url: "/api/v1/devices/kitchen-pi/permissions" })).json().rules;
  assert.deepEqual(rules, [{ capability: "utility.read", decision: "allow", effective: "ask" }]);
  await setRule(null);
  await setPermission("utility.read", "allow");
});

test("a routine waits for approval, then carries on", async () => {
  await setPermission("files.write", "ask");
  const created = await post("/api/v1/routines", {
    name: "note it",
    actions: [
      { type: "tool", tool: "files.write_text", input: { path: "routine-note.txt", content: "from a routine" } },
      { type: "tool", tool: "notifications.send", input: { title: "routine done", body: "ok" } }
    ]
  });
  const id = created.body.routine.id;
  const notificationTitles = async () =>
    ((await app.inject({ url: "/api/v1/notifications" })).json().notifications as Array<{ title: string }>).map(
      (item) => item.title
    );

  const first = await post(`/api/v1/routines/${id}/run`, {});
  assert.equal(first.body.result.waiting, true);
  assert.equal(fs.existsSync(workspaceFile("routine-note.txt")), false);
  assert.ok((await notificationTitles()).includes('Routine "note it" needs approval'));
  assert.equal((await post(`/api/v1/routines/${id}/run`, {})).status, 400);

  const approved = await post(`/api/v1/approvals/${first.body.result.approval.id}`, { decision: "once" });
  assert.equal(approved.body.routineResumed, true);
  assert.equal(fs.readFileSync(workspaceFile("routine-note.txt"), "utf8"), "from a routine");
  await until(async () => (await notificationTitles()).includes("routine done"));

  // A denied step stops the routine and frees it to run again.
  const second = await post(`/api/v1/routines/${id}/run`, {});
  await post(`/api/v1/approvals/${second.body.result.approval.id}`, { decision: "deny" });
  await until(async () => (await post(`/api/v1/routines/${id}/run`, {})).body.result?.waiting === true);
});

test("plugins declare dependencies and manifests", async () => {
  const { PluginRegistry } = await import("../src/plugins/plugin-registry.js");
  const { JarvisDatabase } = await import("../src/storage/database.js");
  const { satisfies, pluginManifestSchema } = await import("../src/plugins/manifest.js");

  assert.ok(satisfies("1.4.2", "^1.2.0"));
  assert.ok(!satisfies("2.0.0", "^1.2.0"));
  assert.ok(satisfies("0.2.5", "~0.2.1"));
  assert.ok(!satisfies("0.3.0", "^0.2.0"));
  assert.ok(satisfies("1.0.0", ">=0.9.0 <2.0.0"));
  assert.ok(satisfies("3.1.0", "^1.0.0 || ^3.0.0"));

  const database = new JarvisDatabase();
  const registry = new PluginRegistry(database);
  const ping = { name: "test.ping", description: "", capability: "test.read", execute: async () => "pong" };
  registry.register({ id: "test-base", name: "Base", version: "1.2.0", tools: [] });
  registry.register({ id: "test-addon", name: "Addon", version: "0.1.0", tools: [ping], dependencies: { "test-base": "^1.0.0" } });
  registry.register({
    id: "test-picky",
    name: "Picky",
    version: "0.1.0",
    tools: [],
    dependencies: { "test-base": "^2.0.0", "test-missing": "*" }
  });

  assert.equal(registry.isEnabled("test-addon"), true);
  assert.deepEqual(registry.problems("test-picky"), ["needs test-base ^2.0.0, found 1.2.0", "needs plugin test-missing *"]);
  assert.deepEqual(registry.setEnabled("test-base", false).affected, ["test-addon"]);
  assert.equal(registry.isEnabled("test-addon"), false);
  assert.deepEqual(registry.tools(), []);
  assert.throws(() => registry.setEnabled("test-picky", true), /Cannot enable test-picky/);
  registry.setEnabled("test-base", true);
  assert.throws(
    () =>
      registry.register({
        id: "test-future",
        name: "Future",
        version: "1.0.0",
        tools: [],
        manifest: pluginManifestSchema.parse({ id: "test-future", name: "Future", version: "1.0.0", jarvis: ">=99.0.0" })
      }),
    /needs Jarvis >=99.0.0/
  );
  database.close();

  const schema = (await app.inject({ url: "/api/v1/plugins/manifest-schema" })).json();
  assert.ok(schema.definitions.JarvisPluginManifest);
  const manifest = (await app.inject({ url: "/api/v1/plugins/weather/manifest" })).json();
  assert.equal(manifest.id, "weather");
  assert.ok(manifest.capabilities.includes("weather.read"));
});

test("external plugins load from a folder and update from a verified zip", async () => {
  const { createHash } = await import("node:crypto");
  const JSZip = (await import("jszip")).default;
  const { loadExternalPlugins, checkForUpdate, installUpdate } = await import("../src/plugins/external.js");

  const root = path.join(temp, "plugins");
  const folder = path.join(root, "greeter");
  fs.mkdirSync(folder, { recursive: true });
  const manifest = (version: string) =>
    JSON.stringify({
      id: "greeter",
      name: "Greeter",
      version,
      main: "index.mjs",
      capabilities: ["greeter.read"],
      updateUrl: "http://plugins.test/greeter.json"
    });
  const code = (greeting: string) =>
    `export function createPlugin() { return { tools: [{ name: "greeter.hello", description: "Say hello", capability: "greeter.read", execute: async () => "${greeting}" }] }; }`;
  fs.writeFileSync(path.join(folder, "jarvis-plugin.json"), manifest("1.0.0"));
  fs.writeFileSync(path.join(folder, "index.mjs"), code("hello"));
  fs.mkdirSync(path.join(root, "broken"));
  fs.writeFileSync(path.join(root, "broken", "jarvis-plugin.json"), JSON.stringify({ id: "Bad Id" }));

  const loaded = await loadExternalPlugins(root, {});
  assert.equal(loaded.plugins.length, 1);
  assert.equal(loaded.errors.length, 1);
  const [plugin] = loaded.plugins;
  assert.equal(await plugin.tools[0].execute({}), "hello");

  const zip = new JSZip();
  zip.file("greeter/jarvis-plugin.json", manifest("1.1.0"));
  zip.file("greeter/index.mjs", code("hello again"));
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  await withFetch(
    (url) =>
      url.endsWith("greeter.json")
        ? Response.json({ version: "1.1.0", url: "http://plugins.test/greeter-1.1.0.zip", sha256 })
        : new Response(bytes),
    async () => {
      const update = await checkForUpdate(plugin);
      assert.equal(update.available, true);
      await assert.rejects(installUpdate(plugin, { ...update.release!, sha256: "0".repeat(64) }), /sha256/);
      assert.equal((await installUpdate(plugin, update.release!)).to, "1.1.0");
    }
  );

  const reloaded = await loadExternalPlugins(root, {});
  assert.equal(reloaded.plugins[0].version, "1.1.0");
  assert.equal(await reloaded.plugins[0].tools[0].execute({}), "hello again");
  assert.ok(fs.readdirSync(root).some((name) => name.startsWith(".greeter.backup-")));
});

test("webhook sources are managed through the API", async () => {
  const created = await post("/api/v1/webhooks/sources", { name: "ci" });
  assert.equal(created.status, 200);
  const send = (secret: string) =>
    app.inject({
      method: "POST",
      url: "/api/v1/webhooks/in/ci",
      headers: { "x-jarvis-webhook-secret": secret },
      payload: { build: "green" }
    });
  assert.equal((await send("wrong")).statusCode, 401);
  assert.equal((await send(created.body.secret)).statusCode, 202);
  assert.equal((await post("/api/v1/secrets", { name: "webhook.in.ci", value: "x" })).status, 400);
  const sources = (await app.inject({ url: "/api/v1/webhooks/sources" })).json().sources;
  assert.ok(sources.some((source: { name: string }) => source.name === "ci"));
});

test("integration status, logs and capabilities are reported", async () => {
  const list = (await app.inject({ url: "/api/v1/integrations" })).json().integrations;
  const homeAssistant = list.find((item: { id: string }) => item.id === "home-assistant");
  assert.equal(homeAssistant.state, "disabled");
  assert.equal(homeAssistant.mock, false);

  assert.equal((await post("/api/v1/integrations/home-assistant/reconnect", {})).body.ok, true);
  const logs = (await app.inject({ url: "/api/v1/integrations/home-assistant/logs" })).json().logs;
  assert.ok(logs.some((entry: { message: string }) => entry.message === "Reconnect requested"));

  const capabilities = (await app.inject({ url: "/api/v1/capabilities" })).json().capabilities;
  const weather = capabilities.find((item: { capability: string }) => item.capability === "weather.read");
  assert.ok(weather.tools.includes("weather.current"));
  assert.equal(weather.available, true);
  const smartHome = capabilities.find((item: { capability: string }) => item.capability === "smart-home.control");
  assert.ok(smartHome.integrations.includes("home-assistant"));
});

test("SSH, Shelly and Tasmota passwords come from the vault first", async () => {
  const { SshIntegration } = await import("../src/integrations/ssh.js");
  const { TasmotaIntegration } = await import("../src/integrations/lan-smart-home.js");
  const { deviceSecretName } = await import("../src/security/credentials.js");

  assert.equal(deviceSecretName("SSH_PASSWORD", "nas-box"), "SSH_PASSWORD_NAS_BOX");
  const vault: Record<string, string> = { SSH_PASSWORD_NAS: "from-vault" };
  const ssh = new SshIntegration(
    {
      nas: { host: "10.0.0.2", username: "pi", password: "from-env" },
      pi: { host: "10.0.0.3", username: "pi", password: "from-env" }
    },
    (alias, kind) => (kind === "password" ? vault[deviceSecretName("SSH_PASSWORD", alias)] ?? "" : "")
  );
  assert.deepEqual(ssh.listHosts().map((host) => host.passwordSource), ["vault", "env"]);

  let url = "";
  const tasmota = new TasmotaIntegration(
    { desk: { url: "http://10.0.0.9", username: "admin", password: "env-pass" } },
    () => "vault-pass"
  );
  await withFetch(
    (requestUrl) => {
      url = requestUrl;
      return Response.json({ POWER: "ON" });
    },
    async () => {
      await tasmota.power("desk", true);
    }
  );
  assert.match(url, /password=vault-pass/);
  assert.equal(tasmota.list()[0].passwordSource, "vault");
});

test("satellites become speakers and the media routes answer", async () => {
  await post("/api/v1/satellite/state", { state: "idle", deviceId: "kitchen" });
  const status = (await app.inject({ url: "/api/v1/media/status" })).json();
  assert.equal(status.state, "stopped");
  assert.ok(status.speakers.some((speaker: { id: string; kind: string }) => speaker.id === "kitchen" && speaker.kind === "satellite"));
  assert.ok(status.speakers.some((speaker: { id: string }) => speaker.id === "core"));

  assert.equal((await post("/api/v1/media/pause", {})).status, 200, "pausing nothing is fine");
  const next = await post("/api/v1/media/next", {});
  assert.equal(next.status, 400);
  assert.match(next.body.error, /Nothing is queued/);
  assert.equal((await post("/api/v1/media/explode", {})).status, 404);
  assert.equal((await post("/api/v1/satellite/media", { event: "ended" })).status, 400);
  assert.equal((await post("/api/v1/satellite/media", { deviceId: "kitchen", event: "ended" })).body.ok, true);
  assert.equal((await app.inject({ url: "/api/v1/media/tracks/nope/stream" })).statusCode, 404);
});

test("a satellite gets pending approvals with its spoken reply", async () => {
  await setPermission("files.write", "ask");
  nextCalls = [{ id: "s1", name: "files.write_text", arguments: { path: "voice.txt", content: "hi" } }];
  const { status, body } = await post("/api/v1/satellite/transcript", { text: "write a file", respond: true, deviceId: "kitchen" });
  assert.equal(status, 200);
  assert.equal(body.approvals.length, 1);
  assert.equal(body.approvals[0].tool, "files.write_text");
  assert.ok(body.approvals[0].id);
  assert.equal(body.approvals[0].input, undefined, "only what a satellite needs to ask");
  assert.equal((await post(`/api/v1/approvals/${body.approvals[0].id}`, { decision: "once", deviceId: "kitchen" })).body.ok, true);
  assert.equal(fs.readFileSync(workspaceFile("voice.txt"), "utf8"), "hi");
});

test("alarm and timer announcements say what kind they are", () => {
  const events = new EventBus();
  const kinds: unknown[] = [];
  events.subscribe((event) => event.type === "voice.announce" && kinds.push((event.payload as { kind?: string }).kind));
  const alerts = new AlertService({ createNotification: () => ({}) } as any, events, async () => {});
  alerts.start();
  events.publish("alarm.fired", { name: "Wake", sound: "birds" });
  events.publish("timer.finished", { name: "tea" });
  events.publish("reminder.fired", { text: "bins" });
  alerts.stop();
  assert.deepEqual(kinds, ["alarm", "timer", "reminder"]);
});
