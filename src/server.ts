import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { z } from "zod";
import JSZip from "jszip";
import { config } from "./config.js";
import { BrowserAutomation } from "./browser/automation.js";
import type { AiProvider, ChatMessage } from "./ai/types.js";
import { testAiConnection } from "./ai/connection-test.js";
import { AI_PRESETS } from "./ai/settings.js";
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
  type ApprovalDecision,
} from "./permissions/approval-manager.js";
import {
  ApprovalRequiredError,
  PermissionManager,
} from "./permissions/permission-manager.js";
import { createAssistantPlugin } from "./plugins/assistant-plugin.js";
import { androidPlugin } from "./plugins/android-plugin.js";
import { createBrowserPlugin } from "./plugins/browser-plugin.js";
import { createDiscordPlugin } from "./plugins/discord-plugin.js";
import { createDlnaPlugin } from "./plugins/dlna-plugin.js";
import { createDiscoveryPlugin } from "./plugins/discovery-plugin.js";
import { createDocumentsPlugin } from "./plugins/documents-plugin.js";
import { createDevicesPlugin } from "./plugins/devices-plugin.js";
import { computerPlugin } from "./plugins/computer-plugin.js";
import { desktopInputPlugin } from "./plugins/desktop-input-plugin.js";
import { createDockerPlugin } from "./plugins/docker-plugin.js";
import { filesPlugin } from "./plugins/files-plugin.js";
import { createGithubPlugin } from "./plugins/github-plugin.js";
import { createGooglePlugin } from "./plugins/google-plugin.js";
import { createHomeAssistantPlugin } from "./plugins/home-assistant-plugin.js";
import { createMemoryPlugin } from "./plugins/memory-plugin.js";
import { createMapsPlugin } from "./plugins/maps-plugin.js";
import { createMultiRoomPlugin } from "./plugins/multi-room-plugin.js";
import { createNotificationsPlugin } from "./plugins/notifications-plugin.js";
import {
  createNativeNotificationPlugin,
  nativeNotify,
} from "./plugins/native-notification-plugin.js";
import { createMqttPlugin } from "./plugins/mqtt-plugin.js";
import { createMonitoringPlugin } from "./plugins/monitoring-plugin.js";
import { EventQueue, type JobStatus } from "./events/event-queue.js";
import { WebhookService } from "./events/webhooks.js";
import { PollingService, type PollInput } from "./assistant/poller.js";
import {
  MockHomeAssistantIntegration,
  MockMqttIntegration,
} from "./integrations/mock.js";
import type { IntegrationLogLevel } from "./integrations/manager.js";
import { loadExternalPlugins } from "./plugins/external.js";
import { pluginManifestJsonSchema } from "./plugins/manifest.js";
import { createPluginManagerPlugin } from "./plugins/plugin-manager-plugin.js";
import { PERMISSION_DECISIONS } from "./permissions/permission-manager.js";
import { offlineCache } from "./utils/offline-cache.js";
import { createMediaServersPlugin } from "./plugins/media-servers-plugin.js";
import { createLanSmartHomePlugin } from "./plugins/lan-smart-home-plugin.js";
import { createSearchPlugin } from "./plugins/search-plugin.js";
import { powerPlugin } from "./plugins/power-plugin.js";
import { platformAdminPlugin } from "./plugins/platform-admin-plugin.js";
import { createPresencePlugin } from "./plugins/presence-plugin.js";
import { createSpotifyPlugin } from "./plugins/spotify-plugin.js";
import { createStreamingMediaPlugin } from "./plugins/streaming-media-plugin.js";
import { shellPlugin } from "./plugins/shell-plugin.js";
import { createSshPlugin } from "./plugins/ssh-plugin.js";
import {
  createWeatherPlugin,
  WeatherPlaces,
} from "./plugins/weather-plugin.js";
import { utilitiesPlugin } from "./plugins/utilities-plugin.js";
import { createYoutubePlugin } from "./plugins/youtube-plugin.js";
import { createZigbeePlugin } from "./plugins/zigbee-plugin.js";
import { createTuyaPlugin } from "./plugins/tuya-plugin.js";
import { createVoicePlugin } from "./plugins/voice-plugin.js";
import { createWolPlugin } from "./plugins/wol-plugin.js";
import { windowPlugin } from "./plugins/window-plugin.js";
import { createWindowsPlugin } from "./plugins/windows-plugin.js";
import { createMusicPlugin } from "./plugins/music-plugin.js";
import { createNewsPlugin } from "./plugins/news-plugin.js";
import { NewsService } from "./integrations/news.js";
import { RadioFavourites, RadioIntegration } from "./integrations/radio.js";
import { SearxngIntegration } from "./integrations/searxng.js";
import { OmniRouteSearch } from "./integrations/omniroute-search.js";
import { OmniRouteClient } from "./integrations/omniroute.js";
import { createOmniRoutePlugin } from "./plugins/omniroute-plugin.js";
import { WebSearch } from "./integrations/web-search.js";
import { MusicLibrary } from "./media/library.js";
import { MediaPlayer, ProcessOutput } from "./media/player.js";
import { Settings } from "./storage/settings.js";
import { createReadStream } from "node:fs";
import { PiperTtsProvider } from "./voice/piper.js";
import { EdgeTtsProvider } from "./voice/edge-tts.js";
import { CustomTtsProvider } from "./voice/custom-tts.js";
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
import { RotatingJsonLog } from "./utils/rotating-log.js";
import { runProcess } from "./utils/process.js";

