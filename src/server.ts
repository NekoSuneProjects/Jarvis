import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { config } from "./config.js";
import { BrowserAutomation } from "./browser/automation.js";
import type { AiProvider, ChatMessage } from "./ai/types.js";
import { AlertService, announce } from "./assistant/alerts.js";
import { AssistantStore } from "./assistant/store.js";
import { JarvisAgent } from "./agent/jarvis-agent.js";
import { Scheduler } from "./assistant/scheduler.js";
import { RoutineEngine } from "./assistant/routine-engine.js";
import { EventBus } from "./events/event-bus.js";
import { DeviceRegistry } from "./devices/device-registry.js";
import { DiscoveryService } from "./devices/discovery.js";
import { IntegrationManager } from "./integrations/manager.js";
import { HomeAssistantIntegration } from "./integrations/home-assistant.js";
import { MqttIntegration } from "./integrations/mqtt.js";
import {
  APPROVAL_DECISIONS,
  ApprovalManager,
  type ApprovalDecision
} from "./permissions/approval-manager.js";
import { ApprovalRequiredError, PermissionManager } from "./permissions/permission-manager.js";
import { createAssistantPlugin } from "./plugins/assistant-plugin.js";
import { androidPlugin } from "./plugins/android-plugin.js";
import { createBrowserPlugin } from "./plugins/browser-plugin.js";
import { createDiscordPlugin } from "./plugins/discord-plugin.js";
import { createDiscoveryPlugin } from "./plugins/discovery-plugin.js";
import { documentsPlugin } from "./plugins/documents-plugin.js";
import { createDevicesPlugin } from "./plugins/devices-plugin.js";
import { computerPlugin } from "./plugins/computer-plugin.js";
import { desktopInputPlugin } from "./plugins/desktop-input-plugin.js";
import { dockerPlugin } from "./plugins/docker-plugin.js";
import { filesPlugin } from "./plugins/files-plugin.js";
import { createGithubPlugin } from "./plugins/github-plugin.js";
import { createGooglePlugin } from "./plugins/google-plugin.js";
import { createHomeAssistantPlugin } from "./plugins/home-assistant-plugin.js";
import { createMemoryPlugin } from "./plugins/memory-plugin.js";
import { createNotificationsPlugin } from "./plugins/notifications-plugin.js";
import { createNativeNotificationPlugin, nativeNotify } from "./plugins/native-notification-plugin.js";
import { createMqttPlugin } from "./plugins/mqtt-plugin.js";
import { monitoringPlugin } from "./plugins/monitoring-plugin.js";
import { createMediaServersPlugin } from "./plugins/media-servers-plugin.js";
import { createLanSmartHomePlugin } from "./plugins/lan-smart-home-plugin.js";
import { createSearchPlugin } from "./plugins/search-plugin.js";
import { powerPlugin } from "./plugins/power-plugin.js";
import { createSpotifyPlugin } from "./plugins/spotify-plugin.js";
import { shellPlugin } from "./plugins/shell-plugin.js";
import { createSshPlugin } from "./plugins/ssh-plugin.js";
import { createWeatherPlugin } from "./plugins/weather-plugin.js";
import { utilitiesPlugin } from "./plugins/utilities-plugin.js";
import { createYoutubePlugin } from "./plugins/youtube-plugin.js";
import { createVoicePlugin } from "./plugins/voice-plugin.js";
import { wolPlugin } from "./plugins/wol-plugin.js";
import { windowPlugin } from "./plugins/window-plugin.js";
import { PiperTtsProvider } from "./voice/piper.js";
import { EdgeTtsProvider } from "./voice/edge-tts.js";
import { SpeechService, speakable } from "./voice/speech.js";
import { PluginRegistry } from "./plugins/plugin-registry.js";
import { systemPlugin } from "./plugins/system-plugin.js";
import { JarvisDatabase } from "./storage/database.js";
import { Credentials } from "./security/credentials.js";
import { OAuthManager, isOAuthProvider } from "./security/oauth.js";
import { SecretVault } from "./security/secret-vault.js";
import { ToolRouter } from "./tools/tool-router.js";
import { openUrl } from "./utils/launch.js";
import { workspacePath } from "./utils/workspace-path.js";

export async function createServer(ai: AiProvider) {
  const app = Fastify({ logger: true });
  await app.register(websocket);

  const database = new JarvisDatabase();
  const store = new AssistantStore(database);
  const secrets = new SecretVault(database, config.dataDir, config.secretKey);
  const events = new EventBus();
  const credentials = new Credentials(secrets);
  const oauth = new OAuthManager(secrets, credentials, events, config.port);
  const devices = new DeviceRegistry(database);
  const discovery = new DiscoveryService();
  const scheduler = new Scheduler(store, events);
  const alerts = new AlertService(store, events, nativeNotify);
  const permissions = new PermissionManager(database);
  const approvals = new ApprovalManager();
  const plugins = new PluginRegistry(database);
  const tools = new ToolRouter(permissions, plugins);
  const integrations = new IntegrationManager();
  const routines = new RoutineEngine(store, tools, events);
  const agent = new JarvisAgent(ai, tools, events, store, approvals);

  const browser = new BrowserAutomation();
  const assistantPlugin = createAssistantPlugin(store);
  const browserPlugin = createBrowserPlugin(browser);
  const devicesPlugin = createDevicesPlugin(devices);
  const discoveryPlugin = createDiscoveryPlugin(discovery);
  const discordPlugin = createDiscordPlugin(credentials);
  const githubPlugin = createGithubPlugin(credentials);
  const googlePlugin = createGooglePlugin(oauth.source("google"));
  const memoryPlugin = createMemoryPlugin(store);
  const mediaServersPlugin = createMediaServersPlugin(credentials);
  const lanSmartHomePlugin = createLanSmartHomePlugin(credentials);
  const notificationsPlugin = createNotificationsPlugin(store, events);
  const nativeNotificationPlugin = createNativeNotificationPlugin(store, events);
  const searchPlugin = createSearchPlugin();
  const weatherPlugin = createWeatherPlugin();
  const youtubePlugin = createYoutubePlugin();
  const spotifyPlugin = createSpotifyPlugin(oauth.source("spotify"));
  const sshPlugin = createSshPlugin();
  const builtInPlugins = [
    systemPlugin,
    assistantPlugin,
    androidPlugin,
    browserPlugin,
    computerPlugin,
    desktopInputPlugin,
    devicesPlugin,
    discoveryPlugin,
    discordPlugin,
    documentsPlugin,
    filesPlugin,
    githubPlugin,
    googlePlugin,
    memoryPlugin,
    mediaServersPlugin,
    lanSmartHomePlugin,
    monitoringPlugin,
    nativeNotificationPlugin,
    notificationsPlugin,
    powerPlugin,
    dockerPlugin,
    wolPlugin,
    searchPlugin,
    shellPlugin,
    weatherPlugin,
    windowPlugin,
    youtubePlugin,
    utilitiesPlugin,
    createVoicePlugin(events),
    spotifyPlugin,
    sshPlugin
  ];

  for (const plugin of builtInPlugins) {
    plugins.register(plugin);
    tools.registerMany(plugin.tools, plugin.id);
  }

  const piper = new PiperTtsProvider();
  const edgeTts = new EdgeTtsProvider();
  const speechDir = path.resolve(config.dataDir, "tts");
  const speech = new SpeechService(piper, edgeTts, speechDir);

  app.addHook("onRequest", async (request, reply) => {
    if (!config.apiToken) return;
    if (request.url === "/health") return;

    // The provider redirects a browser here; the one-time state value protects it.
    if (request.url.startsWith("/oauth/callback/")) return;

    // Remote agents have their own per-device bearer tokens.
    if (request.url.startsWith("/api/v1/agents/")) return;

    const authorization = request.headers.authorization ?? "";
    const bearer = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";
    const queryToken =
      typeof (request.query as any)?.token === "string"
        ? (request.query as any).token
        : "";

    if (bearer !== config.apiToken && queryToken !== config.apiToken) {
      return reply.code(401).send({
        ok: false,
        error: "Jarvis API authentication required"
      });
    }
  });

  const homeAssistant = new HomeAssistantIntegration({
    baseUrl: config.homeAssistant.url,
    token: credentials.get("HOME_ASSISTANT_TOKEN")
  });

  const mqtt = new MqttIntegration(
    {
      url: config.mqtt.url,
      username: config.mqtt.username,
      password: credentials.get("MQTT_PASSWORD")
    },
    events
  );

  integrations.register(homeAssistant);
  integrations.register(mqtt);

  const homeAssistantPlugin = createHomeAssistantPlugin(homeAssistant);
  const mqttPlugin = createMqttPlugin(mqtt);
  plugins.register(homeAssistantPlugin);
  plugins.register(mqttPlugin);
  tools.registerMany(homeAssistantPlugin.tools, homeAssistantPlugin.id);
  tools.registerMany(mqttPlugin.tools, mqttPlugin.id);

  discovery.advertise(config.port);
  alerts.start();
  scheduler.start();
  routines.start();
  void integrations.connectEnabled();

  app.addHook("onClose", async () => {
    scheduler.stop();
    alerts.stop();
    routines.stop();
    discovery.close();
    await integrations.disconnectAll();
    await browser.close();
    database.close();
  });

  app.get("/health", async () => {
    const aiHealth = await ai.health();

    return {
      ok: true,
      service: "nekosune-jarvis",
      assistant: config.assistantName,
      ai: {
        provider: ai.id,
        ...aiHealth
      },
      integrations: integrations.list().map((item) => ({
        id: item.id,
        state: item.state
      }))
    };
  });

  app.get("/api/v1/events", { websocket: true }, (socket) => {
    const unsubscribe = events.subscribe((event) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(event));
      }
    });

    socket.on("close", unsubscribe);
  });

  app.get("/api/v1/permissions", async () => ({
    permissions: permissions.list()
  }));

  // Calling these endpoints is itself the user's approval, so "ask" passes and "deny" blocks.
  app.get("/api/v1/secrets", async () => {
    permissions.assertAllowed("secrets.manage", true);
    return {
      secrets: (secrets.list() as Array<{ name: string }>).filter(
        (item) => !item.name.startsWith("oauth.")
      )
    };
  });

  app.post<{ Body: { name: string; value: string } }>(
    "/api/v1/secrets",
    async (request, reply) => {
      try {
        permissions.assertAllowed("secrets.manage", true);
        const name = request.body.name.trim();
        if (!name) {
          return reply.code(400).send({ error: "Secret name is required" });
        }
        if (name.startsWith("oauth.")) {
          return reply.code(400).send({ error: "oauth.* names are reserved for sign-in tokens" });
        }
        const entry = secrets.set(name, request.body.value);
        store.audit("api", "secret.set", { name });
        events.publish("secret.updated", { name });
        return { ok: true, secret: entry };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Secret update failed";
        return reply.code(message.startsWith("Permission") ? 403 : 400).send({
          ok: false,
          error: message
        });
      }
    }
  );

  app.delete<{ Params: { name: string } }>(
    "/api/v1/secrets/:name",
    async (request, reply) => {
      try {
        permissions.assertAllowed("secrets.manage", true);
        const ok = secrets.delete(request.params.name);
        if (ok) {
          store.audit("api", "secret.delete", { name: request.params.name });
          events.publish("secret.deleted", { name: request.params.name });
        }
        return { ok };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Secret delete failed";
        return reply.code(message.startsWith("Permission") ? 403 : 400).send({
          ok: false,
          error: message
        });
      }
    }
  );

  app.get("/api/v1/oauth", async () => ({ providers: oauth.status() }));

  app.post<{ Params: { provider: string }; Body: { open?: boolean } | null }>(
    "/api/v1/oauth/:provider/start",
    async (request, reply) => {
      const { provider } = request.params;
      if (!isOAuthProvider(provider)) {
        return reply.code(404).send({ ok: false, error: "Unknown sign-in provider" });
      }
      let url: string;
      try {
        url = oauth.start(provider);
      } catch (error) {
        return reply.code(400).send({
          ok: false,
          error: error instanceof Error ? error.message : "Sign-in failed"
        });
      }
      // The redirect goes to 127.0.0.1, so the browser has to be on this computer.
      const opened = request.body?.open === true
        ? await openUrl(url).then(() => true, () => false)
        : false;
      return { ok: true, url, opened };
    }
  );

  app.delete<{ Params: { provider: string } }>(
    "/api/v1/oauth/:provider",
    async (request, reply) => {
      const { provider } = request.params;
      if (!isOAuthProvider(provider)) {
        return reply.code(404).send({ ok: false, error: "Unknown sign-in provider" });
      }
      store.audit("api", "oauth.disconnect", { provider });
      return { ok: await oauth.disconnect(provider) };
    }
  );

  app.get<{
    Params: { provider: string };
    Querystring: { state?: string; code?: string; error?: string };
  }>("/oauth/callback/:provider", async (request, reply) => {
    // Plain text, because the error can contain text from the provider.
    reply.type("text/plain; charset=utf-8");
    const { provider } = request.params;
    if (!isOAuthProvider(provider)) return reply.code(404).send("Unknown sign-in provider");
    try {
      await oauth.finish(provider, request.query);
      store.audit("api", "oauth.connect", { provider });
      return "Jarvis is connected. You can close this tab.";
    } catch (error) {
      return reply
        .code(400)
        .send(`Jarvis could not connect: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  });

  app.get<{ Querystring: { limit?: string; actor?: string; action?: string } }>(
    "/api/v1/audit",
    async (request) => ({
      entries: store.listAudit(
        Math.max(1, Math.min(1000, Number(request.query.limit ?? 200))),
        request.query.actor,
        request.query.action
      )
    })
  );

  app.patch<{ Params: { capability: string }; Body: { decision: "allow" | "ask" | "deny" } }>(
    "/api/v1/permissions/:capability",
    async (request, reply) => {
      if (!["allow", "ask", "deny"].includes(request.body?.decision)) {
        return reply.code(400).send({ ok: false, error: "decision must be allow, ask or deny" });
      }
      permissions.set(request.params.capability, request.body.decision);
      store.audit("api", "permission.update", {
        capability: request.params.capability,
        decision: request.body.decision
      });
      events.publish("permission.updated", {
        capability: request.params.capability,
        decision: request.body.decision
      });
      return { ok: true };
    }
  );

  app.get("/api/v1/approvals", async () => ({ approvals: approvals.list() }));

  app.post<{ Params: { id: string }; Body: { decision: ApprovalDecision } }>(
    "/api/v1/approvals/:id",
    async (request, reply) => {
      const decision = request.body?.decision;
      if (!APPROVAL_DECISIONS.includes(decision)) {
        return reply.code(400).send({ ok: false, error: "decision must be once, always or deny" });
      }

      const approval = approvals.take(request.params.id);
      if (!approval) {
        return reply.code(404).send({ ok: false, error: "Approval not found or expired" });
      }

      store.audit("api", `approval.${decision}`, approval);
      const note = (text: string) => {
        if (approval.conversationId) {
          store.appendConversationMessage(approval.conversationId, "assistant", text);
        }
      };

      if (decision === "deny") {
        note(`[${approval.tool} was denied by the user and did not run.]`);
        events.publish("approval.resolved", { id: approval.id, tool: approval.tool, decision });
        return { ok: true, decision };
      }

      // "always" must not be able to lift a rule that was set to deny in the meantime.
      if (decision === "always" && permissions.get(approval.capability) === "ask") {
        permissions.set(approval.capability, "allow");
        events.publish("permission.updated", {
          capability: approval.capability,
          decision: "allow"
        });
      }

      try {
        const result = await tools.execute(approval.tool, approval.input, { approved: true });
        store.audit(approval.actor, `tool:${approval.tool}`, approval.input);
        note(
          `[${approval.tool} was approved and ran. Result: ${(JSON.stringify(result) ?? "none").slice(0, 4000)}]`
        );
        events.publish("approval.resolved", {
          id: approval.id,
          tool: approval.tool,
          decision,
          ok: true
        });
        return { ok: true, decision, result };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Tool execution failed";
        note(`[${approval.tool} was approved but failed: ${message}]`);
        events.publish("approval.resolved", {
          id: approval.id,
          tool: approval.tool,
          decision,
          ok: false,
          error: message
        });
        return { ok: false, decision, error: message };
      }
    }
  );

  app.get("/api/v1/plugins", async () => ({
    plugins: plugins.listStatus().map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      enabled: plugin.enabled,
      tools: plugin.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        capability: tool.capability
      }))
    }))
  }));

  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/api/v1/plugins/:id",
    async (request, reply) => {
      try {
        plugins.setEnabled(request.params.id, request.body.enabled);
        store.audit("api", "plugin.enabled", {
          pluginId: request.params.id,
          enabled: request.body.enabled
        });
        events.publish("plugin.updated", {
          pluginId: request.params.id,
          enabled: request.body.enabled
        });
        return { ok: true };
      } catch (error) {
        return reply.code(404).send({
          ok: false,
          error: error instanceof Error ? error.message : "Plugin update failed"
        });
      }
    }
  );

  app.get("/api/v1/integrations", async () => ({
    integrations: await Promise.all(
      integrations.list().map(async (item) => ({
        id: item.id,
        name: item.name,
        state: item.state,
        capabilities: item.capabilities,
        health: await item.health()
      }))
    )
  }));

  app.get("/api/v1/tools", async () => ({
    tools: tools.list()
  }));

  app.get("/api/v1/ai/models", async (_request, reply) => {
    if (!ai.models) {
      return reply.code(501).send({
        error: "AI provider does not support model discovery"
      });
    }

    return {
      provider: ai.id,
      selected: config.ai.model,
      models: await ai.models()
    };
  });

  app.post<{ Body: { input: string | string[]; model?: string } }>(
    "/api/v1/ai/embeddings",
    async (request, reply) => {
      if (!ai.embeddings) {
        return reply.code(501).send({
          error: "AI provider does not support embeddings"
        });
      }

      return ai.embeddings(request.body.input, request.body.model);
    }
  );

  app.post<{
    Body: {
      prompt: string;
      images: string[];
      model?: string;
    };
  }>("/api/v1/ai/vision", async (request, reply) => {
    if (!ai.vision) {
      return reply.code(501).send({
        error: "AI provider does not support vision"
      });
    }

    const mimeFor = (filename: string) => {
      const lower = filename.toLowerCase();
      if (lower.endsWith(".png")) return "image/png";
      if (lower.endsWith(".webp")) return "image/webp";
      if (lower.endsWith(".gif")) return "image/gif";
      return "image/jpeg";
    };

    const images = await Promise.all(
      request.body.images.map(async (relative) => ({
        mimeType: mimeFor(relative),
        base64: (await fs.readFile(workspacePath(relative))).toString("base64")
      }))
    );

    return ai.vision(request.body.prompt, images, request.body.model);
  });

  app.get("/api/v1/voice", async () => ({
    providers: [
      {
        id: piper.id,
        available: await piper.available(),
        offline: true
      },
      {
        id: edgeTts.id,
        available: await edgeTts.available(),
        offline: false
      }
    ]
  }));

  app.get("/api/v1/voice/edge/voices", async (_request, reply) => {
    try {
      return { voices: await edgeTts.voices() };
    } catch (error) {
      return reply.code(503).send({
        voices: [],
        error: error instanceof Error ? error.message : "Unable to list voices"
      });
    }
  });

  app.post<{
    Body: {
      text: string;
      provider?: "piper" | "edge";
      outputPath?: string;
      voice?: string;
      rate?: string;
      pitch?: string;
      volume?: string;
    };
  }>("/api/v1/voice/tts", async (request, reply) => {
    try {
      const provider = request.body.provider ?? (
        await piper.available() ? "piper" : "edge"
      );
      // Only the file name is used, so callers cannot write outside the TTS folder.
      const outputPath = path.join(
        speechDir,
        path.basename(request.body.outputPath ?? (provider === "edge" ? "output.mp3" : "output.wav"))
      );
      const selected = provider === "edge" ? edgeTts : piper;
      const result = await selected.synthesize({
        text: request.body.text,
        outputPath,
        voice: request.body.voice,
        rate: request.body.rate,
        pitch: request.body.pitch,
        volume: request.body.volume
      });
      events.publish("voice.tts.completed", {
        provider,
        ...result
      });
      return { ok: true, provider, ...result };
    } catch (error) {
      return reply.code(503).send({
        ok: false,
        error: error instanceof Error ? error.message : "TTS failed"
      });
    }
  });

  app.post<{ Body: { text?: string } }>("/api/v1/voice/speak", async (request, reply) => {
    const text = speakable(String(request.body?.text ?? ""));
    if (!text) return reply.code(400).send({ ok: false, error: "text is required" });
    try {
      const audio = await speech.audio(text);
      return reply.type(audio.mimeType).send(audio.data);
    } catch (error) {
      request.log.warn(error, "Speech failed");
      return reply.code(503).send({
        ok: false,
        error: "No working text-to-speech. Set PIPER_MODEL or install edge-tts."
      });
    }
  });

  app.post<{ Body: { text?: string; device?: string } }>(
    "/api/v1/announce",
    async (request, reply) => {
      const text = String(request.body?.text ?? "").trim();
      if (!text) return reply.code(400).send({ ok: false, error: "text is required" });
      announce(events, { text, device: request.body.device ?? null });
      return { ok: true };
    }
  );

  app.post<{ Body: { input?: unknown }; Params: { name: string } }>(
    "/api/v1/tools/:name/execute",
    async (request, reply) => {
      try {
        const result = await tools.execute(request.params.name, request.body?.input);
        store.audit("api", `tool:${request.params.name}`, request.body?.input);
        return { ok: true, result };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Tool execution failed";

        if (message.startsWith("Unknown tool:")) {
          return reply.code(404).send({ ok: false, error: message });
        }

        if (error instanceof ApprovalRequiredError) {
          const approval = approvals.request({
            tool: request.params.name,
            capability: error.capability,
            input: request.body?.input,
            actor: "api"
          });
          events.publish("approval.requested", approval);
          return reply.code(403).send({ ok: false, error: message, approval });
        }

        if (message.startsWith("Permission denied:")) {
          return reply.code(403).send({ ok: false, error: message });
        }

        throw error;
      }
    }
  );

  app.post<{
    Body: {
      pairingCode: string;
      name: string;
      platform: string;
      arch: string;
      capabilities?: string[];
      metadata?: Record<string, unknown>;
    };
  }>("/api/v1/agents/register", async (request, reply) => {
    try {
      const result = devices.register(request.body);
      events.publish("device.paired", {
        id: result.id,
        name: request.body.name,
        platform: request.body.platform
      });
      store.audit("device", "device.paired", {
        id: result.id,
        name: request.body.name
      });
      return result;
    } catch (error) {
      return reply.code(403).send({
        error: error instanceof Error ? error.message : "Device pairing failed"
      });
    }
  });

  app.post<{ Body: { metadata?: Record<string, unknown> } }>(
    "/api/v1/agents/heartbeat",
    async (request, reply) => {
      const deviceId = request.headers["x-jarvis-device-id"]?.toString() ?? "";
      const authorization = request.headers.authorization ?? "";
      const token = authorization.startsWith("Bearer ")
        ? authorization.slice(7)
        : "";

      if (!deviceId || !token || !devices.authenticate(deviceId, token)) {
        return reply.code(401).send({ error: "Invalid device credentials" });
      }

      devices.heartbeat(deviceId, request.body?.metadata ?? {});
      events.publish("device.heartbeat", {
        id: deviceId,
        metadata: request.body?.metadata ?? {}
      });
      return { ok: true };
    }
  );

  app.get("/api/v1/agents/commands", async (request, reply) => {
    const deviceId = request.headers["x-jarvis-device-id"]?.toString() ?? "";
    const authorization = request.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";

    if (!deviceId || !token || !devices.authenticate(deviceId, token)) {
      return reply.code(401).send({ error: "Invalid device credentials" });
    }

    return { commands: devices.pendingCommands(deviceId) };
  });

  app.post<{
    Params: { id: string };
    Body: { ok: boolean; result?: unknown };
  }>("/api/v1/agents/commands/:id/result", async (request, reply) => {
    const deviceId = request.headers["x-jarvis-device-id"]?.toString() ?? "";
    const authorization = request.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";

    if (!deviceId || !token || !devices.authenticate(deviceId, token)) {
      return reply.code(401).send({ error: "Invalid device credentials" });
    }

    const ok = devices.completeCommand(
      deviceId,
      request.params.id,
      request.body.ok,
      request.body.result ?? null
    );

    events.publish("device.command.result", {
      deviceId,
      commandId: request.params.id,
      ok: request.body.ok,
      result: request.body.result ?? null
    });

    return { ok };
  });

  app.get<{ Params: { id: string } }>("/api/v1/devices/:id/commands", async (request) => {
    permissions.assertAllowed("devices.read");
    return { commands: devices.listCommands(request.params.id) };
  });

  app.post<{
    Params: { id: string };
    Body: { command: string; args?: Record<string, unknown> };
  }>("/api/v1/devices/:id/commands", async (request, reply) => {
    try {
      permissions.assertAllowed("devices.manage");
      const command = devices.enqueueCommand(
        request.params.id,
        request.body.command,
        request.body.args ?? {}
      );
      events.publish("device.command.queued", command);
      return { ok: true, command };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to queue command";
      return reply.code(message.startsWith("Permission") ? 403 : 400).send({
        ok: false,
        error: message
      });
    }
  });

  app.get("/api/v1/devices", async () => {
    permissions.assertAllowed("devices.read");
    return { devices: devices.list() };
  });

  app.post<{ Params: { id: string } }>(
    "/api/v1/devices/:id/revoke",
    async (request, reply) => {
      try {
        permissions.assertAllowed("devices.manage");
        const ok = devices.revoke(request.params.id);
        if (ok) events.publish("device.revoked", { id: request.params.id });
        return { ok };
      } catch (error) {
        return reply.code(403).send({
          ok: false,
          error: error instanceof Error ? error.message : "Permission denied"
        });
      }
    }
  );

  app.get("/api/v1/conversations", async () => ({
    conversations: store.listConversations()
  }));

  app.get<{ Params: { id: string } }>("/api/v1/conversations/:id/messages", async (request) => ({
    messages: store.conversationMessages(request.params.id, 100)
  }));

  app.get<{ Querystring: { category?: string } }>("/api/v1/memories", async (request) => {
    permissions.assertAllowed("memory.read");
    return { memories: store.listMemories(request.query.category) };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/memories/:id", async (request, reply) => {
    try {
      permissions.assertAllowed("memory.write");
      return { ok: store.forgetMemory(Number(request.params.id)) };
    } catch (error) {
      return reply.code(403).send({
        ok: false,
        error: error instanceof Error ? error.message : "Memory permission denied"
      });
    }
  });

  app.get("/api/v1/notes", async () => ({ notes: store.listNotes() }));
  app.post<{ Body: { title: string; body?: string; tags?: string[] } }>("/api/v1/notes", async (request) => ({
    note: store.createNote(request.body.title, request.body.body ?? "", request.body.tags ?? [])
  }));
  app.delete<{ Params: { id: string } }>("/api/v1/notes/:id", async (request) => ({
    ok: store.deleteNote(Number(request.params.id))
  }));

  app.get<{ Params: { name: string } }>("/api/v1/lists/:name", async (request) =>
    store.getList(request.params.name)
  );
  app.post<{ Params: { name: string }; Body: { text: string } }>("/api/v1/lists/:name/items", async (request) => ({
    item: store.addListItem(request.params.name, request.body.text)
  }));
  app.patch<{ Params: { id: string }; Body: { checked: boolean } }>("/api/v1/list-items/:id", async (request) => ({
    ok: store.checkListItem(Number(request.params.id), request.body.checked)
  }));
  app.delete<{ Params: { name: string } }>("/api/v1/lists/:name/checked", async (request) => ({
    removed: store.clearChecked(request.params.name)
  }));

  app.get("/api/v1/timers", async () => ({ timers: store.listTimers() }));
  app.post<{ Body: { name?: string; durationMs: number } }>("/api/v1/timers", async (request) => ({
    timer: store.createTimer(request.body.name ?? "Timer", request.body.durationMs)
  }));

  app.post<{ Params: { id: string } }>("/api/v1/timers/:id/pause", async (request) => ({
    ok: store.pauseTimer(Number(request.params.id))
  }));
  app.post<{ Params: { id: string } }>("/api/v1/timers/:id/resume", async (request) => ({
    ok: store.resumeTimer(Number(request.params.id))
  }));
  app.post<{ Params: { id: string }; Body: { deltaMs: number } }>("/api/v1/timers/:id/add-time", async (request) => ({
    ok: store.addTimerTime(Number(request.params.id), request.body.deltaMs)
  }));
  app.delete<{ Params: { id: string } }>("/api/v1/timers/:id", async (request) => ({
    ok: store.cancelTimer(Number(request.params.id))
  }));

  app.get("/api/v1/alarms", async () => ({ alarms: store.listAlarms() }));
  app.post<{ Body: { name?: string; fireAt: string; repeatRule?: string } }>("/api/v1/alarms", async (request) => ({
    alarm: store.createAlarm(request.body.name ?? "Alarm", request.body.fireAt, request.body.repeatRule)
  }));

  app.delete<{ Params: { id: string } }>("/api/v1/alarms/:id", async (request) => ({
    ok: store.deleteAlarm(Number(request.params.id))
  }));

  app.get<{ Querystring: { unreadOnly?: string } }>("/api/v1/notifications", async (request) => {
    permissions.assertAllowed("notifications.read");
    return {
      notifications: store.listNotifications(
        100,
        request.query.unreadOnly === "true"
      )
    };
  });

  app.post<{ Body: { title: string; body?: string; priority?: string; source?: string } }>(
    "/api/v1/notifications",
    async (request) => {
      permissions.assertAllowed("notifications.send");
      const notification = store.createNotification(
        request.body.title,
        request.body.body ?? "",
        request.body.priority ?? "normal",
        request.body.source ?? "api"
      );
      events.publish("notification.created", notification);
      return { notification };
    }
  );

  app.patch<{ Params: { id: string }; Body: { read: boolean } }>(
    "/api/v1/notifications/:id",
    async (request) => ({
      ok: store.markNotificationRead(Number(request.params.id), request.body.read)
    })
  );

  app.post<{ Params: { key: string }; Body: unknown }>(
    "/api/v1/routines/webhook/:key",
    async (request) => ({
      ok: true,
      results: await routines.triggerWebhook(request.params.key, request.body)
    })
  );

  app.get("/api/v1/routines", async () => ({ routines: store.listRoutines() }));
  app.post<{ Body: { name: string; trigger?: unknown; actions: unknown[]; conditions?: unknown[] } }>(
    "/api/v1/routines",
    async (request) => ({
      routine: store.createRoutine(
        request.body.name,
        request.body.trigger ?? { type: "manual" },
        request.body.actions,
        request.body.conditions ?? []
      )
    })
  );
  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/api/v1/routines/:id",
    async (request) => ({
      ok: store.setRoutineEnabled(Number(request.params.id), request.body.enabled)
    })
  );
  app.post<{ Params: { id: string } }>("/api/v1/routines/:id/run", async (request, reply) => {
    try {
      return { ok: true, result: await routines.run(Number(request.params.id)) };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : "Routine failed"
      });
    }
  });

  app.get("/api/v1/reminders", async () => ({ reminders: store.listReminders() }));
  app.post<{ Body: { text: string; fireAt: string; repeatRule?: string } }>("/api/v1/reminders", async (request) => ({
    reminder: store.createReminder(request.body.text, request.body.fireAt, request.body.repeatRule)
  }));
  app.post<{ Params: { id: string } }>("/api/v1/reminders/:id/complete", async (request) => ({
    ok: store.completeReminder(Number(request.params.id))
  }));

  app.post<{ Params: { id: string }; Body: { durationMs: number } }>("/api/v1/reminders/:id/snooze", async (request) => ({
    ok: store.snoozeReminder(Number(request.params.id), request.body.durationMs)
  }));
  app.delete<{ Params: { id: string } }>("/api/v1/reminders/:id", async (request) => ({
    ok: store.deleteReminder(Number(request.params.id))
  }));

  app.get("/api/v1/home-assistant/states", async (_request, reply) => {
    permissions.assertAllowed("smart-home.read");
    if (homeAssistant.state === "disabled") return reply.code(503).send({ error: "Home Assistant is not configured" });
    return homeAssistant.states();
  });

  app.post<{ Body: { entityId: string; action: "on" | "off"; data?: Record<string, unknown> } }>(
    "/api/v1/home-assistant/entity",
    async (request, reply) => {
      try {
        permissions.assertAllowed("smart-home.control");
        const result =
          request.body.action === "on"
            ? await homeAssistant.turnOn(request.body.entityId, request.body.data)
            : await homeAssistant.turnOff(request.body.entityId);
        return { ok: true, result };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Home Assistant action failed";
        if (message.startsWith("Permission")) return reply.code(403).send({ ok: false, error: message });
        throw error;
      }
    }
  );

  app.post<{ Body: { topic: string; payload: string; retain?: boolean; qos?: 0 | 1 | 2 } }>(
    "/api/v1/mqtt/publish",
    async (request, reply) => {
      try {
        permissions.assertAllowed("mqtt.publish");
        await mqtt.publish(request.body.topic, request.body.payload, {
          retain: request.body.retain,
          qos: request.body.qos
        });
        return { ok: true };
      } catch (error) {
        const message = error instanceof Error ? error.message : "MQTT publish failed";
        if (message.startsWith("Permission")) return reply.code(403).send({ ok: false, error: message });
        throw error;
      }
    }
  );

  app.post<{ Body: { topic: string; qos?: 0 | 1 | 2 } }>("/api/v1/mqtt/subscribe", async (request) => {
    permissions.assertAllowed("mqtt.subscribe");
    await mqtt.subscribe(request.body.topic, request.body.qos ?? 0);
    return { ok: true };
  });

  app.post<{ Body: { keyword?: string; deviceId?: string } }>(
    "/api/v1/satellite/wake",
    async (request) => {
      events.publish("voice.listening", {
        keyword: request.body.keyword ?? null,
        deviceId: request.body.deviceId ?? null
      });
      return { ok: true };
    }
  );

  app.post<{ Body: { state: string; deviceId?: string } }>(
    "/api/v1/satellite/state",
    async (request) => {
      const allowed = new Set(["idle", "listening", "thinking", "speaking", "error"]);
      const state = allowed.has(request.body.state) ? request.body.state : "idle";
      events.publish(`voice.${state}`, {
        deviceId: request.body.deviceId ?? null
      });
      return { ok: true, state };
    }
  );

  app.post<{ Body: { text: string; respond?: boolean; deviceId?: string } }>(
    "/api/v1/satellite/transcript",
    async (request) => {
      events.publish("voice.transcript", {
        text: request.body.text,
        deviceId: request.body.deviceId ?? null
      });

      if (!request.body.respond) {
        return { ok: true };
      }

      const conversationId = `satellite:${request.body.deviceId ?? "default"}`;
      const history = store.conversationMessages(conversationId, 24) as Array<{
        role: "user" | "assistant";
        content: string;
      }>;
      store.appendConversationMessage(conversationId, "user", request.body.text);

      const response = await agent.chat([
        ...history.map((item) => ({ role: item.role, content: item.content })),
        { role: "user", content: request.body.text }
      ], conversationId);

      store.appendConversationMessage(conversationId, "assistant", response.content);

      events.publish("voice.reply", {
        text: response.content,
        deviceId: request.body.deviceId ?? null
      });

      return {
        ok: true,
        reply: response.content,
        trace: response.trace,
        conversationId
      };
    }
  );

  app.post<{ Body: { message?: string; messages?: ChatMessage[]; conversationId?: string } }>(
    "/api/v1/chat",
    async (request, reply) => {
      permissions.assertAllowed("assistant.chat");

      const supplied = request.body?.messages;

      if (supplied && supplied.length > 0) {
        const response = await agent.chat(supplied, request.body.conversationId ?? null);
        return {
          ...response,
          conversationId: request.body.conversationId ?? null
        };
      }

      if (!request.body?.message) {
        return reply.code(400).send({
          error: "Provide either message or messages"
        });
      }

      const conversationId = request.body.conversationId ?? randomUUID();
      const history = store.conversationMessages(conversationId, 30) as Array<{
        role: "user" | "assistant";
        content: string;
      }>;

      store.appendConversationMessage(conversationId, "user", request.body.message);

      const response = await agent.chat([
        ...history.map((item) => ({
          role: item.role,
          content: item.content
        } as ChatMessage)),
        { role: "user", content: request.body.message }
      ], conversationId);

      store.appendConversationMessage(conversationId, "assistant", response.content);

      return {
        ...response,
        conversationId
      };
    }
  );

  return app;
}