export async function createServer(ai: AiProvider) {
  const tlsEnabled = Boolean(config.tls.cert && config.tls.key);
  const tls = tlsEnabled
    ? {
        cert: await fs.readFile(config.tls.cert),
        key: await fs.readFile(config.tls.key),
      }
    : undefined;
  const app = Fastify({
    logger: { level: config.logging.level },
    ...(tls ? { https: tls } : {}),
  });
  const fileLog = new RotatingJsonLog(
    config.logging.file,
    config.logging.maxBytes,
  );
  await app.register(websocket);

  app.addHook("onResponse", async (request, reply) => {
    fileLog.write({
      level: "info",
      type: "http",
      method: request.method,
      url: request.url,
      statusCode: reply.statusCode,
      requestId: request.id,
    });
  });

  app.addHook("onError", async (request, _reply, error) => {
    fileLog.write({
      level: "error",
      type: "http-error",
      method: request.method,
      url: request.url,
      requestId: request.id,
      error: error.message,
    });
  });

  const database = new JarvisDatabase();
  const events = new EventBus();
  const store = new AssistantStore(database, events);
  const secrets = new SecretVault(database, config.dataDir, config.secretKey);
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
  const notify = (title: string, body: string) => {
    const notification = store.createNotification(
      title,
      body,
      "high",
      "jarvis",
    );
    events.publish("notification.created", notification);
  };
  const integrations = new IntegrationManager({
    events,
    database,
    notify,
    healthIntervalMs: config.integrationHealthMs,
  });
  const routines = new RoutineEngine(store, tools, events, approvals);
  const queue = new EventQueue(database, events);
  const webhooks = new WebhookService(database, secrets, events, queue);
  const polls = new PollingService(database, tools, events);
  offlineCache.attach(database, (state) =>
    events.publish(`network.${state}`, { state }),
  );
  // Tool failures go into their plugin's integration log.
  tools.onExecuted = (execution) => {
    if (!execution.ok && !execution.error?.startsWith("Permission")) {
      integrations.log(
        execution.pluginId,
        "error",
        `${execution.tool} failed: ${execution.error}`,
        {
          ms: execution.ms,
        },
      );
    }
  };
  // Satellites become speakers as soon as they talk to the Core.
  events.subscribe((event) => {
    if (!event.type.startsWith("voice.")) return;
    const deviceId = (event.payload as { deviceId?: unknown } | null)?.deviceId;
    if (typeof deviceId === "string" && deviceId.trim())
      player.addSatellite(deviceId);
  });
  // Important notifications also appear as desktop notifications. Alarms and
  // the desktop notification tool already show their own.
  events.subscribe((event) => {
    if (
      event.type !== "notification.created" ||
      config.desktopNotifications === "off"
    )
      return;
    const item = event.payload as {
      title?: string;
      body?: string;
      priority?: string;
      source?: string;
    };
    if (item.source === "assistant" || item.source === "desktop") return;
    if (
      config.desktopNotifications === "high" &&
      item.priority !== "high" &&
      item.priority !== "critical"
    )
      return;
    nativeNotify(item.title ?? "Jarvis", item.body ?? "").catch(() => {});
  });
  events.subscribe((event) => {
    if (event.type === "routine.waiting") {
      const waiting = event.payload as { name: string; tool: string };
      notify(
        `Routine "${waiting.name}" needs approval`,
        `It is waiting for approval to run ${waiting.tool}.`,
      );
    }
  });
  const mocked = (id: string) =>
    config.mockIntegrations.includes("all") ||
    config.mockIntegrations.includes("true") ||
    config.mockIntegrations.includes(id);
  const agent = new JarvisAgent(ai, tools, events, store, approvals);
  const metrics = {
    websocketConnections: 0,
    tts: { count: 0, totalMs: 0, lastMs: 0 },
    ai: { count: 0, totalMs: 0, lastMs: 0 },
    get integrationReconnect() {
      return integrations.reconnectMetrics();
    },
  };
  const startupDiagnostics = [
    {
      at: new Date().toISOString(),
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      dataDir: config.dataDir,
      aiProvider: ai.id,
    },
  ];

  const browser = new BrowserAutomation();
  const assistantPlugin = createAssistantPlugin(store);
  const browserPlugin = createBrowserPlugin(browser);
  const devicesPlugin = createDevicesPlugin(devices);
  const discoveryPlugin = createDiscoveryPlugin(discovery);
  const documentsPlugin = createDocumentsPlugin(ai);
  const discordPlugin = createDiscordPlugin(credentials);
  const dlnaPlugin = createDlnaPlugin(discovery);
  const githubPlugin = createGithubPlugin(credentials);
  const googlePlugin = createGooglePlugin(oauth.source("google"));
  const memoryPlugin = createMemoryPlugin(store);
  const mapsPlugin = createMapsPlugin(store);
  const monitoringPlugin = createMonitoringPlugin(store, events);
  const multiRoomPlugin = createMultiRoomPlugin(store, devices);
  const mediaServersPlugin = createMediaServersPlugin(credentials);
  const lanSmartHomePlugin = createLanSmartHomePlugin(credentials, discovery);
  const notificationsPlugin = createNotificationsPlugin(store, events);
  const nativeNotificationPlugin = createNativeNotificationPlugin(
    store,
    events,
  );
  const searxng = new SearxngIntegration(config.searxngUrl);
  const omniroute = new OmniRouteSearch({
    url: config.search.omniroute.url,
    apiKey: credentials.source("OMNIROUTE_API_KEY"),
    provider: config.search.omniroute.provider,
  });
  const webSearch = new WebSearch(
    config.search.provider === "omniroute"
      ? [omniroute, searxng]
      : [searxng, omniroute],
  );
  const searchPlugin = createSearchPlugin(webSearch, ai);
  const omniRoutePlugin = createOmniRoutePlugin(
    new OmniRouteClient({
      url: config.search.omniroute.url,
      apiKey: credentials.source("OMNIROUTE_API_KEY"),
    }),
  );
  const settings = new Settings(database);
  const weatherPlaces = new WeatherPlaces(database, settings);
  const weatherPlugin = createWeatherPlugin(weatherPlaces);
  const library = new MusicLibrary(database, config.localMusicDir);
  const player = new MediaPlayer(events, {
    outputs: [new ProcessOutput(config.media.player)],
    defaultZones: config.media.defaultZones,
  });
  const musicPlugin = createMusicPlugin({
    player,
    library,
    radio: new RadioIntegration(),
    favourites: new RadioFavourites(database),
  });
  const news = new NewsService(database, {
    locale: config.newsLocale,
    searx: webSearch,
  });
  const newsPlugin = createNewsPlugin(news, settings, events, weatherPlaces);
  const youtubePlugin = createYoutubePlugin(webSearch);
  const spotifyPlugin = createSpotifyPlugin(oauth.source("spotify"));
  const sshPlugin = createSshPlugin(credentials);
  const streamingMediaPlugin = createStreamingMediaPlugin(browser);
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
    dlnaPlugin,
    documentsPlugin,
    filesPlugin,
    githubPlugin,
    googlePlugin,
    memoryPlugin,
    mapsPlugin,
    multiRoomPlugin,
    mediaServersPlugin,
    lanSmartHomePlugin,
    monitoringPlugin,
    nativeNotificationPlugin,
    notificationsPlugin,
    powerPlugin,
    platformAdminPlugin,
    createDockerPlugin(),
    createWolPlugin(database),
    omniRoutePlugin,
    searchPlugin,
    shellPlugin,
    weatherPlugin,
    windowPlugin,
    youtubePlugin,
    utilitiesPlugin,
    createVoicePlugin(events),
    spotifyPlugin,
    streamingMediaPlugin,
    sshPlugin,
    musicPlugin,
    newsPlugin,
    createWindowsPlugin(),
  ];

  for (const plugin of builtInPlugins) {
    plugins.register(plugin);
    tools.registerMany(plugin.tools, plugin.id);
  }

  const pluginManagerPlugin = createPluginManagerPlugin(plugins);
  plugins.register(pluginManagerPlugin);
  tools.registerMany(pluginManagerPlugin.tools, pluginManagerPlugin.id);

  if (config.pluginsDir) {
    const loaded = await loadExternalPlugins(path.resolve(config.pluginsDir), {
      config,
      events,
      credentials,
      store,
      log: (level: IntegrationLogLevel, message: string, detail?: unknown) =>
        integrations.log("plugins", level, message, detail),
    });
    for (const plugin of loaded.plugins) {
      try {
        plugins.register(plugin);
        tools.registerMany(plugin.tools, plugin.id);
        for (const [capability, decision] of Object.entries(
          plugin.manifest?.permissions ?? {},
        )) {
          permissions.setDefault(capability, decision);
        }
        integrations.log(
          "plugins",
          "info",
          `Loaded ${plugin.id} ${plugin.version}`,
        );
      } catch (error) {
        loaded.errors.push({
          directory: plugin.directory ?? plugin.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    for (const failure of loaded.errors) {
      integrations.log(
        "plugins",
        "error",
        `Could not load ${failure.directory}: ${failure.error}`,
      );
      console.warn(
        `Plugin ${failure.directory} was not loaded: ${failure.error}`,
      );
    }
  }

  const piper = new PiperTtsProvider();
  const savedPiperVoice = store.getSetting<
    "en_GB-jarvis-medium" | "en_GB-jarvis-high"
  >("piperVoice");
  if (savedPiperVoice) piper.setVoice(savedPiperVoice);
  const edgeTts = new EdgeTtsProvider();
  const customTts = new CustomTtsProvider();

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("x-request-id", request.id);
    return payload;
  });

  const isPrivateAddress = (address: string) => {
    const value = address.replace(/^::ffff:/, "");
    return (
      value === "127.0.0.1" ||
      value === "::1" ||
      /^10\./.test(value) ||
      /^192\.168\./.test(value) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(value) ||
      /^169\.254\./.test(value) ||
      /^fe80:/i.test(value) ||
      /^fc|^fd/i.test(value)
    );
  };
  const speechDir = path.resolve(config.dataDir, "tts");
  const speech = new SpeechService(piper, edgeTts, speechDir);

  app.addHook("onRequest", async (request, reply) => {
    const emergencyDisabled =
      store.getSetting<boolean>("system.emergencyDisabled", false) === true;
    if (
      emergencyDisabled &&
      request.url !== "/health" &&
      !request.url.startsWith("/api/v1/system/emergency-stop")
    ) {
      return reply
        .code(503)
        .send({ ok: false, error: "Jarvis emergency disable is active" });
    }
    if (config.lanOnly && !isPrivateAddress(request.ip)) {
      return reply.code(403).send({
        ok: false,
        error: "Jarvis LAN-only mode rejected a non-private client",
      });
    }
    if (!config.apiToken) return;
    if (request.url === "/health") return;

    // The provider redirects a browser here; the one-time state value protects it.
    if (request.url.startsWith("/oauth/callback/")) return;

    // Remote agents have their own per-device bearer tokens.
    if (request.url.startsWith("/api/v1/agents/")) return;

    // Incoming webhooks carry their own per-source secret.
    if (request.url.startsWith("/api/v1/webhooks/in/")) return;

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
        error: "Jarvis API authentication required",
      });
    }
  });

  const homeAssistant = mocked("home-assistant")
    ? new MockHomeAssistantIntegration()
    : new HomeAssistantIntegration({
        baseUrl: config.homeAssistant.url,
        token: credentials.get("HOME_ASSISTANT_TOKEN"),
      });

  const mqtt = mocked("mqtt")
    ? new MockMqttIntegration(events)
    : new MqttIntegration(
        {
          url: config.mqtt.url,
          username: config.mqtt.username,
          password: credentials.get("MQTT_PASSWORD"),
        },
        events,
      );

  integrations.register(homeAssistant);
  integrations.register(mqtt);

  const homeAssistantPlugin = createHomeAssistantPlugin(homeAssistant);
  const presencePlugin = createPresencePlugin(store, events, homeAssistant);
  const mqttPlugin = createMqttPlugin(mqtt);
  const zigbeePlugin = createZigbeePlugin(mqtt, homeAssistant);
  const tuyaPlugin = createTuyaPlugin(homeAssistant);
  plugins.register(homeAssistantPlugin);
  plugins.register(presencePlugin);
  plugins.register(mqttPlugin);
  plugins.register(zigbeePlugin);
  plugins.register(tuyaPlugin);
  tools.registerMany(homeAssistantPlugin.tools, homeAssistantPlugin.id);
  tools.registerMany(presencePlugin.tools, presencePlugin.id);
  tools.registerMany(mqttPlugin.tools, mqttPlugin.id);
  tools.registerMany(zigbeePlugin.tools, zigbeePlugin.id);
  tools.registerMany(tuyaPlugin.tools, tuyaPlugin.id);

  discovery.advertise(config.port);
  alerts.start();
  scheduler.start();
  routines.start();
  queue.start();
  webhooks.start();
  polls.start();
  void integrations.connectEnabled();

  app.addHook("onClose", async () => {
    scheduler.stop();
    alerts.stop();
    routines.stop();
    polls.stop();
    await player.close();
    webhooks.stop();
    await queue.stop();
    discovery.close();
    await integrations.disconnectAll();
    await browser.close();
    database.close();
  });

  app.get("/health", async () => {
    const aiHealth = await ai.health();
    const piperAvailable = await piper.available();
    const browserHealth = await browser.available();
    let adbHealth: { ok: boolean; detail?: string } = { ok: false };
    try {
      const adb = await runProcess(config.adbBin, ["version"], {
        timeoutMs: 5000,
      });
      adbHealth = {
        ok: adb.code === 0,
        detail: (adb.stdout || adb.stderr).trim().slice(0, 500),
      };
    } catch (error) {
      adbHealth = {
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      };
    }

    let databaseOk = true;
    let databaseDetail = "ok";
    try {
      database.db.prepare("SELECT 1 AS ok").get();
    } catch (error) {
      databaseOk = false;
      databaseDetail = error instanceof Error ? error.message : String(error);
    }

    let dataDirectoryWritable = true;
    let dataDirectoryDetail = "ok";
    try {
      await fs.mkdir(config.dataDir, { recursive: true });
      const probe = `${config.dataDir}/.jarvis-health-${randomUUID()}`;
      await fs.writeFile(probe, "ok", "utf8");
      await fs.unlink(probe);
    } catch (error) {
      dataDirectoryWritable = false;
      dataDirectoryDetail =
        error instanceof Error ? error.message : String(error);
    }

    const integrationHealth = await Promise.all(
      integrations.list().map(async (item) => ({
        id: item.id,
        state: item.state,
        capabilities: item.capabilities,
        health: await item.health(),
      })),
    );
    const smartHome = integrationHealth.filter((item) =>
      item.capabilities.some((capability) =>
        capability.startsWith("smart-home"),
      ),
    );
    const degraded =
      !aiHealth.ok ||
      !piperAvailable ||
      !databaseOk ||
      !dataDirectoryWritable ||
      integrationHealth.some((item) => item.health.ok === false);

    return {
      ok: !degraded,
      degraded,
      service: "nekosune-jarvis",
      assistant: config.assistantName,
      network: offlineCache.network,
      ai: {
        provider: ai.id,
        reachable: aiHealth.ok,
        model: ai.info?.model,
        ...aiHealth,
      },
      piper: {
        available: piperAvailable,
        selectedVoice: config.piper.voice,
      },
      database: {
        ok: databaseOk,
        detail: databaseDetail,
      },
      dataDirectory: {
        path: config.dataDir,
        writable: dataDirectoryWritable,
        detail: dataDirectoryDetail,
      },
      browserAutomation: browserHealth,
      adb: adbHealth,
      startupDiagnostics,
      metrics,
      smartHome,
      integrations: integrationHealth,
    };
  });

  app.get("/api/v1/events", { websocket: true }, (socket) => {
    metrics.websocketConnections++;
    const unsubscribe = events.subscribe((event) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(event));
      }
    });

    socket.on("close", () => {
      metrics.websocketConnections = Math.max(
        0,
        metrics.websocketConnections - 1,
      );
      unsubscribe();
    });
  });

  app.get<{ Querystring: { limit?: string; type?: string } }>(
    "/api/v1/events/recent",
    async (request) => ({
      events: events.recent(
        Math.max(1, Math.min(2000, Number(request.query.limit ?? 100))),
        request.query.type,
      ),
    }),
  );

  app.post<{ Body: { enabled: boolean } }>(
    "/api/v1/system/emergency-stop",
    async (request) => {
      store.setSetting("system.emergencyDisabled", request.body.enabled);
      store.audit("api", "system.emergency_stop", {
        enabled: request.body.enabled,
      });
      events.publish("system.emergency_stop", {
        enabled: request.body.enabled,
      });
      return { ok: true, enabled: request.body.enabled };
    },
  );

  app.post("/api/v1/system/shutdown", async () => {
    store.audit("api", "system.graceful_shutdown", {});
    setImmediate(() => void app.close());
    return { ok: true };
  });

  app.get<{ Querystring: { path: string } }>(
    "/api/v1/media/local",
    async (request, reply) => {
      try {
        const file = workspacePath(request.query.path);
        const bytes = await fs.readFile(file);
        const lower = file.toLowerCase();
        const type = lower.endsWith(".mp3")
          ? "audio/mpeg"
          : lower.endsWith(".wav")
            ? "audio/wav"
            : lower.endsWith(".ogg")
              ? "audio/ogg"
              : lower.endsWith(".flac")
                ? "audio/flac"
                : lower.endsWith(".m4a")
                  ? "audio/mp4"
                  : lower.endsWith(".mp4")
                    ? "video/mp4"
                    : "application/octet-stream";
        reply.header("content-type", type);
        reply.header("cache-control", "private, max-age=60");
        return reply.send(bytes);
      } catch (error) {
        return reply.code(404).send({
          error:
            error instanceof Error ? error.message : "Media file not found",
        });
      }
    },
  );

  app.get("/api/v1/metrics", async () => ({
    websocketConnections: metrics.websocketConnections,
    tts: {
      ...metrics.tts,
      averageMs: metrics.tts.count
        ? metrics.tts.totalMs / metrics.tts.count
        : 0,
    },
    ai: {
      ...metrics.ai,
      averageMs: metrics.ai.count ? metrics.ai.totalMs / metrics.ai.count : 0,
    },
  }));

  app.get("/api/v1/diagnostics/export", async (_request, reply) => {
    const zip = new JSZip();
    zip.file(
      "health.json",
      JSON.stringify(
        {
          startupDiagnostics,
          metrics,
          settings: store.listSettings(),
          integrations: await Promise.all(
            integrations.list().map(async (item) => ({
              id: item.id,
              state: item.state,
              health: await item.health(),
            })),
          ),
        },
        null,
        2,
      ),
    );
    zip.file("audit.json", JSON.stringify(store.listAudit(1000), null, 2));
    const buffer = await zip.generateAsync({ type: "nodebuffer" });
    reply.header("content-type", "application/zip");
    reply.header(
      "content-disposition",
      'attachment; filename="jarvis-diagnostics.zip"',
    );
    return reply.send(buffer);
  });

  const settingSchema = z
    .object({
      assistantName: z.string().min(1).max(100).optional(),
      aiEndpoint: z.string().url().optional(),
      aiModel: z.string().min(1).max(200).optional(),
      ttsProvider: z.enum(["piper", "edge"]).optional(),
      piperVoice: z
        .enum(["en_GB-jarvis-medium", "en_GB-jarvis-high"])
        .optional(),
      wakeWordMode: z.enum(["always", "push-to-talk", "disabled"]).optional(),
      memoryEnabled: z.boolean().optional(),
      localOnly: z.boolean().optional(),
      homeAssistantUrl: z.string().optional(),
      homeAssistantToken: z.string().optional(),
      discordBotToken: z.string().optional(),
      firstRunComplete: z.boolean().optional(),
    })
    .strict();

  app.get("/api/v1/settings", async () => ({
    defaults: {
      assistantName: config.assistantName,
      aiEndpoint: config.ai.baseUrl,
      aiModel: config.ai.model,
      ttsProvider: "piper",
      piperVoice: config.piper.voice,
      wakeWordMode: "always",
      memoryEnabled: true,
      localOnly: false,
      homeAssistantUrl: config.homeAssistant.url,
      homeAssistantToken: "",
      discordBotToken: "",
      firstRunComplete: false,
    },
    settings: store.listSettings(),
  }));

  app.patch<{ Body: unknown }>("/api/v1/settings", async (request, reply) => {
    const parsed = settingSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({
        ok: false,
        error: "Invalid settings",
        details: parsed.error.flatten().fieldErrors,
      });
    }
    const entries = Object.entries(parsed.data).map(([key, value]) => ({
      key,
      value,
    }));
    store.importSettings(entries);
    if (parsed.data.piperVoice) piper.setVoice(parsed.data.piperVoice);
    store.audit("api", "settings.update", {
      keys: entries.map((entry) => entry.key),
    });
    events.publish("settings.updated", {
      keys: entries.map((entry) => entry.key),
    });
    return { ok: true, settings: store.listSettings() };
  });

  app.post<{ Body: { settings?: Array<{ key: string; value: unknown }> } }>(
    "/api/v1/settings/import",
    async (request, reply) => {
      const entries = request.body?.settings ?? [];
      const object = Object.fromEntries(
        entries.map((entry) => [entry.key, entry.value]),
      );
      const parsed = settingSchema.partial().safeParse(object);
      if (!parsed.success) {
        return reply.code(400).send({
          ok: false,
          error: "Invalid settings import",
          details: parsed.error.flatten().fieldErrors,
        });
      }
      const imported = Object.entries(parsed.data).map(([key, value]) => ({
        key,
        value,
      }));
      store.importSettings(imported);
      store.audit("api", "settings.import", {
        keys: imported.map((entry) => entry.key),
      });
      events.publish("settings.updated", {
        keys: imported.map((entry) => entry.key),
      });
      return { ok: true, settings: store.listSettings() };
    },
  );

  app.get("/api/v1/settings/export", async () => ({
    settings: store.listSettings(),
  }));

  app.delete("/api/v1/settings", async () => {
    store.resetSettings();
    store.audit("api", "settings.reset", {});
    events.publish("settings.updated", { reset: true });
    return { ok: true };
  });

  app.get("/api/v1/permissions", async () => ({
    permissions: permissions.list(),
    toolRules: permissions.listToolRules(),
    emergencyStop: permissions.emergencyStop,
  }));

  app.patch<{
    Params: { tool: string };
    Body: { decision: "allow" | "ask" | "deny" };
  }>("/api/v1/permissions/tools/:tool", async (request) => {
    permissions.setTool(request.params.tool, request.body.decision);
    store.audit("api", "permission.tool.update", {
      tool: request.params.tool,
      decision: request.body.decision,
    });
    events.publish("permission.tool.updated", {
      tool: request.params.tool,
      decision: request.body.decision,
    });
    return { ok: true };
  });

  app.post<{ Params: { tool: string } }>(
    "/api/v1/permissions/tools/:tool/approve-once",
    async (request) => {
      permissions.approveOnce(request.params.tool);
      store.audit("api", "permission.tool.approve_once", {
        tool: request.params.tool,
      });
      return { ok: true };
    },
  );

  app.post<{ Body: { enabled: boolean } }>(
    "/api/v1/emergency-stop",
    async (request) => {
      permissions.setEmergencyStop(request.body.enabled);
      store.setSetting("emergencyStop", request.body.enabled);
      store.audit("api", "emergency-stop", { enabled: request.body.enabled });
      events.publish("emergency-stop", { enabled: request.body.enabled });
      return { ok: true, enabled: request.body.enabled };
    },
  );

  // Calling these endpoints is itself the user's approval, so "ask" passes and "deny" blocks.
  app.get("/api/v1/secrets", async () => {
    permissions.assertAllowed("secrets.manage", true);
    return {
      secrets: (secrets.list() as Array<{ name: string }>).filter(
        (item) =>
          !item.name.startsWith("oauth.") && !item.name.startsWith("webhook."),
      ),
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
          return reply
            .code(400)
            .send({ error: "oauth.* names are reserved for sign-in tokens" });
        }
        if (name.startsWith("webhook.")) {
          return reply.code(400).send({
            error: "webhook.* names are reserved for webhook secrets",
          });
        }
        const entry = secrets.set(name, request.body.value);
        store.audit("api", "secret.set", { name });
        events.publish("secret.updated", { name });
        return { ok: true, secret: entry };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Secret update failed";
        return reply.code(message.startsWith("Permission") ? 403 : 400).send({
          ok: false,
          error: message,
        });
      }
    },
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
        const message =
          error instanceof Error ? error.message : "Secret delete failed";
        return reply.code(message.startsWith("Permission") ? 403 : 400).send({
          ok: false,
          error: message,
        });
      }
    },
  );

  app.get("/api/v1/oauth", async () => ({ providers: oauth.status() }));

  app.post<{ Params: { provider: string }; Body: { open?: boolean } | null }>(
    "/api/v1/oauth/:provider/start",
    async (request, reply) => {
      const { provider } = request.params;
      if (!isOAuthProvider(provider)) {
        return reply
          .code(404)
          .send({ ok: false, error: "Unknown sign-in provider" });
      }
      let url: string;
      try {
        url = oauth.start(provider);
      } catch (error) {
        return reply.code(400).send({
          ok: false,
          error: error instanceof Error ? error.message : "Sign-in failed",
        });
      }
      // The redirect goes to 127.0.0.1, so the browser has to be on this computer.
      const opened =
        request.body?.open === true
          ? await openUrl(url).then(
              () => true,
              () => false,
            )
          : false;
      return { ok: true, url, opened };
    },
  );

  app.delete<{ Params: { provider: string } }>(
    "/api/v1/oauth/:provider",
    async (request, reply) => {
      const { provider } = request.params;
      if (!isOAuthProvider(provider)) {
        return reply
          .code(404)
          .send({ ok: false, error: "Unknown sign-in provider" });
      }
      store.audit("api", "oauth.disconnect", { provider });
      return { ok: await oauth.disconnect(provider) };
    },
  );

  app.get<{
    Params: { provider: string };
    Querystring: { state?: string; code?: string; error?: string };
  }>("/oauth/callback/:provider", async (request, reply) => {
    // Plain text, because the error can contain text from the provider.
    reply.type("text/plain; charset=utf-8");
    const { provider } = request.params;
    if (!isOAuthProvider(provider))
      return reply.code(404).send("Unknown sign-in provider");
    try {
      await oauth.finish(provider, request.query);
      store.audit("api", "oauth.connect", { provider });
      return "Jarvis is connected. You can close this tab.";
    } catch (error) {
      return reply
        .code(400)
        .send(
          `Jarvis could not connect: ${error instanceof Error ? error.message : "unknown error"}`,
        );
    }
  });

  app.get<{ Querystring: { limit?: string; actor?: string; action?: string } }>(
    "/api/v1/audit",
    async (request) => ({
      entries: store.listAudit(
        Math.max(1, Math.min(1000, Number(request.query.limit ?? 200))),
        request.query.actor,
        request.query.action,
      ),
    }),
  );

  app.patch<{
    Params: { capability: string };
    Body: { decision: "allow" | "ask" | "deny" };
  }>("/api/v1/permissions/:capability", async (request, reply) => {
    if (!["allow", "ask", "deny"].includes(request.body?.decision)) {
      return reply
        .code(400)
        .send({ ok: false, error: "decision must be allow, ask or deny" });
    }
    permissions.set(request.params.capability, request.body.decision);
    store.audit("api", "permission.update", {
      capability: request.params.capability,
      decision: request.body.decision,
    });
    events.publish("permission.updated", {
      capability: request.params.capability,
      decision: request.body.decision,
    });
    return { ok: true };
  });

  app.get("/api/v1/approvals", async () => ({ approvals: approvals.list() }));

  app.post<{ Params: { id: string }; Body: { decision: ApprovalDecision } }>(
    "/api/v1/approvals/:id",
    async (request, reply) => {
      const decision = request.body?.decision;
      if (!APPROVAL_DECISIONS.includes(decision)) {
        return reply
          .code(400)
          .send({ ok: false, error: "decision must be once, always or deny" });
      }

      const approval = approvals.take(request.params.id);
      if (!approval) {
        return reply
          .code(404)
          .send({ ok: false, error: "Approval not found or expired" });
      }

      store.audit("api", `approval.${decision}`, approval);
      const note = (text: string) => {
        if (approval.conversationId) {
          store.appendConversationMessage(
            approval.conversationId,
            "assistant",
            text,
          );
        }
      };

      if (decision === "deny") {
        note(`[${approval.tool} was denied by the user and did not run.]`);
        events.publish("approval.resolved", {
          id: approval.id,
          tool: approval.tool,
          decision,
        });
        void routines.resumeAfterApproval(approval, {
          ok: false,
          error: "denied",
        });
        return { ok: true, decision };
      }

      // "always" must not be able to lift a rule that was set to deny in the meantime.
      if (
        decision === "always" &&
        permissions.get(approval.capability) === "ask"
      ) {
        permissions.set(approval.capability, "allow");
        events.publish("permission.updated", {
          capability: approval.capability,
          decision: "allow",
        });
      }

      try {
        const result = await tools.execute(approval.tool, approval.input, {
          approved: true,
          deviceId: approval.deviceId,
        });
        store.audit(approval.actor, `tool:${approval.tool}`, approval.input);
        note(
          `[${approval.tool} was approved and ran. Result: ${(JSON.stringify(result) ?? "none").slice(0, 4000)}]`,
        );
        events.publish("approval.resolved", {
          id: approval.id,
          tool: approval.tool,
          decision,
          ok: true,
        });
        // A paused routine carries on in the background.
        void routines.resumeAfterApproval(approval, { ok: true, result });
        return {
          ok: true,
          decision,
          result,
          ...(approval.resume ? { routineResumed: true } : {}),
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Tool execution failed";
        note(`[${approval.tool} was approved but failed: ${message}]`);
        events.publish("approval.resolved", {
          id: approval.id,
          tool: approval.tool,
          decision,
          ok: false,
          error: message,
        });
        void routines.resumeAfterApproval(approval, {
          ok: false,
          error: message,
        });
        return { ok: false, decision, error: message };
      }
    },
  );

  app.get("/api/v1/plugins", async () => ({
    plugins: plugins.listStatus().map((plugin) => ({
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      enabled: plugin.enabled,
      available: plugin.available,
      problems: plugin.problems,
      source: plugin.source,
      dependencies: plugin.dependencies ?? {},
      dependents: plugin.dependents,
      restartRequired: plugin.restartRequired,
      tools: plugin.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        capability: tool.capability,
      })),
    })),
  }));

  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/api/v1/plugins/:id",
    async (request, reply) => {
      try {
        const { affected } = plugins.setEnabled(
          request.params.id,
          request.body.enabled,
        );
        store.audit("api", "plugin.enabled", {
          pluginId: request.params.id,
          enabled: request.body.enabled,
        });
        events.publish("plugin.updated", {
          pluginId: request.params.id,
          enabled: request.body.enabled,
        });
        return { ok: true, affected };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Plugin update failed";
        return reply
          .code(message.startsWith("Unknown plugin") ? 404 : 409)
          .send({
            ok: false,
            error: message,
          });
      }
    },
  );

  app.get(
    "/api/v1/plugins/manifest-schema",
    async () => pluginManifestJsonSchema,
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/plugins/:id/manifest",
    async (request, reply) => {
      const plugin = plugins
        .listStatus()
        .find((item) => item.id === request.params.id);
      if (!plugin) return reply.code(404).send({ error: "Unknown plugin" });
      return plugin.manifest;
    },
  );

  app.get("/api/v1/integrations", async () => ({
    integrations: await Promise.all(
      integrations.list().map(async (item) => ({
        ...integrations.status(item.id),
        health: await item
          .health()
          .catch((error) => ({ ok: false, detail: String(error) })),
      })),
    ),
  }));

  app.post<{ Params: { id: string } }>(
    "/api/v1/integrations/:id/reconnect",
    async (request, reply) => {
      if (!integrations.get(request.params.id)) {
        return reply
          .code(404)
          .send({ ok: false, error: "Unknown integration" });
      }
      store.audit("api", "integration.reconnect", { id: request.params.id });
      return {
        ok: true,
        integration: await integrations.reconnect(request.params.id),
      };
    },
  );

  // Logs are kept for integrations and for plugins (tool failures), by id.
  app.get<{
    Params: { id: string };
    Querystring: { level?: IntegrationLogLevel; limit?: string };
  }>("/api/v1/integrations/:id/logs", async (request) => ({
    logs: integrations.logs({
      integrationId: request.params.id,
      level: request.query.level,
      limit: Number(request.query.limit ?? 100),
    }),
  }));

  app.get<{ Querystring: { level?: IntegrationLogLevel; limit?: string } }>(
    "/api/v1/integration-logs",
    async (request) => ({
      logs: integrations.logs({
        level: request.query.level,
        limit: Number(request.query.limit ?? 100),
      }),
    }),
  );

  // Every capability: the tools and integrations that provide it, and its permission rule.
  app.get("/api/v1/capabilities", async () => {
    const entries = new Map<
      string,
      {
        capability: string;
        decision: string;
        tools: string[];
        integrations: string[];
        available: boolean;
      }
    >();
    const entry = (capability: string) => {
      let item = entries.get(capability);
      if (!item) {
        item = {
          capability,
          decision: permissions.get(capability),
          tools: [],
          integrations: [],
          available: false,
        };
        entries.set(capability, item);
      }
      return item;
    };
    for (const plugin of plugins.listStatus()) {
      for (const tool of plugin.tools) {
        const item = entry(tool.capability);
        item.tools.push(tool.name);
        if (plugin.available && (plugin.configured?.(tool) ?? true))
          item.available = true;
      }
    }
    for (const integration of integrations.capabilities()) {
      const connected = integrations.get(integration.id)?.state === "connected";
      for (const capability of integration.capabilities) {
        const item = entry(capability);
        item.integrations.push(integration.id);
        if (connected) item.available = true;
      }
    }
    return {
      capabilities: [...entries.values()].sort((a, b) =>
        a.capability.localeCompare(b.capability),
      ),
    };
  });

  app.get("/api/v1/tools", async () => ({
    tools: tools.list(),
  }));

  app.get("/api/v1/ai/models", async (_request, reply) => {
    if (!ai.models) {
      return reply.code(501).send({
        error: "AI provider does not support model discovery",
      });
    }

    return {
      provider: ai.id,
      selected: config.ai.model,
      models: await ai.models(),
    };
  });

  app.get("/api/v1/ai/providers", async () => ({
    providers: (ai.providers?.() ?? [ai]).map((provider, index) => ({
      index,
      role: index === 0 ? "primary" : "fallback",
      id: provider.id,
      ...provider.info,
      streaming: Boolean(provider.chatStream),
    })),
    presets: Object.entries(AI_PRESETS).map(([id, preset]) => ({
      id,
      label: preset.label,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
      requiresModel: Boolean(preset.requiresModel),
      requiresApiKey: Boolean(preset.requiresApiKey),
    })),
  }));

  // Sends a one-word prompt to each configured provider unless chat is false.
  app.post<{ Body: { chat?: boolean; index?: number } | undefined }>(
    "/api/v1/ai/test",
    async (request, reply) => {
      const all = ai.providers?.() ?? [ai];
      const index = request.body?.index;
      if (index !== undefined && !all[index]) {
        return reply
          .code(404)
          .send({ error: `No AI provider at index ${index}` });
      }
      const targets = index === undefined ? all : [all[index]];
      const results = await Promise.all(
        targets.map((provider) =>
          testAiConnection(provider, request.body?.chat ?? true),
        ),
      );
      return { ok: results.every((result) => result.ok), results };
    },
  );

  app.post<{ Body: { input: string | string[]; model?: string } }>(
    "/api/v1/ai/embeddings",
    async (request, reply) => {
      if (!ai.embeddings) {
        return reply.code(501).send({
          error: "AI provider does not support embeddings",
        });
      }

      return ai.embeddings(request.body.input, request.body.model);
    },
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
        error: "AI provider does not support vision",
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
        base64: (await fs.readFile(workspacePath(relative))).toString("base64"),
      })),
    );

    return ai.vision(request.body.prompt, images, request.body.model);
  });

  app.get("/api/v1/voice", async () => ({
    selectedPiperVoice: piper.voiceId,
    piperVoices: PiperTtsProvider.voices,
    providers: [
      {
        id: piper.id,
        available: await piper.available(),
        offline: true,
      },
      {
        id: edgeTts.id,
        available: await edgeTts.available(),
        offline: false,
      },
      {
        id: customTts.id,
        available: await customTts.available(),
        offline: false,
      },
    ],
  }));

  app.put<{ Body: { voice: "en_GB-jarvis-medium" | "en_GB-jarvis-high" } }>(
    "/api/v1/voice/piper/voice",
    async (request) => {
      piper.setVoice(request.body.voice);
      store.setSetting("piperVoice", request.body.voice);
      events.publish("voice.piper.changed", { voice: request.body.voice });
      return { ok: true, voice: piper.voiceId };
    },
  );

  app.post<{
    Body: {
      text?: string;
      voice?: "en_GB-jarvis-medium" | "en_GB-jarvis-high";
    };
  }>("/api/v1/voice/piper/preview", async (request) => {
    if (request.body.voice) piper.setVoice(request.body.voice);
    const outputPath = `${config.dataDir}/tts/piper-preview-${Date.now()}.wav`;
    const result = await piper.synthesize({
      text: request.body.text ?? "Jarvis voice preview.",
      outputPath,
    });
    return { ok: true, voice: piper.voiceId, ...result };
  });

  app.delete<{
    Querystring: { voice?: "en_GB-jarvis-medium" | "en_GB-jarvis-high" };
  }>("/api/v1/voice/piper/cache", async (request) =>
    piper.cleanupCache(request.query.voice),
  );

  app.post<{ Body: { voice?: string; text?: string } }>(
    "/api/v1/voice/edge/preview",
    async (request, reply) => {
      try {
        const result = await edgeTts.preview(
          request.body?.voice ?? config.edgeTts.voice,
          request.body?.text ?? "Jarvis Edge TTS voice preview.",
        );
        return {
          ok: true,
          voice: request.body?.voice ?? config.edgeTts.voice,
          ...result,
        };
      } catch (error) {
        return reply.code(503).send({
          ok: false,
          error:
            error instanceof Error ? error.message : "Edge TTS preview failed",
        });
      }
    },
  );

  app.get("/api/v1/voice/edge/voices", async (_request, reply) => {
    try {
      return { voices: await edgeTts.voices() };
    } catch (error) {
      return reply.code(503).send({
        voices: [],
        error: error instanceof Error ? error.message : "Unable to list voices",
      });
    }
  });

  app.post<{
    Body: {
      text: string;
      provider?: "piper" | "edge" | "custom";
      outputPath?: string;
      voice?: string;
      rate?: string;
      pitch?: string;
      volume?: string;
    };
  }>("/api/v1/voice/tts", async (request, reply) => {
    const started = Date.now();
    try {
      const provider =
        request.body.provider ?? ((await piper.available()) ? "piper" : "edge");
      // Only the file name is used, so callers cannot write outside the TTS folder.
      const outputPath = path.join(
        speechDir,
        path.basename(
          request.body.outputPath ??
            (provider === "edge" ? "output.mp3" : "output.wav"),
        ),
      );
      const selected =
        provider === "edge"
          ? edgeTts
          : provider === "custom"
            ? customTts
            : piper;
      const result = await selected.synthesize({
        text: request.body.text,
        outputPath,
        voice: request.body.voice,
        rate: request.body.rate,
        pitch: request.body.pitch,
        volume: request.body.volume,
      });
      const elapsed = Date.now() - started;
      metrics.tts.count++;
      metrics.tts.totalMs += elapsed;
      metrics.tts.lastMs = elapsed;
      events.publish("voice.tts.completed", {
        provider,
        latencyMs: elapsed,
        ...result,
      });
      return { ok: true, provider, latencyMs: elapsed, ...result };
    } catch (error) {
      return reply.code(503).send({
        ok: false,
        error: error instanceof Error ? error.message : "TTS failed",
      });
    }
  });

  app.post<{ Body: { text?: string } }>(
    "/api/v1/voice/speak",
    async (request, reply) => {
      const text = speakable(String(request.body?.text ?? ""));
      if (!text)
        return reply.code(400).send({ ok: false, error: "text is required" });
      try {
        const audio = await speech.audio(text);
        return reply.type(audio.mimeType).send(audio.data);
      } catch (error) {
        request.log.warn(error, "Speech failed");
        return reply.code(503).send({
          ok: false,
          error:
            "No working text-to-speech. Set PIPER_MODEL or install edge-tts.",
        });
      }
    },
  );

  app.post<{ Body: { text?: string; device?: string } }>(
    "/api/v1/announce",
    async (request, reply) => {
      const text = String(request.body?.text ?? "").trim();
      if (!text)
        return reply.code(400).send({ ok: false, error: "text is required" });
      announce(events, { text, device: request.body.device ?? null });
      return { ok: true };
    },
  );

  app.post<{ Body: { input?: unknown }; Params: { name: string } }>(
    "/api/v1/tools/:name/execute",
    async (request, reply) => {
      try {
        const result = await tools.execute(
          request.params.name,
          request.body?.input,
        );
        store.audit("api", `tool:${request.params.name}`, request.body?.input);
        return { ok: true, result };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Tool execution failed";

        if (message.startsWith("Unknown tool:")) {
          return reply.code(404).send({ ok: false, error: message });
        }

        if (error instanceof ApprovalRequiredError) {
          const approval = approvals.request({
            tool: request.params.name,
            capability: error.capability,
            input: request.body?.input,
            actor: "api",
          });
          events.publish("approval.requested", approval);
          return reply.code(403).send({ ok: false, error: message, approval });
        }

        if (message.startsWith("Permission denied:")) {
          return reply.code(403).send({ ok: false, error: message });
        }

        throw error;
      }
    },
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
        platform: request.body.platform,
      });
      store.audit("device", "device.paired", {
        id: result.id,
        name: request.body.name,
      });
      return result;
    } catch (error) {
      return reply.code(403).send({
        error: error instanceof Error ? error.message : "Device pairing failed",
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
        metadata: request.body?.metadata ?? {},
      });
      return { ok: true };
    },
  );

  app.get("/api/v1/agents/commands", async (request, reply) => {
    const deviceId = request.headers["x-jarvis-device-id"]?.toString() ?? "";
    const authorization = request.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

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
    const token = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!deviceId || !token || !devices.authenticate(deviceId, token)) {
      return reply.code(401).send({ error: "Invalid device credentials" });
    }

    const ok = devices.completeCommand(
      deviceId,
      request.params.id,
      request.body.ok,
      request.body.result ?? null,
    );

    events.publish("device.command.result", {
      deviceId,
      commandId: request.params.id,
      ok: request.body.ok,
      result: request.body.result ?? null,
    });

    return { ok };
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/devices/:id/commands",
    async (request) => {
      permissions.assertAllowed("devices.read");
      return { commands: devices.listCommands(request.params.id) };
    },
  );

  app.post<{
    Params: { id: string };
    Body: { command: string; args?: Record<string, unknown> };
  }>("/api/v1/devices/:id/commands", async (request, reply) => {
    try {
      permissions.assertAllowed("devices.manage");
      const command = devices.enqueueCommand(
        request.params.id,
        request.body.command,
        request.body.args ?? {},
      );
      events.publish("device.command.queued", command);
      return { ok: true, command };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to queue command";
      return reply.code(message.startsWith("Permission") ? 403 : 400).send({
        ok: false,
        error: message,
      });
    }
  });

  app.get<{ Params: { id: string } }>(
    "/api/v1/devices/:id/permissions",
    async (request) => ({
      deviceId: request.params.id,
      rules: permissions.listForDevice(request.params.id),
    }),
  );

  // A device rule only takes effect when it is stricter than the global one.
  app.patch<{
    Params: { id: string; capability: string };
    Body: { decision: "allow" | "ask" | "deny" | null };
  }>("/api/v1/devices/:id/permissions/:capability", async (request, reply) => {
    const decision = request.body?.decision ?? null;
    if (decision !== null && !PERMISSION_DECISIONS.includes(decision)) {
      return reply.code(400).send({
        ok: false,
        error: "decision must be allow, ask, deny or null",
      });
    }
    const { id, capability } = request.params;
    permissions.setForDevice(id, capability, decision);
    store.audit("api", "device.permission", {
      deviceId: id,
      capability,
      decision,
    });
    events.publish("permission.updated", {
      deviceId: id,
      capability,
      decision,
    });
    return { ok: true, effective: permissions.get(capability, id) };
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
          error: error instanceof Error ? error.message : "Permission denied",
        });
      }
    },
  );

  app.get<{ Querystring: { q?: string; limit?: string } }>(
    "/api/v1/conversations",
    async (request) => ({
      conversations: request.query.q
        ? store.searchConversations(
            request.query.q,
            Math.max(1, Math.min(500, Number(request.query.limit ?? 50))),
          )
        : store.listConversations(
            Math.max(1, Math.min(500, Number(request.query.limit ?? 50))),
          ),
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/messages",
    async (request) => ({
      messages: store.conversationMessages(request.params.id, 100),
    }),
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/conversations/:id/export",
    async (request, reply) => {
      const exported = store.exportConversation(request.params.id);
      if (!exported)
        return reply.code(404).send({ error: "Conversation not found" });
      return exported;
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/conversations/:id",
    async (request) => ({
      ok: store.deleteConversation(request.params.id),
    }),
  );

  app.get<{ Querystring: { category?: string } }>(
    "/api/v1/memories",
    async (request) => {
      permissions.assertAllowed("memory.read");
      return { memories: store.listMemories(request.query.category) };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/memories/:id",
    async (request, reply) => {
      try {
        permissions.assertAllowed("memory.write");
        return { ok: store.forgetMemory(Number(request.params.id)) };
      } catch (error) {
        return reply.code(403).send({
          ok: false,
          error:
            error instanceof Error ? error.message : "Memory permission denied",
        });
      }
    },
  );

  app.get("/api/v1/notes", async () => ({ notes: store.listNotes() }));
  app.post<{ Body: { title: string; body?: string; tags?: string[] } }>(
    "/api/v1/notes",
    async (request) => ({
      note: store.createNote(
        request.body.title,
        request.body.body ?? "",
        request.body.tags ?? [],
      ),
    }),
  );
  app.delete<{ Params: { id: string } }>(
    "/api/v1/notes/:id",
    async (request) => ({
      ok: store.deleteNote(Number(request.params.id)),
    }),
  );

  app.get<{ Params: { name: string } }>(
    "/api/v1/lists/:name",
    async (request) => store.getList(request.params.name),
  );
  app.post<{ Params: { name: string }; Body: { text: string } }>(
    "/api/v1/lists/:name/items",
    async (request) => ({
      item: store.addListItem(request.params.name, request.body.text),
    }),
  );
  app.patch<{ Params: { id: string }; Body: { checked: boolean } }>(
    "/api/v1/list-items/:id",
    async (request) => ({
      ok: store.checkListItem(Number(request.params.id), request.body.checked),
    }),
  );
  app.delete<{ Params: { name: string } }>(
    "/api/v1/lists/:name/checked",
    async (request) => ({
      removed: store.clearChecked(request.params.name),
    }),
  );

  app.get("/api/v1/timers", async () => ({ timers: store.listTimers() }));
  app.post<{ Body: { name?: string; durationMs: number } }>(
    "/api/v1/timers",
    async (request) => ({
      timer: store.createTimer(
        request.body.name ?? "Timer",
        request.body.durationMs,
      ),
    }),
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/timers/:id/pause",
    async (request) => ({
      ok: store.pauseTimer(Number(request.params.id)),
    }),
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/timers/:id/resume",
    async (request) => ({
      ok: store.resumeTimer(Number(request.params.id)),
    }),
  );
  app.post<{ Params: { id: string }; Body: { deltaMs: number } }>(
    "/api/v1/timers/:id/add-time",
    async (request) => ({
      ok: store.addTimerTime(Number(request.params.id), request.body.deltaMs),
    }),
  );
  app.delete<{ Params: { id: string } }>(
    "/api/v1/timers/:id",
    async (request) => ({
      ok: store.cancelTimer(Number(request.params.id)),
    }),
  );

  app.get("/api/v1/alarms", async () => ({ alarms: store.listAlarms() }));
  app.post<{ Body: { name?: string; fireAt: string; repeatRule?: string } }>(
    "/api/v1/alarms",
    async (request) => ({
      alarm: store.createAlarm(
        request.body.name ?? "Alarm",
        request.body.fireAt,
        request.body.repeatRule,
      ),
    }),
  );

  app.delete<{ Params: { id: string } }>(
    "/api/v1/alarms/:id",
    async (request) => ({
      ok: store.deleteAlarm(Number(request.params.id)),
    }),
  );

  app.get<{ Querystring: { unreadOnly?: string } }>(
    "/api/v1/notifications",
    async (request) => {
      permissions.assertAllowed("notifications.read");
      return {
        notifications: store.listNotifications(
          100,
          request.query.unreadOnly === "true",
        ),
      };
    },
  );

  app.post<{
    Body: { title: string; body?: string; priority?: string; source?: string };
  }>("/api/v1/notifications", async (request) => {
    permissions.assertAllowed("notifications.send");
    const notification = store.createNotification(
      request.body.title,
      request.body.body ?? "",
      request.body.priority ?? "normal",
      request.body.source ?? "api",
    );
    events.publish("notification.created", notification);
    return { notification };
  });

  app.patch<{ Params: { id: string }; Body: { read: boolean } }>(
    "/api/v1/notifications/:id",
    async (request) => ({
      ok: store.markNotificationRead(
        Number(request.params.id),
        request.body.read,
      ),
    }),
  );

  app.post<{ Params: { key: string }; Body: unknown }>(
    "/api/v1/routines/webhook/:key",
    async (request) => ({
      ok: true,
      results: await routines.triggerWebhook(request.params.key, request.body),
    }),
  );

  const secretsDenied = (reply: {
    code(status: number): { send(body: unknown): unknown };
  }) =>
    permissions.get("secrets.manage") === "deny"
      ? reply
          .code(403)
          .send({ ok: false, error: "Permission denied: secrets.manage" })
      : undefined;
  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  // Other services post here with the source's secret; no Jarvis API token is needed.
  app.post<{
    Params: { source: string };
    Querystring: { secret?: string };
    Body: unknown;
  }>("/api/v1/webhooks/in/:source", async (request, reply) => {
    const header = request.headers["x-jarvis-webhook-secret"];
    const authorization = request.headers.authorization ?? "";
    const secret =
      (typeof header === "string" ? header : "") ||
      (authorization.startsWith("Bearer ") ? authorization.slice(7) : "") ||
      (request.query.secret ?? "");
    const job = webhooks.receive(
      request.params.source,
      secret,
      request.body ?? null,
    );
    if (job === undefined) {
      return reply
        .code(401)
        .send({ ok: false, error: "Unknown webhook source or wrong secret" });
    }
    return reply.code(202).send({ ok: true, queued: job });
  });

  app.get("/api/v1/webhooks/sources", async (_request, reply) => {
    return secretsDenied(reply) ?? { sources: webhooks.listSources() };
  });
  app.post<{ Body: { name: string } }>(
    "/api/v1/webhooks/sources",
    async (request, reply) => {
      const denied = secretsDenied(reply);
      if (denied) return denied;
      try {
        const source = webhooks.createSource(String(request.body?.name ?? ""));
        store.audit("api", "webhook.source.create", { name: source.name });
        return { ok: true, ...source };
      } catch (error) {
        return reply.code(400).send({ ok: false, error: errorText(error) });
      }
    },
  );
  app.delete<{ Params: { name: string } }>(
    "/api/v1/webhooks/sources/:name",
    async (request, reply) => {
      return (
        secretsDenied(reply) ?? {
          ok: webhooks.deleteSource(request.params.name),
        }
      );
    },
  );
  app.get("/api/v1/webhooks/subscriptions", async (_request, reply) => {
    return (
      secretsDenied(reply) ?? { subscriptions: webhooks.listSubscriptions() }
    );
  });
  app.post<{ Body: { url: string; events: string[] } }>(
    "/api/v1/webhooks/subscriptions",
    async (request, reply) => {
      const denied = secretsDenied(reply);
      if (denied) return denied;
      try {
        const subscription = webhooks.addSubscription(
          String(request.body?.url ?? ""),
          Array.isArray(request.body?.events)
            ? request.body.events.map(String)
            : [],
        );
        store.audit("api", "webhook.subscription.create", {
          id: subscription.id,
          url: subscription.url,
        });
        return { ok: true, ...subscription };
      } catch (error) {
        return reply.code(400).send({ ok: false, error: errorText(error) });
      }
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/v1/webhooks/subscriptions/:id",
    async (request, reply) => {
      return (
        secretsDenied(reply) ?? {
          ok: webhooks.deleteSubscription(request.params.id),
        }
      );
    },
  );

  app.get<{ Querystring: { status?: JobStatus; limit?: string } }>(
    "/api/v1/queue",
    async (request) => ({
      stats: queue.stats(),
      jobs: queue.list({
        status: request.query.status,
        limit: Number(request.query.limit ?? 50),
      }),
    }),
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/queue/:id/retry",
    async (request, reply) => {
      return queue.retry(Number(request.params.id))
        ? { ok: true }
        : reply
            .code(404)
            .send({ ok: false, error: "No failed job with that id" });
    },
  );

  app.get("/api/v1/polls", async () => ({ polls: polls.list() }));
  app.post<{ Body: PollInput }>("/api/v1/polls", async (request, reply) => {
    try {
      return {
        ok: true,
        poll: polls.create(request.body ?? ({} as PollInput)),
      };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: errorText(error) });
    }
  });
  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/api/v1/polls/:id",
    async (request) => ({
      ok: polls.setEnabled(
        Number(request.params.id),
        Boolean(request.body?.enabled),
      ),
    }),
  );
  app.delete<{ Params: { id: string } }>(
    "/api/v1/polls/:id",
    async (request) => ({
      ok: polls.delete(Number(request.params.id)),
    }),
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/polls/:id/run",
    async (request, reply) => {
      try {
        return { ok: true, poll: await polls.run(Number(request.params.id)) };
      } catch (error) {
        return reply.code(404).send({ ok: false, error: errorText(error) });
      }
    },
  );

  app.get("/api/v1/routines", async () => ({ routines: store.listRoutines() }));
  app.get("/api/v1/routines/export", async () => ({
    routines: store.exportRoutines(),
  }));
  app.post<{
    Body: {
      routines: Array<{
        name: string;
        enabled?: boolean;
        trigger: unknown;
        actions: unknown[];
        conditions?: unknown[];
      }>;
    };
  }>("/api/v1/routines/import", async (request) => ({
    routines: store.importRoutines(request.body.routines ?? []),
  }));
  app.post<{
    Body: {
      name: string;
      trigger?: unknown;
      actions: unknown[];
      conditions?: unknown[];
    };
  }>("/api/v1/routines", async (request) => ({
    routine: store.createRoutine(
      request.body.name,
      request.body.trigger ?? { type: "manual" },
      request.body.actions,
      request.body.conditions ?? [],
    ),
  }));
  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>(
    "/api/v1/routines/:id",
    async (request) => ({
      ok: store.setRoutineEnabled(
        Number(request.params.id),
        request.body.enabled,
      ),
    }),
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/routines/:id/run",
    async (request, reply) => {
      try {
        return {
          ok: true,
          result: await routines.run(Number(request.params.id)),
        };
      } catch (error) {
        return reply.code(400).send({
          ok: false,
          error: error instanceof Error ? error.message : "Routine failed",
        });
      }
    },
  );

  app.get("/api/v1/reminders", async () => ({
    reminders: store.listReminders(),
  }));
  app.post<{ Body: { text: string; fireAt: string; repeatRule?: string } }>(
    "/api/v1/reminders",
    async (request) => ({
      reminder: store.createReminder(
        request.body.text,
        request.body.fireAt,
        request.body.repeatRule,
      ),
    }),
  );
  app.post<{ Params: { id: string } }>(
    "/api/v1/reminders/:id/complete",
    async (request) => ({
      ok: store.completeReminder(Number(request.params.id)),
    }),
  );

  app.post<{ Params: { id: string }; Body: { durationMs: number } }>(
    "/api/v1/reminders/:id/snooze",
    async (request) => ({
      ok: store.snoozeReminder(
        Number(request.params.id),
        request.body.durationMs,
      ),
    }),
  );
  app.delete<{ Params: { id: string } }>(
    "/api/v1/reminders/:id",
    async (request) => ({
      ok: store.deleteReminder(Number(request.params.id)),
    }),
  );

  app.get("/api/v1/home-assistant/states", async (_request, reply) => {
    permissions.assertAllowed("smart-home.read");
    if (homeAssistant.state === "disabled")
      return reply
        .code(503)
        .send({ error: "Home Assistant is not configured" });
    return homeAssistant.states();
  });

  app.post<{
    Body: {
      entityId: string;
      action: "on" | "off";
      data?: Record<string, unknown>;
    };
  }>("/api/v1/home-assistant/entity", async (request, reply) => {
    try {
      permissions.assertAllowed("smart-home.control");
      const result =
        request.body.action === "on"
          ? await homeAssistant.turnOn(request.body.entityId, request.body.data)
          : await homeAssistant.turnOff(request.body.entityId);
      return { ok: true, result };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Home Assistant action failed";
      if (message.startsWith("Permission"))
        return reply.code(403).send({ ok: false, error: message });
      throw error;
    }
  });

  app.post<{
    Body: { topic: string; payload: string; retain?: boolean; qos?: 0 | 1 | 2 };
  }>("/api/v1/mqtt/publish", async (request, reply) => {
    try {
      permissions.assertAllowed("mqtt.publish");
      await mqtt.publish(request.body.topic, request.body.payload, {
        retain: request.body.retain,
        qos: request.body.qos,
      });
      return { ok: true };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "MQTT publish failed";
      if (message.startsWith("Permission"))
        return reply.code(403).send({ ok: false, error: message });
      throw error;
    }
  });

  app.post<{ Body: { topic: string; qos?: 0 | 1 | 2 } }>(
    "/api/v1/mqtt/subscribe",
    async (request) => {
      permissions.assertAllowed("mqtt.subscribe");
      await mqtt.subscribe(request.body.topic, request.body.qos ?? 0);
      return { ok: true };
    },
  );

  app.post<{ Body: { keyword?: string; deviceId?: string } }>(
    "/api/v1/satellite/wake",
    async (request) => {
      events.publish("voice.listening", {
        keyword: request.body.keyword ?? null,
        deviceId: request.body.deviceId ?? null,
      });
      return { ok: true };
    },
  );

  app.post<{ Body: { state: string; deviceId?: string } }>(
    "/api/v1/satellite/state",
    async (request) => {
      const allowed = new Set([
        "idle",
        "listening",
        "thinking",
        "speaking",
        "error",
      ]);
      const state = allowed.has(request.body.state)
        ? request.body.state
        : "idle";
      events.publish(`voice.${state}`, {
        deviceId: request.body.deviceId ?? null,
      });
      return { ok: true, state };
    },
  );

  app.post<{ Body: { text: string; respond?: boolean; deviceId?: string } }>(
    "/api/v1/satellite/transcript",
    async (request) => {
      events.publish("voice.transcript", {
        text: request.body.text,
        deviceId: request.body.deviceId ?? null,
      });

      if (!request.body.respond) {
        return { ok: true };
      }

      const conversationId = `satellite:${request.body.deviceId ?? "default"}`;
      const history = store.conversationMessages(conversationId, 24) as Array<{
        role: "user" | "assistant";
        content: string;
      }>;
      store.appendConversationMessage(
        conversationId,
        "user",
        request.body.text,
      );

      const response = await agent.chat(
        [
          ...history.map((item) => ({
            role: item.role,
            content: item.content,
          })),
          { role: "user", content: request.body.text },
        ],
        conversationId,
        undefined,
        { deviceId: request.body.deviceId ?? null },
      );

      store.appendConversationMessage(
        conversationId,
        "assistant",
        response.content,
      );

      events.publish("voice.reply", {
        text: response.content,
        deviceId: request.body.deviceId ?? null,
      });

      return {
        ok: true,
        reply: response.content,
        trace: response.trace,
        conversationId,
      };
    },
  );

  app.post<{
    Body: { deviceId?: string; event?: "ended" | "error"; error?: string };
  }>("/api/v1/satellite/media", async (request, reply) => {
    const deviceId = request.body?.deviceId?.trim();
    if (!deviceId)
      return reply.code(400).send({ ok: false, error: "deviceId is required" });
    player.addSatellite(deviceId);
    const event = request.body.event === "error" ? "error" : "ended";
    return { ok: player.report(deviceId, event, request.body.error) };
  });

  app.get("/api/v1/media/status", async () => ({
    ...player.status(),
    speakers: player.listOutputs(),
  }));

  app.get("/api/v1/media/queue", async () => ({ queue: player.queueItems() }));

  app.post<{ Params: { action: string } }>(
    "/api/v1/media/:action",
    async (request, reply) => {
      const action = request.params.action;
      if (!["pause", "resume", "stop", "next", "previous"].includes(action)) {
        return reply
          .code(404)
          .send({ ok: false, error: `Unknown media action: ${action}` });
      }
      permissions.assertAllowed("media.control");
      try {
        await player[
          action as "pause" | "resume" | "stop" | "next" | "previous"
        ]();
      } catch (error) {
        return reply.code(400).send({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return { ok: true, ...player.status() };
    },
  );

  const AUDIO_TYPES: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".wma": "audio/x-ms-wma",
  };

  // Satellites stream local music from here. Range requests allow seeking.
  app.get<{ Params: { id: string } }>(
    "/api/v1/media/tracks/:id/stream",
    async (request, reply) => {
      const track = library.track(request.params.id);
      if (!track)
        return reply.code(404).send({ ok: false, error: "Unknown track" });
      let size: number;
      try {
        size = (await fs.stat(track.path)).size;
      } catch {
        return reply
          .code(404)
          .send({ ok: false, error: "The file is gone; rescan the library" });
      }
      reply
        .header("accept-ranges", "bytes")
        .type(
          AUDIO_TYPES[path.extname(track.path).toLowerCase()] ??
            "application/octet-stream",
        );
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
      if (range && (range[1] || range[2])) {
        const start = range[1]
          ? Number(range[1])
          : Math.max(0, size - Number(range[2]));
        const end =
          range[1] && range[2]
            ? Math.min(Number(range[2]), size - 1)
            : size - 1;
        if (start >= size || start > end) {
          return reply
            .code(416)
            .header("content-range", `bytes */${size}`)
            .send();
        }
        reply
          .code(206)
          .header("content-range", `bytes ${start}-${end}/${size}`)
          .header("content-length", end - start + 1);
        return reply.send(createReadStream(track.path, { start, end }));
      }
      reply.header("content-length", size);
      return reply.send(createReadStream(track.path));
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/media/tracks/:id/art",
    async (request, reply) => {
      const art = await library.art(request.params.id).catch(() => undefined);
      if (!art)
        return reply.code(404).send({ ok: false, error: "No album art" });
      return reply
        .type(art.format)
        .header("cache-control", "max-age=86400")
        .send(Buffer.from(art.data));
    },
  );

  type ChatBody = {
    message?: string;
    messages?: ChatMessage[];
    conversationId?: string;
    /** The device asking, so its permission rules apply. */
    deviceId?: string;
  };
  type ChatDelta = (
    text: string,
    step: number,
    conversationId: string | null,
  ) => void;

  const hasChatInput = (body?: ChatBody) =>
    Boolean(body?.messages?.length || body?.message);

  async function chatTurn(body: ChatBody, onDelta?: ChatDelta) {
    const started = Date.now();
    const timed = <T extends object>(result: T) => {
      const elapsed = Date.now() - started;
      metrics.ai.count++;
      metrics.ai.totalMs += elapsed;
      metrics.ai.lastMs = elapsed;
      return { ...result, latencyMs: elapsed };
    };
    if (body.messages && body.messages.length > 0) {
      const conversationId = body.conversationId ?? null;
      const response = await agent.chat(
        body.messages,
        conversationId,
        onDelta && ((text, step) => onDelta(text, step, conversationId)),
        { deviceId: body.deviceId ?? null },
      );
      return timed({ ...response, conversationId });
    }

    const message = body.message ?? "";
    const conversationId = body.conversationId ?? randomUUID();
    const history = store.conversationMessages(conversationId, 30) as Array<{
      role: "user" | "assistant";
      content: string;
    }>;

    store.appendConversationMessage(conversationId, "user", message);

    const response = await agent.chat(
      [
        ...history.map(
          (item) =>
            ({
              role: item.role,
              content: item.content,
            }) as ChatMessage,
        ),
        { role: "user", content: message },
      ],
      conversationId,
      onDelta && ((text, step) => onDelta(text, step, conversationId)),
      { deviceId: body.deviceId ?? null },
    );

    store.appendConversationMessage(
      conversationId,
      "assistant",
      response.content,
    );

    return timed({ ...response, conversationId });
  }

  app.post<{ Body: ChatBody }>("/api/v1/chat", async (request, reply) => {
    permissions.assertAllowed("assistant.chat");

    if (!hasChatInput(request.body)) {
      return reply.code(400).send({
        error: "Provide either message or messages",
      });
    }

    return chatTurn(request.body);
  });

  // Server-sent events: "delta" with each piece of text, then "done" with the full reply
  // (the same body /api/v1/chat returns), or "error".
  app.post<{ Body: ChatBody }>(
    "/api/v1/chat/stream",
    async (request, reply) => {
      permissions.assertAllowed("assistant.chat");

      if (!hasChatInput(request.body)) {
        return reply.code(400).send({
          error: "Provide either message or messages",
        });
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const send = (event: string, data: unknown) => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const result = await chatTurn(
          request.body,
          (text, step, conversationId) => {
            send("delta", { text, step });
            events.publish("chat.delta", { conversationId, text, step });
          },
        );
        send("done", result);
      } catch (error) {
        send("error", {
          error: error instanceof Error ? error.message : "Chat failed",
        });
      } finally {
        reply.raw.end();
      }
    },
  );

  return app;
}
