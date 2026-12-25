import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { z } from "zod";
import { spawn as spawnProcess } from "node:child_process";
import { config, configSchema } from "./config.js";
import { CoreSettings } from "./utils/core-settings.js";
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
  type ApprovalDecision
} from "./permissions/approval-manager.js";
import { ApprovalRequiredError, PermissionManager } from "./permissions/permission-manager.js";
import { createAssistantPlugin } from "./plugins/assistant-plugin.js";
import { androidPlugin } from "./plugins/android-plugin.js";
import { BrowserVault, createBrowserPlugin, searchPageUrl } from "./plugins/browser-plugin.js";
import { createDiscordPlugin } from "./plugins/discord-plugin.js";
import { createDiscoveryPlugin } from "./plugins/discovery-plugin.js";
import { documentsPlugin } from "./plugins/documents-plugin.js";
import { createDevicesPlugin } from "./plugins/devices-plugin.js";
import { computerPlugin } from "./plugins/computer-plugin.js";
import { desktopInputPlugin } from "./plugins/desktop-input-plugin.js";
import { createDockerPlugin } from "./plugins/docker-plugin.js";
import { createFilesPlugin } from "./plugins/files-plugin.js";
import { FileWatchers } from "./plugins/file-formats.js";
import { createRoutinesPlugin } from "./plugins/routines-plugin.js";
import { exportRoutines, routineDefinitionSchema, routineExportSchema } from "./assistant/routine-engine.js";
import { mayInterrupt, shouldReadAloud, PRIORITIES } from "./assistant/notification-policy.js";
import { createGithubPlugin } from "./plugins/github-plugin.js";
import { createGooglePlugin } from "./plugins/google-plugin.js";
import { createHomeAssistantPlugin } from "./plugins/home-assistant-plugin.js";
import { createMemoryPlugin } from "./plugins/memory-plugin.js";
import { createNotificationsPlugin } from "./plugins/notifications-plugin.js";
import { createNativeNotificationPlugin, nativeNotify } from "./plugins/native-notification-plugin.js";
import { createMqttPlugin } from "./plugins/mqtt-plugin.js";
import { EventQueue, type JobStatus } from "./events/event-queue.js";
import { WebhookService } from "./events/webhooks.js";
import { PollingService, type PollInput } from "./assistant/poller.js";
import { MockHomeAssistantIntegration, MockMqttIntegration } from "./integrations/mock.js";
import type { IntegrationLogLevel } from "./integrations/manager.js";
import { loadExternalPlugins } from "./plugins/external.js";
import { pluginManifestJsonSchema } from "./plugins/manifest.js";
import { createPluginManagerPlugin } from "./plugins/plugin-manager-plugin.js";
import { PERMISSION_DECISIONS } from "./permissions/permission-manager.js";
import { offlineCache } from "./utils/offline-cache.js";
import { monitoringPlugin } from "./plugins/monitoring-plugin.js";
import { createMediaServersPlugin } from "./plugins/media-servers-plugin.js";
import { createLanSmartHomePlugin } from "./plugins/lan-smart-home-plugin.js";
import { createSearchPlugin } from "./plugins/search-plugin.js";
import { powerPlugin } from "./plugins/power-plugin.js";
import { createSpotifyPlugin } from "./plugins/spotify-plugin.js";
import { createStreamingPlugin } from "./plugins/streaming-plugin.js";
import { KickChannel, TwitchChannel } from "./integrations/streaming.js";
import { ObsIntegration, localObsPassword } from "./integrations/obs.js";
import { StreamChat } from "./integrations/stream-chat.js";
import { createObsPlugin } from "./plugins/obs-plugin.js";
import { createGameLibraryPlugin } from "./plugins/game-library-plugin.js";
import { createGameHelperPlugin, type ConsoleSettings, type GameProgress } from "./plugins/game-helper-plugin.js";
import { PsnClient } from "./games/consoles.js";
import { useCustomGames, type CustomGame } from "./games/library.js";
import { announce as announceAloud } from "./assistant/alerts.js";
import { createSpicetifyPlugin } from "./plugins/spicetify-plugin.js";
import { SpicetifyBridge } from "./integrations/spicetify.js";
import { shellPlugin } from "./plugins/shell-plugin.js";
import { createSshPlugin } from "./plugins/ssh-plugin.js";
import { createWeatherPlugin, WeatherPlaces } from "./plugins/weather-plugin.js";
import { utilitiesPlugin } from "./plugins/utilities-plugin.js";
import { createYoutubePlugin } from "./plugins/youtube-plugin.js";
import { createVoicePlugin } from "./plugins/voice-plugin.js";
import { createWolPlugin } from "./plugins/wol-plugin.js";
import { windowPlugin } from "./plugins/window-plugin.js";
import { createWindowsPlugin } from "./plugins/windows-plugin.js";
import { createMusicPlugin } from "./plugins/music-plugin.js";
import { createNewsPlugin } from "./plugins/news-plugin.js";
import { WeatherIntegration } from "./integrations/weather.js";
import { downloadStartupMusic, installBundledIntro, isLink } from "./assistant/startup-music.js";
import { DEFAULT_WELCOME, isMorning, localDay, morningText, updateLine, withAddress, DEFAULT_AFTERNOON, DEFAULT_NIGHT, greetingKind, type GreetingKind } from "./assistant/startup-greeting.js";
import { NewsService } from "./integrations/news.js";
import { RadioFavourites, RadioIntegration } from "./integrations/radio.js";
import { SearxngIntegration } from "./integrations/searxng.js";
import { OmniRouteSearch } from "./integrations/omniroute-search.js";
import { OmniRouteClient } from "./integrations/omniroute.js";
import { createOmniRoutePlugin } from "./plugins/omniroute-plugin.js";
import { WebSearch } from "./integrations/web-search.js";
import { DuckDuckGoSearch } from "./integrations/duckduckgo.js";
import { MqttBridge } from "./integrations/mqtt-bridge.js";
import { CustomTtsProvider } from "./voice/custom-tts.js";
import type { SpeechProvider } from "./voice/speech.js";
import { MusicLibrary } from "./media/library.js";
import { MediaPlayer, ProcessOutput } from "./media/player.js";
import { Settings } from "./storage/settings.js";
import { createReadStream } from "node:fs";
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
import fsSync from "node:fs";
import { X509Certificate, randomBytes as cryptoRandomBytes, timingSafeEqual as safeEqual, createHash as sha } from "node:crypto";
import os from "node:os";
import type { Readable } from "node:stream";
import QRCode from "qrcode";
import type { FastifyServerOptions } from "fastify";
import { AgentFiles } from "./devices/agent-files.js";
import { NetworkDevices } from "./devices/network-devices.js";
import { createMediaServers } from "./plugins/media-servers-plugin.js";
import { UpnpClient } from "./integrations/upnp.js";
import { createDocumentsPlugin } from "./plugins/documents-plugin.js";
import { createMapsPlugin } from "./plugins/maps-plugin.js";
import { createWorldPlugin, placeResolver } from "./plugins/world-plugin.js";
import { AiProfiles, AiSwitch, type ProfileInput } from "./ai/profiles.js";
import { WorldIntel } from "./integrations/world-intel.js";
import { AtcReceiver } from "./integrations/sdr.js";
import { LocalSatellite } from "./voice/local-satellite.js";
import { NowPlayingDetector, type NowPlayingAction } from "./media/now-playing.js";
import { createNowPlayingPlugin } from "./plugins/now-playing-plugin.js";
import { fileURLToPath } from "node:url";
import { WinDesktop } from "./computer/win-helper.js";
import { GameAssistant } from "./games/game-assistant.js";
import { StorageCleaner } from "./computer/storage.js";
import { DevWorkspace } from "./computer/dev-tools.js";
import { createComputerUsePlugin } from "./plugins/computer-use-plugin.js";
import { createHardwarePlugin } from "./plugins/hardware-plugin.js";
import { LhmReader, installLibrary } from "./computer/lhm-sensors.js";
import { createGamesPlugin } from "./plugins/games-plugin.js";
import { createStoragePlugin } from "./plugins/storage-plugin.js";
import { createDevPlugin } from "./plugins/dev-plugin.js";
import { MailAccounts, MAIL_PRESETS } from "./integrations/mail-accounts.js";
import { autoconfig } from "./integrations/mail-autoconfig.js";
import { NEWS_REGIONS, BUILT_IN_TOPICS, findRegion, citations as newsCitations } from "./integrations/news.js";
import { asksQuestion, spokenText } from "./voice/spoken.js";
import { VrChatService } from "./integrations/vrchat.js";
import { createAccountsPlugin, startVrchatReminders } from "./plugins/accounts-plugin.js";
import { CORE_VERSION } from "./plugins/manifest.js";
import { UpdateChecker } from "./updates/update-check.js";
import { registerWorldRoutes } from "./world/routes.js";
import { NominatimProvider, OsrmProvider } from "./integrations/maps.js";
import { SystemMonitor, readLive, parseAlertRules, seriesSvg, METRICS, METRIC_UNITS, type Metric } from "./assistant/system-monitor.js";
import { createSystemHealthPlugin } from "./plugins/system-health-plugin.js";
import { PiperManager } from "./voice/piper.js";
import { createPiperPlugin } from "./plugins/piper-plugin.js";
import { EventReminders, StateWatcher } from "./assistant/state-triggers.js";
import { createEventRemindersPlugin } from "./plugins/event-reminders-plugin.js";
import { Accounts, LoginLimiter, addressAllowed, isLoopback, type Role } from "./security/accounts.js";
import { osKeyProtector } from "./security/key-store.js";
import { BUILT_IN_PROFILES, customProfile, profileRules, type PermissionProfile } from "./permissions/profiles.js";
import { DEFAULT_RULES } from "./permissions/permission-manager.js";
import { isReachable } from "./plugins/wol-plugin.js";

/** Zod issues as one readable line, such as "actions: Required". */
function issuesText(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`).join("; ");
}

/** The TLS certificate and key, if TLS_CERT_FILE and TLS_KEY_FILE are set. */
function tlsOptions(): { cert: Buffer; key: Buffer; fingerprint: string } | undefined {
  if (!config.tls.certFile && !config.tls.keyFile) return undefined;
  if (!config.tls.certFile || !config.tls.keyFile) throw new Error("Set both TLS_CERT_FILE and TLS_KEY_FILE");
  const cert = fsSync.readFileSync(config.tls.certFile);
  return { cert, key: fsSync.readFileSync(config.tls.keyFile), fingerprint: new X509Certificate(cert).fingerprint256 };
}

/** Admin-only API: secrets, users, security, permissions, revoking and pairing. */
function adminOnly(method: string, url: string): boolean {
  const path = url.split("?")[0];
  if (/^\/api\/v1\/(secrets|security|pairing|audit|browser\/logins|auth\/users)(\/|$)/.test(path)) return true;
  if (/^\/api\/v1\/auth\/sessions(\/|$)/.test(path) && method === "GET" && !path.endsWith("/mine")) return true;
  if (/^\/api\/v1\/permissions(\/|$)/.test(path) && method !== "GET") return true;
  // Saving or switching AI providers handles API keys; testing and listing models do not.
  if (/^\/api\/v1\/ai\/profiles(\/[^/]+(\/activate)?)?$/.test(path) && method !== "GET" && !/\/(test|models)$/.test(path)) return true;
  if (path === "/api/v1/ai/backup") return true;
  if (/^\/api\/v1\/voice\/satellite\/local\//.test(path) && method !== "GET") return true;
  // Adding mail accounts and signing in to VRChat handle passwords.
  if (/^\/api\/v1\/(mail|vrchat)(\/|$)/.test(path) && method !== "GET") return true;
  if (/^\/api\/v1\/(integrations|devices)\/[^/]+\/revoke$/.test(path)) return true;
  // Installs software (the sensor library, the Spotify extension); shows the Spotify pairing code.
  if (path === "/api/v1/hardware/sensors/install") return true;
  if (/^\/api\/v1\/spicetify\/(install|pairing|diagnose)/.test(path)) return true;
  if (path === "/api/v1/updates/settings") return true;
  // Holds the OBS password.
  if (path === "/api/v1/streaming/settings") return true;
  // The core's own settings hold every key and token; restarting stops everything.
  if (/^\/api\/v1\/core\/(settings|restart)$/.test(path)) return true;
  // Holds the PlayStation sign-in and the PS5 Remote Play credential.
  if (/^\/api\/v1\/consoles\//.test(path) && method !== "GET") return true;
  if (path === "/api/v1/startup" && method === "POST") return true;
  if (path === "/api/v1/setup" && method === "POST") return true;
  if (/^\/api\/v1\/devices\/[^/]+\/permissions/.test(path) && method !== "GET") return true;
  return false;
}

const sameSecret = (a: string, b: string) => {
  const left = sha("sha256").update(a).digest();
  const right = sha("sha256").update(b).digest();
  return safeEqual(left, right);
};

/** Vault secrets each integration keeps, for revoking them. */
const INTEGRATION_SECRETS: Record<string, string[]> = {
  "home-assistant": ["HOME_ASSISTANT_TOKEN"],
  mqtt: ["MQTT_PASSWORD"],
  jellyfin: ["JELLYFIN_API_KEY", "JELLYFIN_USER"],
  plex: ["PLEX_TOKEN"],
  kodi: ["KODI_PASSWORD"],
  discord: ["DISCORD_BOT_TOKEN"],
  github: ["GITHUB_TOKEN"],
  hue: ["HUE_USERNAME"],
  omniroute: ["OMNIROUTE_API_KEY"],
  "custom-tts": ["CUSTOM_TTS_API_KEY"]
};
const INTEGRATION_PREFIXES: Record<string, string[]> = { ssh: ["SSH_PASSWORD_", "SSH_PASSPHRASE_"], browser: ["browser.login.", "browser.session.", "browser.profile-cookies."] };

export async function createServer(initialAi: AiProvider) {
  // The AI provider can be switched while running; everything uses this stand-in.
  const aiSwitch = new AiSwitch(initialAi);
  const ai = aiSwitch.provider;
  const tls = tlsOptions();
  const fastifyOptions: FastifyServerOptions = { logger: true };
  // Fastify serves https (and wss for the WebSocket) when given a certificate.
  if (tls) Object.assign(fastifyOptions, { https: { cert: tls.cert, key: tls.key } });
  const app = Fastify(fastifyOptions);
  // Agents upload screenshots and files as raw bytes; the route streams them to disk.
  app.addContentTypeParser("application/octet-stream", (_request, payload, done) => done(null, payload));
  await app.register(websocket);

  const database = new JarvisDatabase();
  const store = new AssistantStore(database);
  const secrets = new SecretVault(database, config.dataDir, config.secretKey, config.keyStore === "os" ? osKeyProtector() : undefined);
  const events = new EventBus();
  const credentials = new Credentials(secrets);
  const oauth = new OAuthManager(secrets, credentials, events, config.port, config.oauthRelayUrl);
  const devices = new DeviceRegistry(database);
  const discovery = new DiscoveryService();
  const scheduler = new Scheduler(store, events);
  const alerts = new AlertService(store, events, nativeNotify, () => config.notifications);
  const permissions = new PermissionManager(database);
  const approvals = new ApprovalManager();
  const plugins = new PluginRegistry(database);
  const tools = new ToolRouter(permissions, plugins);
  const notify = (title: string, body: string) => {
    const notification = store.createNotification(title, body, "high", "jarvis");
    events.publish("notification.created", notification);
  };
  const integrations = new IntegrationManager({
    events,
    database,
    notify,
    healthIntervalMs: config.integrationHealthMs
  });
  const routines = new RoutineEngine(store, tools, events, approvals, {
    network: () => (offlineCache.network === "offline" ? "offline" : "online"),
    // An "ai" condition: the AI answers a yes/no question about what triggered the routine.
    ask: async (question, context) => {
      const reply = await ai.chat({
        messages: [
          { role: "system", content: "You check conditions for home automations. Reply with only yes or no." },
          { role: "user", content: `${question}\n\nContext (JSON):\n${JSON.stringify(context ?? {}).slice(0, 4000)}` }
        ],
        temperature: 0
      });
      return /^\W*yes\b/i.test(reply.content);
    }
  });
  const queue = new EventQueue(database, events);
  const webhooks = new WebhookService(database, secrets, events, queue);
  const polls = new PollingService(database, tools, events);
  offlineCache.attach(database, (state) => events.publish(`network.${state}`, { state }));
  // Tool failures go into their plugin's integration log.
  tools.onExecuted = (execution) => {
    if (!execution.ok && !execution.error?.startsWith("Permission")) {
      integrations.log(execution.pluginId, "error", `${execution.tool} failed: ${execution.error}`, {
        ms: execution.ms
      });
    }
  };
  // Satellites become speakers as soon as they talk to the Core.
  events.subscribe((event) => {
    if (!event.type.startsWith("voice.")) return;
    const deviceId = (event.payload as { deviceId?: unknown } | null)?.deviceId;
    if (typeof deviceId === "string" && deviceId.trim()) player.addSatellite(deviceId);
  });
  // Important notifications also appear as desktop notifications. Alarms and
  // the desktop notification tool already show their own.
  events.subscribe((event) => {
    if (event.type !== "notification.created" || config.desktopNotifications === "off") return;
    const item = event.payload as { title?: string; body?: string; priority?: string; source?: string };
    if (item.source === "assistant" || item.source === "desktop") return;
    if (config.desktopNotifications === "high" && item.priority !== "high" && item.priority !== "critical") return;
    // Quiet hours hush everything but critical notifications. They are still saved.
    if (!mayInterrupt(config.notifications, item.priority)) return;
    nativeNotify(item.title ?? "Jarvis", item.body ?? "").catch(() => {});
  });
  // Optionally, notifications are read out on the voice satellites (NOTIFY_READ_ALOUD).
  events.subscribe((event) => {
    if (event.type !== "notification.created") return;
    const item = event.payload as { title?: string; body?: string; priority?: string; source?: string };
    // Alarms, timers and reminders speak already.
    if (item.source === "assistant") return;
    if (!shouldReadAloud(config.notifications, item.priority)) return;
    announce(events, { text: speakable(`${item.title ?? "Notification"}. ${item.body ?? ""}`) });
  });
  events.subscribe((event) => {
    if (event.type === "routine.waiting") {
      const waiting = event.payload as { name: string; tool: string };
      notify(`Routine "${waiting.name}" needs approval`, `It is waiting for approval to run ${waiting.tool}.`);
    }
  });
  const mocked = (id: string) =>
    config.mockIntegrations.includes("all") ||
    config.mockIntegrations.includes("true") ||
    config.mockIntegrations.includes(id);
  const agent = new JarvisAgent(ai, tools, events, store, approvals);

  const summarise = async (prompt: string) =>
    (
      await ai.chat({
        messages: [
          { role: "system", content: "You summarise accurately and briefly. Use only what you are given." },
          { role: "user", content: prompt }
        ],
        temperature: 0.2
      })
    ).content;
  const agentFiles = new AgentFiles(database, config.dataDir, config.devices.agentFileMaxMb * 1024 * 1024);
  const networkDevices = new NetworkDevices(database, events, async (address, port) =>
    (await isReachable(address, port ? [port] : undefined)).online
  );
  const mediaServers = createMediaServers(credentials);
  const upnp = new UpnpClient((durationMs, target) => discovery.ssdpScan(durationMs, target));
  const browserVault = new BrowserVault(secrets);
  const browser = new BrowserAutomation({}, undefined, browserVault);
  const fileWatchers = new FileWatchers(events);
  const assistantPlugin = createAssistantPlugin(store, events);
  const browserPlugin = createBrowserPlugin(browser, browserVault);
  // The desktop app shows its built-in browser when Jarvis uses it.
  browser.onActivity = (info) => events.publish("browser.show", { ...info, attached: browser.appAttached });
  // A web search also shows its results page in the app's browser, beside the spoken answer.
  events.subscribe((event) => {
    if (event.type !== "tool.requested") return;
    const call = event.payload as { name?: string; arguments?: { query?: unknown } };
    if (call?.name !== "web.search" || typeof call.arguments?.query !== "string") return;
    events.publish("browser.show", { action: "search", url: searchPageUrl(call.arguments.query), navigate: true });
  });
  const devicesPlugin = createDevicesPlugin(devices, { files: agentFiles, events });
  const discoveryPlugin = createDiscoveryPlugin(discovery, networkDevices);
  const discordPlugin = createDiscordPlugin(credentials, summarise);
  const githubPlugin = createGithubPlugin(credentials);
  const googlePlugin = createGooglePlugin(oauth.source("google"));
  const memoryPlugin = createMemoryPlugin(store);
  const mediaServersPlugin = createMediaServersPlugin(mediaServers, upnp, (name, value) => secrets.set(name, value));
  const lanSmartHomePlugin = createLanSmartHomePlugin(credentials);
  const notificationsPlugin = createNotificationsPlugin(store, events);
  const nativeNotificationPlugin = createNativeNotificationPlugin(store, events);
  const searxng = new SearxngIntegration(config.searxngUrl);
  const omniroute = new OmniRouteSearch({
    url: config.search.omniroute.url,
    apiKey: credentials.source("OMNIROUTE_API_KEY"),
    provider: config.search.omniroute.provider
  });
  const webSearch = new WebSearch([
    ...(config.search.provider === "omniroute" ? [omniroute, searxng] : [searxng, omniroute]),
    new DuckDuckGoSearch(config.search.fallback === "duckduckgo")
  ]);
  const searchPlugin = createSearchPlugin(webSearch, async (prompt) =>
    (
      await ai.chat({
        messages: [
          { role: "system", content: "You summarise web search results accurately and briefly, citing sources by number." },
          { role: "user", content: prompt }
        ],
        temperature: 0.2
      })
    ).content
  );
  const omniRoutePlugin = createOmniRoutePlugin(
    new OmniRouteClient({ url: config.search.omniroute.url, apiKey: credentials.source("OMNIROUTE_API_KEY") })
  );
  const settings = new Settings(database);
  const aiProfiles = new AiProfiles(settings, secrets, config.ai, aiSwitch, (profile) =>
    events.publish("ai.switched", { id: profile.id, label: profile.label, provider: profile.provider, model: aiSwitch.active.info?.model ?? profile.model })
  );
  // Tests pass their own fake provider; only a real start-up restores a saved choice.
  if (initialAi.info) aiProfiles.restore();
  const weatherPlaces = new WeatherPlaces(database, settings);
  const weatherIntegration = new WeatherIntegration();
  const worldIntel = new WorldIntel({ dataDir: config.dataDir, adsbLocalUrl: config.world.adsbLocalUrl, aisApiKey: config.world.aisApiKey });
  const atcReceiver = new AtcReceiver();
  const nowPlaying = new NowPlayingDetector({ artwork: config.media.nowPlayingArtwork });
  // One desktop helper (screen, OCR, controls, hardware keys) shared by computer use and games.
  const desk = new WinDesktop();
  const stopped = () => permissions.emergency;
  const games = new GameAssistant({
    builtInFolder: fileURLToPath(new URL("../games", import.meta.url)),
    userFolder: config.games.dir ? path.resolve(config.games.dir) : path.resolve(config.dataDir, "games"),
    desk,
    settings
  });
  const mailAccounts = new MailAccounts(settings, secrets);
  const sensorReader = new LhmReader(config.dataDir);
  const spicetify = new SpicetifyBridge(secrets, events, `http://127.0.0.1:${config.port}`);
  const vrchat = new VrChatService(
    { get: () => secrets.get("vrchat.session"), set: (value) => secrets.set("vrchat.session", value), delete: () => secrets.delete("vrchat.session") },
    { name: "NekoSune-Jarvis", version: CORE_VERSION, contact: config.vrchat.contact || "self-hosted Jarvis assistant" },
    (user) => events.publish("vrchat.signed_in", { displayName: user.displayName })
  );
  void vrchat.resume();
  startVrchatReminders(vrchat, config.vrchat.remindMinutes, (event, minutes) => {
    const notification = store.createNotification(
      `VRChat: ${event.title}`,
      `Starts in ${minutes} minutes${event.group ? ` (${event.group})` : ""}.`,
      "normal",
      "vrchat"
    );
    events.publish("notification.created", notification);
  });
  const cleaner = new StorageCleaner();
  const devWorkspace = new DevWorkspace(config.dev.roots, path.resolve(config.dataDir, "dev-backups"), ai, stopped);
  // The voice satellite on this computer: wake word, speech recognition and speaker.
  const localSatellite = new LocalSatellite({
    dataDir: config.dataDir,
    satelliteDir: fileURLToPath(new URL("../services/voice_satellite", import.meta.url)),
    coreUrl: `${config.tls.certFile ? "https" : "http"}://127.0.0.1:${config.port}`,
    python: config.localSatellite.python,
    extraArgs: config.localSatellite.args,
    modelsDir: config.localSatellite.modelsDir,
    device: () => {
      const index = settings.get<number | null>("voice.satellite.device", null);
      return index === null ? null : { index, name: settings.get<string | undefined>("voice.satellite.deviceName", undefined) };
    },
    asr: () => settings.get<string | undefined>("voice.satellite.asr", undefined),
    accel: () => settings.get<string | undefined>("voice.satellite.accel", undefined),
    onEvent: (type, payload) => events.publish(type, payload)
  });
  const runLocalSatellite = config.localSatellite.mode === "true" || (config.localSatellite.mode === "auto" && !config.headless);
  const worldLocations = new NominatimProvider(config.maps.nominatimUrl, config.maps.countryCodes);
  const weatherPlugin = createWeatherPlugin(weatherPlaces);
  const library = new MusicLibrary(database, config.localMusicDir);
  const player = new MediaPlayer(events, {
    outputs: [new ProcessOutput(config.media.player)],
    defaultZones: config.media.defaultZones
  });
  const musicPlugin = createMusicPlugin({
    player,
    library,
    radio: new RadioIntegration(),
    favourites: new RadioFavourites(database)
  });
  const news = new NewsService(database, {
    locale: config.newsLocale,
    searx: webSearch,
    regionSetting: () => settings.get<string | undefined>("news.region", undefined)
  });
  const newsPlugin = createNewsPlugin(news, settings, events, weatherPlaces);
  const youtubePlugin = createYoutubePlugin(webSearch);
  const spotifyPlugin = createSpotifyPlugin(oauth.source("spotify"));
  // Twitch and Kick (title, game, chat, alerts) and OBS Studio.
  const twitchChannel = new TwitchChannel(oauth.source("twitch"));
  const kickChannel = new KickChannel(oauth.source("kick"));
  const obs = new ObsIntegration(
    () => {
      const url = settings.get<string | undefined>("obs.url", undefined) ?? config.obs.url;
      // A local OBS lends its own password when none is saved here.
      return { url, password: credentials.get("OBS_WEBSOCKET_PASSWORD") || localObsPassword(url) };
    },
    events
  );
  const streamChat = new StreamChat(events, () => [settings.get<string>("startup.address", "")]);
  const customGames = { get: () => settings.get<CustomGame[]>("games.custom", []) ?? [], set: (games: CustomGame[]) => settings.set("games.custom", games) };
  useCustomGames(customGames.get);
  const psn = new PsnClient({ get: () => secrets.get("psn.tokens"), set: (value) => secrets.set("psn.tokens", value), delete: () => secrets.delete("psn.tokens") });
  const consoleSettings = {
    get: (): ConsoleSettings => ({ ...(settings.get<ConsoleSettings>("games.consoles", {}) ?? {}), ps5Credential: secrets.get("consoles.ps5.credential") || undefined }),
    set: ({ ps5Credential, ...rest }: ConsoleSettings) => {
      settings.set("games.consoles", rest);
      if (ps5Credential) secrets.set("consoles.ps5.credential", ps5Credential);
    }
  };
  const gameProgress = { get: () => settings.get<Record<string, GameProgress>>("games.progress", {}) ?? {}, set: (value: Record<string, GameProgress>) => settings.set("games.progress", value) };
  const sshPlugin = createSshPlugin(credentials, { database, events });
  const systemMonitor = new SystemMonitor(database, events, store, settings, {
    keepDays: config.monitor.historyDays,
    defaultRules: parseAlertRules(config.monitor.alerts)
  });
  const piperManager = new PiperManager(config.dataDir, {
    get: () => settings.get<string | null>("voice.piper.voice", null),
    set: (voice) => settings.set("voice.piper.voice", voice)
  }, { home: path.resolve(config.dataDir, "voice-satellite"), modelsDir: config.localSatellite.modelsDir || undefined });
  const eventReminders = new EventReminders(database, events);
  const builtInPlugins = [
    systemPlugin,
    assistantPlugin,
    createRoutinesPlugin(store, routines),
    androidPlugin,
    browserPlugin,
    computerPlugin,
    desktopInputPlugin,
    devicesPlugin,
    discoveryPlugin,
    discordPlugin,
    createDocumentsPlugin(summarise),
    createFilesPlugin(fileWatchers),
    githubPlugin,
    googlePlugin,
    memoryPlugin,
    mediaServersPlugin,
    lanSmartHomePlugin,
    monitoringPlugin,
    nativeNotificationPlugin,
    notificationsPlugin,
    powerPlugin,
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
    createStreamingPlugin([twitchChannel, kickChannel], { chat: streamChat, obs }),
    createObsPlugin(obs),
    createGameLibraryPlugin(customGames),
    createGameHelperPlugin({ ai, desk, dataDir: config.dataDir, search: webSearch, obs, psn, progress: gameProgress, consoles: consoleSettings }),
    sshPlugin,
    createMapsPlugin({
      places: weatherPlaces,
      locations: new NominatimProvider(config.maps.nominatimUrl, config.maps.countryCodes),
      routes: new OsrmProvider(config.maps.routingUrl),
      unit: config.maps.unit
    }),
    createSystemHealthPlugin(systemMonitor),
    createNowPlayingPlugin(nowPlaying),
    createComputerUsePlugin({
      desk,
      ai,
      dataDir: config.dataDir,
      stopped,
      onStep: (step) => events.publish("computer.step", step)
    }),
    createHardwarePlugin({ lhmUrl: config.hardware.sensorsUrl, reader: sensorReader }),
    createGamesPlugin(games),
    createStoragePlugin(cleaner, { stopped }),
    createDevPlugin(devWorkspace, (round) => events.publish("dev.fix.round", round)),
    createAccountsPlugin({ mail: mailAccounts, vrchat }),
    createSpicetifyPlugin(spicetify),
    createWorldPlugin({
      intel: worldIntel,
      receiver: atcReceiver,
      places: weatherPlaces,
      locations: worldLocations,
      events,
      ships: Boolean(config.world.aisApiKey)
    }),
    createPiperPlugin(piperManager),
    createEventRemindersPlugin(eventReminders),
    musicPlugin,
    newsPlugin,
    createWindowsPlugin()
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
        integrations.log("plugins", level, message, detail)
    });
    for (const plugin of loaded.plugins) {
      try {
        plugins.register(plugin);
        tools.registerMany(plugin.tools, plugin.id);
        for (const [capability, decision] of Object.entries(plugin.manifest?.permissions ?? {})) {
          permissions.setDefault(capability, decision);
        }
        integrations.log("plugins", "info", `Loaded ${plugin.id} ${plugin.version}`);
      } catch (error) {
        loaded.errors.push({
          directory: plugin.directory ?? plugin.id,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
    for (const failure of loaded.errors) {
      integrations.log("plugins", "error", `Could not load ${failure.directory}: ${failure.error}`);
      console.warn(`Plugin ${failure.directory} was not loaded: ${failure.error}`);
    }
  }

  const piper = new PiperTtsProvider(piperManager);
  // Piper comes ready: shortly after the first start it downloads its program and a voice in the
  // background, unless voice.piper.auto is off. Not while the test suite runs.
  if (settings.get<boolean>("voice.piper.auto", true) !== false && !process.env.NODE_TEST_CONTEXT) {
    const piperSetup = setTimeout(() => {
      piperManager
        .ensureReady()
        .then((fetched) => {
          if (!fetched.length) return;
          app.log.info({ fetched }, "Piper is ready");
          events.publish("voice.piper.ready", { fetched });
        })
        .catch((error) => app.log.warn(error, "Piper could not be set up; Edge voices are used instead"));
    }, 15_000);
    piperSetup.unref?.();
    app.addHook("onClose", async () => clearTimeout(piperSetup));
  }
  // The voice satellite's Python environment has edge-tts, so Edge voices work without installing it separately.
  const edgeTts = new EdgeTtsProvider([
    path.resolve(config.dataDir, "voice-satellite", "venv", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "edge-tts.exe" : "edge-tts")
  ]);
  const customTts = new CustomTtsProvider({ ...config.tts.custom, apiKey: credentials.source("CUSTOM_TTS_API_KEY") });
  const speechDir = path.resolve(config.dataDir, "tts");
  const ttsProviders: Record<"piper" | "custom" | "edge", SpeechProvider> = {
    piper: { provider: piper, format: "wav", mimeType: "audio/wav" },
    custom: { provider: customTts, format: customTts.format, mimeType: customTts.mimeType },
    edge: { provider: edgeTts, format: "mp3", mimeType: "audio/mpeg" }
  };
  const isTtsProvider = (id: unknown): id is keyof typeof ttsProviders =>
    typeof id === "string" && Object.hasOwn(ttsProviders, id);
  const speech = new SpeechService(config.tts.order.map((id) => ttsProviders[id]), speechDir);

  // Local accounts sign tokens with a key of their own, kept in the vault.
  const signingKey = (() => {
    const stored = secrets.get("auth.signing-key");
    if (stored) return Buffer.from(stored, "base64");
    const key = cryptoRandomBytes(32);
    secrets.set("auth.signing-key", key.toString("base64"));
    return key;
  })();
  const accounts = new Accounts(database, signingKey, config.auth);
  const loginLimiter = new LoginLimiter();

  type RequestUser = { id: string; username: string; role: Role; sessionId?: string };
  const users = new WeakMap<object, RequestUser>();
  const requestUser = (request: object) => users.get(request);

  app.addHook("onRequest", async (request, reply) => {
    // Who may connect at all: this computer, the local network, or anyone.
    if (!addressAllowed(config.networkMode, request.ip)) {
      return reply.code(403).send({
        ok: false,
        error: `Jarvis only accepts connections from ${config.networkMode === "local" ? "this computer" : "the local network"} (JARVIS_NETWORK_MODE)`
      });
    }
    if (request.url === "/health") return;

    // The World View page holds no data; it calls the API with the token from its own address.
    if (request.url === "/world" || request.url.startsWith("/world?")) return;

    // The provider redirects a browser here; the one-time state value protects it.
    if (request.url.startsWith("/oauth/callback/")) return;

    // Remote agents have their own per-device bearer tokens.
    if (request.url.startsWith("/api/v1/agents/")) return;

    // Incoming webhooks carry their own per-source secret.
    if (request.url.startsWith("/api/v1/webhooks/in/")) return;

    // The Jarvis extension inside Spotify checks its own pairing code, from this PC only.
    if (request.url.split("?")[0] === "/api/v1/spicetify/ws") return;

    // Signing in checks its own credentials.
    const path = request.url.split("?")[0];
    if (path === "/api/v1/auth/login" || path === "/api/v1/auth/refresh" || path === "/api/v1/auth/status") return;

    const authorization = request.headers.authorization ?? "";
    const bearer = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const queryToken = typeof (request.query as any)?.token === "string" ? (request.query as any).token : "";
    const token = bearer || queryToken;

    let user: RequestUser | undefined;
    if (token && config.apiToken && sameSecret(token, config.apiToken)) {
      user = { id: "api-token", username: "api-token", role: "admin" };
    } else if (token && sameSecret(token, localSatellite.token)) {
      // The satellite this Core started; its token changes on every start.
      user = { id: "local-satellite", username: "local-satellite", role: "admin" };
    } else if (token.startsWith("jat.")) {
      const verified = accounts.verify(token);
      if (verified) user = { ...verified.user, sessionId: verified.sessionId };
    }

    // With no API token and no accounts, Jarvis is open to the allowed network, as before.
    const authRequired = Boolean(config.apiToken) || accounts.count() > 0;
    if (!user && !authRequired) user = { id: "local", username: "local", role: "admin" };
    if (!user) {
      return reply.code(401).send({ ok: false, error: "Jarvis API authentication required" });
    }
    if (user.role !== "admin" && adminOnly(request.method, request.url)) {
      return reply.code(403).send({ ok: false, error: "Only an admin can do that" });
    }
    users.set(request, user);
  });

  const homeAssistant = mocked("home-assistant")
    ? new MockHomeAssistantIntegration()
    : new HomeAssistantIntegration({
        baseUrl: config.homeAssistant.url,
        token: credentials.get("HOME_ASSISTANT_TOKEN")
      });

  const mqtt = mocked("mqtt")
    ? new MockMqttIntegration(events)
    : new MqttIntegration(
        {
          url: config.mqtt.url,
          username: config.mqtt.username,
          password: credentials.get("MQTT_PASSWORD"),
          tls: config.mqtt.tls,
          statusTopic: `${config.mqtt.baseTopic}/status`
        },
        events
      );

  integrations.register(homeAssistant);
  integrations.register(mqtt);
  integrations.register(obs);
  // A full drive: work out, without removing anything, how much could safely be freed (once a day).
  let lastDiskAdvice = 0;
  events.subscribe((event) => {
    if (event.type !== "monitor.alert" || (event.payload as { metric?: string }).metric !== "disk") return;
    if (Date.now() - lastDiskAdvice < 86_400_000 || process.env.NODE_TEST_CONTEXT) return;
    lastDiskAdvice = Date.now();
    const drive = (event.payload as { drive?: string }).drive;
    void cleaner
      .plan({ roots: drive ? [drive.endsWith("\\") ? drive : `${drive}\\`] : undefined, seconds: 120 })
      .then((plan) => {
        if (plan.totalBytes < 500e6) return;
        const gbFree = (plan.totalBytes / 1e9).toFixed(1);
        const notification = store.createNotification(
          "Space you could free",
          `About ${gbFree} GB of junk (temp files, caches, crash dumps, old logs) could be cleaned safely. Open PC Care to see the list; nothing is removed until you choose.`,
          "normal",
          "monitor"
        );
        events.publish("notification.created", notification);
      })
      .catch(() => undefined);
  });
  // Chat and alerts follow the Twitch and Kick sign-ins.
  const startStreamChat = () => {
    streamChat.stop();
    if (settings.get<boolean>("stream.chat.enabled", true) === false) return;
    if (twitchChannel.configured) {
      streamChat.startTwitch(() => twitchChannel.chatSession());
      streamChat.startTwitchFollows((id) => twitchChannel.subscribeFollows(id));
    }
    if (kickChannel.configured) streamChat.startKick(async () => ({ slug: (await kickChannel.info()).channel }));
  };
  if (!process.env.NODE_TEST_CONTEXT) {
    void obs.connect();
    setTimeout(startStreamChat, 3000).unref();
  }
  events.subscribe((event) => {
    const id = (event.payload as { id?: string } | null)?.id;
    if ((event.type === "oauth.connected" || event.type === "oauth.disconnected") && (id === "twitch" || id === "kick")) startStreamChat();
    // Alerts are spoken; chat can be read out too (off, highlights or all).
    if (event.type === "stream.alert" && settings.get<boolean>("stream.alerts.speak", true) !== false) {
      announceAloud(events, { text: (event.payload as { spoken: string }).spoken, device: null });
    }
    if (event.type === "stream.chat") {
      const mode = settings.get<string>("stream.chat.speak", "off");
      const m = event.payload as { user: string; text: string; highlight: boolean };
      if (mode === "all" || (mode === "highlights" && m.highlight)) announceAloud(events, { text: `${m.user} says: ${m.text.slice(0, 200)}`, device: null, chime: false });
    }
  });
  // Jarvis's status and chosen events go out on MQTT, and it appears in Home Assistant.
  const mqttBridge = new MqttBridge(mqtt, events, {
    baseTopic: config.mqtt.baseTopic,
    publish: config.mqtt.publishEvents,
    homeAssistantDiscovery: config.mqtt.homeAssistantDiscovery,
    discoveryPrefix: config.mqtt.discoveryPrefix,
    nodeId: config.assistantName,
    name: `Jarvis ${config.assistantName}`,
    version: "0.1.0"
  });

  const homeAssistantPlugin = createHomeAssistantPlugin(homeAssistant);
  const mqttPlugin = createMqttPlugin(mqtt);
  plugins.register(homeAssistantPlugin);
  plugins.register(mqttPlugin);
  tools.registerMany(homeAssistantPlugin.tools, homeAssistantPlugin.id);
  tools.registerMany(mqttPlugin.tools, mqttPlugin.id);

  // Home Assistant states are polled for device and presence triggers and reminders.
  const stateWatcher = new StateWatcher(async () => (await homeAssistant.states()) as any, events);
  if (config.homeAssistant.url || mocked("home-assistant")) stateWatcher.start(config.homeAssistantWatchSeconds);
  networkDevices.start(config.devices.checkMinutes);
  eventReminders.start();
  systemMonitor.start(config.monitor.sampleSeconds);
  const pruneSessions = setInterval(() => accounts.prune(), 6 * 3_600_000);
  pruneSessions.unref();

  discovery.advertise(config.port);
  alerts.start();
  scheduler.start();
  routines.start();
  mqttBridge.start();
  queue.start();
  webhooks.start();
  polls.start();
  void integrations.connectEnabled();

  app.addHook("onClose", async () => {
    atcReceiver.stop();
    sensorReader.stop();
    localSatellite.stop();
    scheduler.stop();
    alerts.stop();
    routines.stop();
    polls.stop();
    await player.close();
    webhooks.stop();
    await queue.stop();
    discovery.close();
    fileWatchers.close();
    await mqttBridge.stop();
    await integrations.disconnectAll();
    await browser.close();
    stateWatcher.stop();
    networkDevices.stop();
    eventReminders.stop();
    systemMonitor.stop();
    clearInterval(pruneSessions);
    database.close();
  });

  // ---------------------------------------------------------------- accounts and sessions

  app.get("/api/v1/auth/status", async () => ({
    accounts: accounts.count() > 0,
    apiToken: Boolean(config.apiToken),
    tls: Boolean(tls),
    networkMode: config.networkMode
  }));

  app.post<{ Body: { username?: string; password?: string } }>("/api/v1/auth/login", async (request, reply) => {
    const key = request.ip;
    const wait = loginLimiter.blocked(key);
    if (wait) return reply.code(429).send({ ok: false, error: `Too many failed sign-ins. Try again in ${wait} seconds.` });
    const result = accounts.login(String(request.body?.username ?? ""), String(request.body?.password ?? ""), String(request.headers["user-agent"] ?? ""));
    if (!result) {
      loginLimiter.fail(key);
      store.audit("auth", "login.failed", { username: request.body?.username ?? "", ip: request.ip });
      return reply.code(401).send({ ok: false, error: "Wrong username or password" });
    }
    loginLimiter.succeed(key);
    store.audit(result.user.username, "login", { sessionId: result.sessionId, ip: request.ip });
    return { ok: true, ...result };
  });

  app.post<{ Body: { refreshToken?: string } }>("/api/v1/auth/refresh", async (request, reply) => {
    const tokens = accounts.refresh(String(request.body?.refreshToken ?? ""));
    if (!tokens) return reply.code(401).send({ ok: false, error: "Sign in again" });
    return { ok: true, ...tokens };
  });

  app.post("/api/v1/auth/logout", async (request) => {
    const user = requestUser(request);
    if (user?.sessionId) accounts.revoke(user.sessionId);
    return { ok: true };
  });

  app.get("/api/v1/auth/me", async (request) => {
    const user = requestUser(request)!;
    return { user: { id: user.id, username: user.username, role: user.role }, sessionId: user.sessionId ?? null };
  });

  app.get("/api/v1/auth/sessions/mine", async (request) => {
    const user = requestUser(request)!;
    return { sessions: accounts.sessions(user.id).map((session) => ({ ...session, current: session.id === user.sessionId })) };
  });

  app.get("/api/v1/auth/sessions", async () => ({ sessions: accounts.sessions() }));

  // People can end their own sessions; admins can end anyone's.
  app.delete<{ Params: { id: string } }>("/api/v1/auth/sessions/:id", async (request, reply) => {
    const user = requestUser(request)!;
    const own = accounts.sessions(user.id).some((session) => session.id === request.params.id);
    if (!own && user.role !== "admin") return reply.code(403).send({ ok: false, error: "Only an admin can do that" });
    const ok = accounts.revoke(request.params.id);
    if (ok) store.audit(user.username, "session.revoke", { sessionId: request.params.id });
    return { ok };
  });

  app.get("/api/v1/auth/users", async () => ({ users: accounts.list() }));

  // The first account is made from this computer (or with the API token) and is an admin.
  app.post<{ Body: { username?: string; password?: string; role?: Role } }>("/api/v1/auth/users", async (request, reply) => {
    const first = accounts.count() === 0;
    const user = requestUser(request);
    if (first && !isLoopback(request.ip) && user?.id !== "api-token") {
      return reply.code(403).send({ ok: false, error: "Create the first account on the Jarvis computer itself, or with the API token" });
    }
    try {
      const role: Role = first ? "admin" : request.body?.role === "admin" ? "admin" : "user";
      const created = accounts.create(String(request.body?.username ?? ""), String(request.body?.password ?? ""), role);
      store.audit(user?.username ?? "setup", "user.create", { username: created.username, role });
      return { ok: true, user: created, firstAccount: first };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not create the account" });
    }
  });

  app.patch<{ Params: { id: string }; Body: { password?: string; role?: Role; disabled?: boolean } }>(
    "/api/v1/auth/users/:id",
    async (request, reply) => {
      try {
        const body = request.body ?? {};
        const updated = accounts.update(request.params.id, {
          ...(body.password !== undefined ? { password: String(body.password) } : {}),
          ...(body.role === "admin" || body.role === "user" ? { role: body.role } : {}),
          ...(typeof body.disabled === "boolean" ? { disabled: body.disabled } : {})
        });
        store.audit(requestUser(request)!.username, "user.update", { id: request.params.id, changed: Object.keys(body) });
        return { ok: true, user: updated };
      } catch (error) {
        return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not update the account" });
      }
    }
  );

  app.delete<{ Params: { id: string } }>("/api/v1/auth/users/:id", async (request, reply) => {
    try {
      const ok = accounts.delete(request.params.id);
      if (ok) store.audit(requestUser(request)!.username, "user.delete", { id: request.params.id });
      return { ok };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not delete the account" });
    }
  });

  // Changing your own password needs the current one.
  app.post<{ Body: { currentPassword?: string; newPassword?: string } }>("/api/v1/auth/password", async (request, reply) => {
    const user = requestUser(request)!;
    const account = accounts.get(user.id);
    if (!account) return reply.code(400).send({ ok: false, error: "This sign-in has no account" });
    if (!accounts.login(account.username, String(request.body?.currentPassword ?? ""))) {
      return reply.code(403).send({ ok: false, error: "The current password is wrong" });
    }
    try {
      accounts.update(user.id, { password: String(request.body?.newPassword ?? "") });
      store.audit(user.username, "password.change", {});
      return { ok: true, note: "All your sessions were signed out. Sign in again." };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not change the password" });
    }
  });

  // ---------------------------------------------------------------- security

  const emergencyStop = (actor: string, reason: string) => {
    permissions.setEmergency(true);
    for (const approval of approvals.list()) approvals.take(approval.id);
    void player.close().catch(() => {});
    void browser.close().catch(() => {});
    store.audit(actor, "security.emergency_stop", { reason });
    const notification = store.createNotification("Emergency stop", `Jarvis stopped everything: ${reason}`, "critical", "security");
    events.publish("notification.created", notification);
    events.publish("security.emergency_stop", { actor, reason });
  };

  app.get("/api/v1/security/status", async () => ({
    emergencyStop: permissions.emergency,
    networkMode: config.networkMode,
    tls: Boolean(tls),
    certificateFingerprint: tls?.fingerprint ?? null,
    accounts: accounts.count(),
    apiToken: Boolean(config.apiToken),
    keyStore: config.keyStore,
    permissionProfile: settings.get<string | null>("permissions.profile", null)
  }));

  app.post<{ Body: { reason?: string } }>("/api/v1/security/emergency-stop", async (request) => {
    emergencyStop(requestUser(request)?.username ?? "api", String(request.body?.reason ?? "Requested from the API"));
    return { ok: true, emergencyStop: true };
  });

  app.post("/api/v1/security/resume", async (request) => {
    permissions.setEmergency(false);
    store.audit(requestUser(request)?.username ?? "api", "security.resume", {});
    events.publish("security.resumed", {});
    return { ok: true, emergencyStop: false };
  });

  // ---------------------------------------------------------------- permission profiles

  const customProfiles = () =>
    settings.get<Array<{ name: string; description: string; rules: Array<{ capability: string; decision: "allow" | "ask" | "deny" }> }>>("permissions.profiles", []);
  const allProfiles = (): PermissionProfile[] => [
    ...BUILT_IN_PROFILES,
    ...customProfiles().map((profile) => customProfile(profile.name, profile.description, profile.rules))
  ];

  app.get("/api/v1/permissions/profiles", async () => ({
    active: settings.get<string | null>("permissions.profile", null),
    profiles: allProfiles().map((profile) => ({ name: profile.name, description: profile.description, builtIn: profile.builtIn }))
  }));

  app.post<{ Params: { name: string } }>("/api/v1/permissions/profiles/:name/apply", async (request, reply) => {
    const profile = allProfiles().find((item) => item.name === request.params.name);
    if (!profile) return reply.code(404).send({ ok: false, error: "No such permission profile" });
    const rules = profileRules(profile, DEFAULT_RULES, permissions.list().map((rule) => rule.capability));
    for (const rule of rules) permissions.set(rule.capability, rule.decision);
    settings.set("permissions.profile", profile.name);
    store.audit(requestUser(request)?.username ?? "api", "permissions.profile", { name: profile.name });
    events.publish("permission.updated", { profile: profile.name });
    return { ok: true, profile: profile.name, rules };
  });

  app.post<{ Body: { name?: string; description?: string } }>("/api/v1/permissions/profiles", async (request, reply) => {
    const name = String(request.body?.name ?? "").trim().toLowerCase();
    if (!/^[a-z0-9-]{2,30}$/.test(name)) return reply.code(400).send({ ok: false, error: "Profile names are 2-30 letters, numbers and -" });
    if (BUILT_IN_PROFILES.some((profile) => profile.name === name)) return reply.code(400).send({ ok: false, error: "That is a built-in profile" });
    const saved = customProfiles().filter((profile) => profile.name !== name);
    saved.push({ name, description: String(request.body?.description ?? "Saved from the current permissions"), rules: permissions.list() });
    settings.set("permissions.profiles", saved);
    return { ok: true, name };
  });

  app.delete<{ Params: { name: string } }>("/api/v1/permissions/profiles/:name", async (request) => {
    const before = customProfiles();
    settings.set("permissions.profiles", before.filter((profile) => profile.name !== request.params.name));
    return { ok: before.length !== customProfiles().length };
  });

  // ---------------------------------------------------------------- revoking an integration

  app.post<{ Params: { id: string } }>("/api/v1/integrations/:id/revoke", async (request, reply) => {
    const id = request.params.id;
    const names = [
      ...(INTEGRATION_SECRETS[id] ?? []),
      ...(secrets.list() as Array<{ name: string }>)
        .map((item) => item.name)
        .filter((name) => (INTEGRATION_PREFIXES[id] ?? []).some((prefix) => name.startsWith(prefix)))
    ];
    const oauthProvider = isOAuthProvider(id) ? id : undefined;
    if (!names.length && !oauthProvider && !integrations.get(id)) {
      return reply.code(404).send({ ok: false, error: "Unknown integration" });
    }
    const removed = names.filter((name) => secrets.delete(name));
    const disconnected = oauthProvider ? await oauth.disconnect(oauthProvider) : false;
    if (integrations.get(id)) await integrations.reconnect(id).catch(() => {});
    store.audit(requestUser(request)?.username ?? "api", "integration.revoke", { id, removed, oauth: disconnected });
    events.publish("integration.revoked", { id });
    return {
      ok: true,
      removed,
      ...(oauthProvider ? { signedOut: disconnected } : {}),
      note: "Stored credentials were deleted. Values set in .env still apply: remove them there too."
    };
  });

  // ---------------------------------------------------------------- QR pairing

  const coreUrl = () => {
    if (config.publicUrl) return config.publicUrl.replace(/\/$/, "");
    const lan = Object.values(os.networkInterfaces())
      .flat()
      .find((item) => item && item.family === "IPv4" && !item.internal);
    const host = config.host === "0.0.0.0" || config.host === "::" ? lan?.address ?? "127.0.0.1" : config.host;
    return `${tls ? "https" : "http"}://${host}:${config.port}`;
  };

  app.post<{ Body: { minutes?: number } }>("/api/v1/pairing/codes", async (request) => {
    const { code, expiresAt } = devices.issueCode(Number(request.body?.minutes ?? 10));
    const link = new URL("jarvis://pair");
    link.searchParams.set("url", coreUrl());
    link.searchParams.set("code", code);
    if (tls) link.searchParams.set("fingerprint", tls.fingerprint);
    store.audit(requestUser(request)?.username ?? "api", "pairing.code", { expiresAt });
    return {
      ok: true,
      code,
      expiresAt,
      url: coreUrl(),
      link: link.toString(),
      qrSvg: await QRCode.toString(link.toString(), { type: "svg", errorCorrectionLevel: "M", margin: 2 })
    };
  });

  // ---------------------------------------------------------------- Jellyfin sign-in (the password never goes through chat)

  app.post<{ Body: { username?: string; password?: string } }>("/api/v1/media/jellyfin/sign-in", async (request, reply) => {
    try {
      permissions.assertAllowed("secrets.manage", true);
      const result = await mediaServers.jellyfin.signIn(String(request.body?.username ?? ""), String(request.body?.password ?? ""));
      secrets.set("JELLYFIN_API_KEY", result.token);
      secrets.set("JELLYFIN_USER", result.userId);
      store.audit(requestUser(request)?.username ?? "api", "jellyfin.sign_in", { user: result.user });
      return { ok: true, user: result.user, userId: result.userId };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Jellyfin sign-in failed";
      return reply.code(message.startsWith("Permission") ? 403 : 400).send({ ok: false, error: message });
    }
  });

  // ---------------------------------------------------------------- system history graphs

  const metricOf = (value: unknown): Metric | undefined => (METRICS as readonly string[]).includes(String(value)) ? (value as Metric) : undefined;

  app.get<{ Querystring: { metric?: string; hours?: string; points?: string } }>("/api/v1/monitor/history", async (request, reply) => {
    const metric = metricOf(request.query.metric ?? "cpu");
    if (!metric) return reply.code(400).send({ ok: false, error: `metric is one of ${METRICS.join(", ")}` });
    return systemMonitor.history(metric, Math.min(Math.max(Number(request.query.hours ?? 24), 0.1), 720), Math.min(Number(request.query.points ?? 120), 1000));
  });

  app.get("/api/v1/monitor/live", async () => readLive());
  // Take the first readings now, so the dashboard has them when its window opens.
  if (!process.env.NODE_TEST_CONTEXT) {
    void readLive().catch(() => undefined);
    setTimeout(() => void edgeTts.available().catch(() => false), 1000).unref();
  }

  // The desktop app offers its built-in browser (WebView2) over CDP on 127.0.0.1.
  // Only from this computer: the Core connects to that address itself.
  app.get("/api/v1/browser/app", async () => ({ mode: browser.mode, attached: browser.appAttached, preferApp: config.browser.mode === "app" }));
  app.post<{ Body: { cdpUrl?: string } }>("/api/v1/browser/app", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ ok: false, error: "Only the app on this computer can offer its browser" });
    if (config.browser.mode !== "app") return { ok: true, attached: false, reason: "BROWSER_MODE is window" };
    try {
      return await browser.attachApp(String(request.body?.cdpUrl ?? ""));
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message.split("\n")[0] : "Could not attach" });
    }
  });
  app.delete("/api/v1/browser/app", async (request, reply) => {
    if (!isLoopback(request.ip)) return reply.code(403).send({ ok: false, error: "Only the app on this computer can do that" });
    return browser.detachApp();
  });

  // Starts the local voice satellite once the Core is listening, so its first calls work.
  app.addHook("onListen", async () => {
    if (runLocalSatellite) void localSatellite.start().catch((error) => app.log.warn({ error }, "voice satellite did not start"));
  });
  app.get("/api/v1/voice/satellite/local", async () => ({ enabled: runLocalSatellite, ...localSatellite.getStatus() }));
  app.post("/api/v1/voice/satellite/local/start", async () => localSatellite.start());
  app.post("/api/v1/voice/satellite/local/stop", async () => localSatellite.stop());
  app.post("/api/v1/voice/satellite/local/restart", async () => localSatellite.restart());
  // ---------------------------------------------------------------- mail accounts (IMAP / SMTP)

  const failed = (reply: any, error: unknown, code = 400) =>
    reply.code(code).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
  // Installs the official LibreHardwareMonitor library (SHA-256 checked) for hardware.sensors.
  app.post("/api/v1/hardware/sensors/install", async (_request, reply) => {
    try {
      const result = await installLibrary(config.dataDir);
      store.audit("api", "hardware.sensors.installed", { version: result.version });
      return { ok: true, ...result };
    } catch (error) {
      return reply.code(500).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
  // ---------------------------------------------------------------- news page
  // The start-up sound and spoken greeting the app plays once it has booted. The sound is
  // the owner's own file: the chosen path, or data/sounds/startup.(mp3|wav|ogg|m4a|flac).
  const STARTUP_SOUND_TYPES: Record<string, string> = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac" };
  const startupFolder = path.resolve(config.dataDir, "sounds");
  // Packaged builds carry the intro in core/default-sounds; a source checkout keeps it in packaging/local-sounds.
  const bundledSounds = [fileURLToPath(new URL("../default-sounds", import.meta.url)), fileURLToPath(new URL("../packaging/local-sounds", import.meta.url))].find((dir) => fsSync.existsSync(dir)) ?? fileURLToPath(new URL("../default-sounds", import.meta.url));
  if (process.platform === "win32" && !settings.get<string | null>("startup.sound", null)) {
    await installBundledIntro(bundledSounds, startupFolder).catch(error =>
      app.log.warn(error, "Could not save the intro locally. Using the bundled sound."));
  }
  const startupSoundFile = (): string | null => {
    const chosen = settings.get<string | null>("startup.sound", null);
    // A link (Nextcloud share and so on) plays the copy downloaded from it.
    if (chosen && isLink(chosen)) {
      const copy = settings.get<string | null>("startup.soundCopy", null);
      return copy && fsSync.existsSync(copy) ? copy : null;
    }
    if (chosen) return fsSync.existsSync(chosen) ? chosen : null;
    // Your own file in data/sounds, else the intro a local build was packed with (core/default-sounds).
    for (const folder of [startupFolder, bundledSounds]) {
      for (const ext of Object.keys(STARTUP_SOUND_TYPES)) {
        const file = path.join(folder, `startup${ext}`);
        if (fsSync.existsSync(file)) return file;
      }
    }
    return null;
  };
  const FX_NAMES = ["boot", "blip", "online", "notify", "listen", "error", "click"];
  const fxFile = (name: string): string | null => {
    for (const ext of Object.keys(STARTUP_SOUND_TYPES)) {
      const file = path.join(startupFolder, `${name}${ext}`);
      if (fsSync.existsSync(file)) return file;
    }
    return null;
  };
  const startupStatus = () => {
    const file = startupSoundFile();
    return {
      sound: file ? { name: path.basename(file), path: file } : null,
      chosen: settings.get<string | null>("startup.sound", null),
      folder: startupFolder,
      enabled: settings.get<boolean>("startup.enabled", true) !== false,
      speak: settings.get<boolean>("startup.speak", true) !== false,
      // The music's level under the spoken greeting, and where in the file it starts.
      volume: settings.get<number>("startup.volume", 0.35),
      start: settings.get<number>("startup.start", 0),
      address: settings.get<string>("startup.address", "sir"),
      welcome: settings.get<string>("startup.welcome", DEFAULT_WELCOME),
      afternoon: settings.get<string>("startup.afternoon", DEFAULT_AFTERNOON),
      night: settings.get<string>("startup.night", DEFAULT_NIGHT),
      // Once a day, the first start in the morning reads the time, headlines and weather instead.
      morning: {
        enabled: settings.get<boolean>("startup.morning", true) !== false,
        topic: settings.get<string>("startup.morningTopic", "technology"),
        from: settings.get<number>("startup.morningFrom", 5),
        to: settings.get<number>("startup.morningTo", 12),
        count: settings.get<number>("startup.morningCount", 3)
      },
      fx: {
        enabled: settings.get<boolean>("fx.enabled", true) !== false,
        volume: settings.get<number>("fx.volume", 0.5),
        // Interface sounds replaced by the owner's own files in data/sounds (boot.mp3 and so on).
        custom: FX_NAMES.filter((name) => fxFile(name))
      }
    };
  };
  app.get<{ Params: { name: string } }>("/api/v1/sounds/:name", async (request, reply) => {
    const file = FX_NAMES.includes(request.params.name) ? fxFile(request.params.name) : null;
    if (!file) return reply.code(404).send({ ok: false, error: "No such sound" });
    return reply.type(STARTUP_SOUND_TYPES[path.extname(file).toLowerCase()]).send(createReadStream(file));
  });
  app.get("/api/v1/startup", async () => startupStatus());
  // Music from a link whose downloaded copy has gone: fetch it again in the background.
  {
    const link = settings.get<string | null>("startup.sound", null);
    if (link && isLink(link) && !startupSoundFile() && !process.env.NODE_TEST_CONTEXT) {
      downloadStartupMusic(link, startupFolder, "NekoSune-Jarvis/0.1 (self-hosted assistant)")
        .then((copy) => settings.set("startup.soundCopy", copy))
        .catch((error) => app.log.warn(error, "Could not download the start-up music"));
    }
  }
  const within = <T>(work: Promise<T>, ms: number) =>
    Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);
  // The spoken greeting. kind=morning or welcome forces one (for testing); preview=1 does not use up today's morning briefing.
  app.get<{ Querystring: { kind?: string; preview?: string } }>("/api/v1/startup/greeting", async (request) => {
    const status = startupStatus();
    const now = new Date();
    const today = localDay(now);
    const morning =
      request.query.kind === "morning" ||
      (request.query.kind !== "welcome" &&
        status.morning.enabled &&
        isMorning(now, status.morning.from, status.morning.to) &&
        settings.get<string | null>("startup.lastMorning", null) !== today);
    // A new Jarvis on GitHub gets a mention at the end (the answer is cached, so this is quick).
    const updateNews = within(updates.check(), 3000)
      .then((u) => updateLine(u))
      .catch(() => "");
    if (!morning) {
      // Afternoon and late night have their own lines; otherwise it is "welcome home".
      const forced = ["welcome", "afternoon", "night"].includes(String(request.query.kind)) ? (request.query.kind as GreetingKind) : null;
      const kind = forced ?? greetingKind(now);
      const template = kind === "afternoon" ? status.afternoon || DEFAULT_AFTERNOON : kind === "night" ? status.night || DEFAULT_NIGHT : status.welcome || DEFAULT_WELCOME;
      return { kind, text: [withAddress(template, status.address), await updateNews].filter(Boolean).join(" ") };
    }
    if (!request.query.preview) settings.set("startup.lastMorning", today);

    const count = Math.min(5, Math.max(1, Number(status.morning.count) || 3));
    const home = weatherPlaces.home();
    const [stories, weatherNow] = await Promise.all([
      within(news.headlines(status.morning.topic, count), 8000).then((r) => r.stories.slice(0, count)).catch(() => []),
      home
        ? within(
            Promise.all([
              weatherIntegration.current(home.latitude, home.longitude, weatherPlaces.units()),
              weatherIntegration.forecast(home.latitude, home.longitude, { hours: 0, days: 1, units: weatherPlaces.units() })
            ]),
            8000
          ).catch(() => null)
        : Promise.resolve(null)
    ]);
    const day = weatherNow?.[1].daily[0];
    const text = morningText({
      address: status.address,
      topic: status.morning.topic,
      headlines: stories.map((story) => ({ source: story.source, title: story.title })),
      weather: home && weatherNow
        ? { place: home.name, conditions: weatherNow[0].conditions, temperature: weatherNow[0].temperature, high: day?.high, low: day?.low, rainChance: day?.rainChance }
        : null,
      now
    });
    return { kind: "morning", text: [text, await updateNews].filter(Boolean).join(" "), headlines: stories.length, weather: Boolean(weatherNow) };
  });
  app.get("/api/v1/startup/sound", async (_request, reply) => {
    const file = startupSoundFile();
    if (!file) return reply.code(404).send({ ok: false, error: "No start-up sound" });
    const type = STARTUP_SOUND_TYPES[path.extname(file).toLowerCase()];
    if (!type) return reply.code(415).send({ ok: false, error: "Not an audio file" });
    return reply.type(type).send(createReadStream(file));
  });
  app.post<{ Body: { sound?: string | null; enabled?: boolean; speak?: boolean; volume?: number; address?: string; start?: number; fxEnabled?: boolean; fxVolume?: number; welcome?: string; afternoon?: string; night?: string; morning?: boolean; morningTopic?: string; morningFrom?: number; morningTo?: number; morningCount?: number; morningReset?: boolean } }>("/api/v1/startup", async (request, reply) => {
    const body = request.body ?? {};
    if (body.sound !== undefined) {
      const sound = body.sound ? String(body.sound).trim().replace(/^"(.*)"$/, "$1") : null;
      if (sound && isLink(sound)) {
        try {
          const copy = await downloadStartupMusic(sound, startupFolder, "NekoSune-Jarvis/0.1 (self-hosted assistant)");
          settings.set("startup.soundCopy", copy);
        } catch (error) {
          return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      } else if (sound) {
        if (!STARTUP_SOUND_TYPES[path.extname(sound).toLowerCase()]) return reply.code(400).send({ ok: false, error: "Use an MP3, WAV, OGG, M4A or FLAC file" });
        if (!fsSync.existsSync(sound)) return reply.code(400).send({ ok: false, error: `No file at ${sound}` });
      }
      settings.set("startup.sound", sound);
    }
    if (body.enabled !== undefined) settings.set("startup.enabled", body.enabled !== false);
    if (body.speak !== undefined) settings.set("startup.speak", body.speak !== false);
    if (body.volume !== undefined) settings.set("startup.volume", Math.min(1, Math.max(0, Number(body.volume) || 0)));
    if (body.address !== undefined) settings.set("startup.address", String(body.address).slice(0, 40));
    if (body.start !== undefined) settings.set("startup.start", Math.min(600, Math.max(0, Number(body.start) || 0)));
    if (body.welcome !== undefined) settings.set("startup.welcome", String(body.welcome).trim().slice(0, 600) || DEFAULT_WELCOME);
    if (body.afternoon !== undefined) settings.set("startup.afternoon", String(body.afternoon).trim().slice(0, 600) || DEFAULT_AFTERNOON);
    if (body.night !== undefined) settings.set("startup.night", String(body.night).trim().slice(0, 600) || DEFAULT_NIGHT);
    if (body.morning !== undefined) settings.set("startup.morning", body.morning !== false);
    // Lets today's morning briefing play again on the next start.
    if (body.morningReset) settings.set("startup.lastMorning", null);
    if (body.morningTopic !== undefined) settings.set("startup.morningTopic", String(body.morningTopic).trim().slice(0, 60) || "technology");
    const hour = (value: unknown, fallback: number) => {
      const n = Math.round(Number(value));
      return Number.isFinite(n) ? Math.min(24, Math.max(0, n)) : fallback;
    };
    if (body.morningFrom !== undefined) settings.set("startup.morningFrom", hour(body.morningFrom, 5));
    if (body.morningTo !== undefined) settings.set("startup.morningTo", hour(body.morningTo, 12));
    if (body.morningCount !== undefined) settings.set("startup.morningCount", Math.min(5, Math.max(1, Math.round(Number(body.morningCount)) || 3)));
    if (body.fxEnabled !== undefined) settings.set("fx.enabled", body.fxEnabled !== false);
    if (body.fxVolume !== undefined) settings.set("fx.volume", Math.min(1, Math.max(0, Number(body.fxVolume) || 0)));
    return startupStatus();
  });

  // New versions on GitHub Releases: checked soon after start, then every 6 hours.
  const updates = new UpdateChecker({
    repo: "NekoSuneProjects/Jarvis",
    current: CORE_VERSION,
    enabled: () => settings.get<boolean>("updates.enabled", true) !== false
  });
  let announcedUpdate: string | null = null;
  const checkForUpdates = async () => {
    const status = await updates.check();
    if (status.available && status.latest && status.latest !== announcedUpdate) {
      announcedUpdate = status.latest;
      events.publish("update.available", { current: status.current, latest: status.latest, url: status.url, asset: status.asset });
    }
  };
  const firstUpdateCheck = setTimeout(() => void checkForUpdates().catch(() => {}), 30_000);
  const updateTimer = setInterval(() => void checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
  firstUpdateCheck.unref?.();
  updateTimer.unref?.();
  app.addHook("onClose", async () => {
    clearTimeout(firstUpdateCheck);
    clearInterval(updateTimer);
  });
  app.get<{ Querystring: { refresh?: string } }>("/api/v1/updates", async (request) => updates.check(request.query.refresh === "1" || request.query.refresh === "true"));
  app.post<{ Body: { enabled?: boolean } }>("/api/v1/updates/settings", async (request) => {
    settings.set("updates.enabled", request.body?.enabled !== false);
    return updates.check();
  });

  app.get("/api/v1/news/regions", async () => ({ regions: NEWS_REGIONS.map(({ id, name, locale }) => ({ id, name, locale })), region: news.region().id, topics: [...BUILT_IN_TOPICS, ...news.topics().map((t) => t.name)] }));
  // First-run setup: what Jarvis calls the owner, their region (news, units) and an optional home town (weather).
  const setupStatus = () => ({
    done: settings.get<boolean>("setup.done", false) === true,
    name: settings.get<string>("startup.address", "sir"),
    region: news.region().id,
    regions: NEWS_REGIONS.map(({ id, name }) => ({ id, name })),
    town: weatherPlaces.home()?.name ?? null
  });
  app.get("/api/v1/setup", async () => setupStatus());
  app.post<{ Body: { name?: string; region?: string; town?: string | null; skip?: boolean } }>("/api/v1/setup", async (request, reply) => {
    const body = request.body ?? {};
    if (!body.skip) {
      if (body.region !== undefined) {
        const region = findRegion(body.region);
        if (!region) return reply.code(400).send({ ok: false, error: "No such region" });
        settings.set("news.region", region.id);
        weatherPlaces.setUnits({ temperature: region.id === "us" ? "fahrenheit" : "celsius" });
      }
      if (body.name !== undefined) settings.set("startup.address", String(body.name).trim().slice(0, 40));
      const town = body.town?.trim();
      if (town) {
        try {
          await weatherPlaces.save({ name: town, home: true });
        } catch (error) {
          return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
    settings.set("setup.done", true);
    return setupStatus();
  });
  app.post<{ Body: { region?: string } }>("/api/v1/news/region", async (request, reply) => {
    const region = findRegion(request.body?.region);
    if (!region) return reply.code(400).send({ ok: false, error: "No such region" });
    settings.set("news.region", region.id);
    return { ok: true, region: region.id };
  });
  app.get<{ Querystring: { region?: string; topic?: string; q?: string; limit?: string; range?: string } }>("/api/v1/news", async (request, reply) => {
    const limit = Math.min(Math.max(Number(request.query.limit) || 30, 1), 60);
    try {
      const result = request.query.q?.trim()
        ? { topic: request.query.q, region: (findRegion(request.query.region) ?? news.region()).name, ...(await news.search(request.query.q.trim(), { limit, region: request.query.region, timeRange: (["day", "week", "month"].includes(String(request.query.range)) ? request.query.range : "week") as any })) }
        : await news.headlines(request.query.topic || "general", limit, request.query.region);
      return { ok: true, ...result, citations: newsCitations(result.stories) };
    } catch (error) {
      return reply.code(502).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/v1/mail/presets", async () => ({ presets: MAIL_PRESETS }));
  // Thunderbird-style lookup of the IMAP / SMTP settings for an address (only the domain leaves this PC).
  app.post<{ Body: { email?: string } }>("/api/v1/mail/autoconfig", async (request, reply) => {
    try {
      return { ok: true, ...(await autoconfig(String(request.body?.email ?? ""), MAIL_PRESETS)) };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
  app.get("/api/v1/mail/accounts", async () => ({ accounts: mailAccounts.publicList() }));
  app.post<{ Body: Record<string, any> }>("/api/v1/mail/accounts", async (request, reply) => {
    try {
      const account = mailAccounts.save(request.body as any);
      store.audit("api", "mail.account.saved", { id: account.id, provider: account.provider });
      return { ok: true, account, test: await mailAccounts.test(account.id) };
    } catch (error) {
      return failed(reply, error);
    }
  });
  app.post<{ Params: { id: string } }>("/api/v1/mail/accounts/:id/test", async (request, reply) => {
    try {
      return { ok: true, ...(await mailAccounts.test(request.params.id)) };
    } catch (error) {
      return failed(reply, error, 404);
    }
  });
  app.delete<{ Params: { id: string } }>("/api/v1/mail/accounts/:id", async (request, reply) => {
    try {
      const result = mailAccounts.remove(request.params.id);
      store.audit("api", "mail.account.removed", { id: request.params.id });
      return { ok: true, ...result };
    } catch (error) {
      return failed(reply, error, 404);
    }
  });

  // ---------------------------------------------------------------- VRChat sign-in

  app.get("/api/v1/vrchat", async () => vrchat.status());
  app.post<{ Body: { username?: string; password?: string } }>("/api/v1/vrchat/login", async (request, reply) => {
    const { username, password } = request.body ?? {};
    if (!username || !password) return reply.code(400).send({ ok: false, error: "username and password are required" });
    const result = await vrchat.login(username, password);
    store.audit("api", "vrchat.login", { ok: result.ok, needsTwoFactor: (result as any).needsTwoFactor ?? false });
    return result.ok ? result : reply.code(401).send(result);
  });
  app.post<{ Body: { code?: string; method?: string } }>("/api/v1/vrchat/2fa", async (request, reply) => {
    try {
      return await vrchat.verifyTwoFactor(String(request.body?.code ?? ""), request.body?.method);
    } catch (error) {
      return failed(reply, error, 401);
    }
  });
  app.post("/api/v1/vrchat/qr", async (_request, reply) => {
    try {
      return await vrchat.startQr();
    } catch (error) {
      return failed(reply, error, 502);
    }
  });
  app.delete("/api/v1/vrchat/qr", async () => {
    vrchat.cancelQr();
    return { ok: true };
  });
  app.post("/api/v1/vrchat/logout", async () => {
    await vrchat.logout();
    store.audit("api", "vrchat.logout", {});
    return { ok: true };
  });

  app.get("/api/v1/voice/satellite/local/microphones", async (_request, reply) => {
    try {
      return { microphones: await localSatellite.microphones(), chosen: settings.get<number | null>("voice.satellite.device", null) };
    } catch (error) {
      return reply.code(409).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
  // Picks the microphone "Hey Jarvis" listens to (null: the Windows default), then restarts the satellite on it.
  app.post<{ Body: { device: number | null } }>("/api/v1/voice/satellite/local/microphone", async (request, reply) => {
    const device = request.body?.device;
    if (device !== null && (!Number.isInteger(device) || device < 0)) return reply.code(400).send({ ok: false, error: "device must be a microphone index or null" });
    const name = device === null ? undefined : (await localSatellite.microphones().catch(() => [])).find((m) => m.index === device)?.name;
    settings.set("voice.satellite.device", device);
    settings.set("voice.satellite.deviceName", name ?? null);
    return localSatellite.restart();
  });

  // Speech recognition models for "Hey Jarvis" on this computer; choosing one restarts the satellite (a new one downloads first).
  const SPEECH_MODELS = [
    { id: "parakeet-en", name: "Parakeet (English, most accurate)", detail: "NVIDIA Parakeet TDT 0.6B v2. Best with names, artists and songs, about 1 to 2 seconds per command. 480 MB download.", recommended: true },
    { id: "sensevoice", name: "SenseVoice (several languages)", detail: "English, Chinese, Japanese, Korean, Cantonese. Weaker on English names." },
    { id: "whisper-tiny-en", name: "Whisper tiny (English)", detail: "Smallest and fastest, for a Raspberry Pi. Least accurate. 112 MB download." },
    { id: "whisper-base-en", name: "Whisper base (English)", detail: "Small and fast, a little better than tiny. 198 MB download." },
    { id: "whisper-small-en", name: "Whisper small (English)", detail: "Good accuracy, still quick on most PCs. 606 MB download." },
    { id: "whisper-medium-en", name: "Whisper medium (English)", detail: "Very accurate, but slow without a GPU (10 seconds or more per command). 1.8 GB download." },
    { id: "whisper-large-v2", name: "Whisper large v2 (many languages)", detail: "Very accurate, but very slow without a GPU (20 seconds or more per command). 1.1 GB download." },
    { id: "whisper-large-v3", name: "Whisper large v3 (many languages)", detail: "The most accurate Whisper, but very slow without a GPU (20 seconds or more per command). 1 GB download." },
    { id: "whisper-turbo", name: "Whisper large v3 turbo (many languages)", detail: "Nearly large v3 accuracy and faster than it, but still slow without a GPU (about 10 to 15 seconds per command). 537 MB download." }
  ];
  app.get("/api/v1/voice/satellite/local/speech-models", async () => ({
    models: SPEECH_MODELS,
    chosen: settings.get<string | undefined>("voice.satellite.asr", undefined) ?? "parakeet-en",
    accel: settings.get<string | undefined>("voice.satellite.accel", undefined) ?? "auto"
  }));
  // Where speech recognition runs: auto (an NVIDIA GPU for the Whisper models when it works), cpu or cuda.
  app.post<{ Body: { accel?: string } }>("/api/v1/voice/satellite/local/speech-accel", async (request, reply) => {
    const accel = String(request.body?.accel ?? "");
    if (!["auto", "cpu", "cuda"].includes(accel)) return reply.code(400).send({ ok: false, error: "Use auto, cpu or cuda" });
    settings.set("voice.satellite.accel", accel);
    return localSatellite.restart();
  });
  app.post<{ Body: { model?: string } }>("/api/v1/voice/satellite/local/speech-model", async (request, reply) => {
    const model = String(request.body?.model ?? "");
    if (!SPEECH_MODELS.some((m) => m.id === model)) return reply.code(400).send({ ok: false, error: "Unknown speech model" });
    settings.set("voice.satellite.asr", model);
    return localSatellite.restart();
  });

  registerWorldRoutes(app, {
    intel: worldIntel,
    receiver: atcReceiver,
    resolve: placeResolver(weatherPlaces, worldLocations),
    ships: Boolean(config.world.aisApiKey)
  });

  // A picture of the automated browser's page, for the dashboard's browser panel.
  app.get("/api/v1/browser/preview.png", async (_request, reply) => {
    try {
      const result = (await tools.execute("browser.screenshot", { filename: "dashboard-preview.png" })) as { path: string };
      return reply.type("image/png").header("cache-control", "no-store").send(await fs.readFile(result.path));
    } catch (error) {
      const message = error instanceof Error ? error.message : "No browser preview";
      return reply.code(message.startsWith("Permission denied") || error instanceof ApprovalRequiredError ? 403 : 404).send({ ok: false, error: message });
    }
  });

  app.get<{ Querystring: { metric?: string; hours?: string } }>("/api/v1/monitor/graph.svg", async (request, reply) => {
    const metric = metricOf(request.query.metric ?? "cpu");
    if (!metric) return reply.code(400).send({ ok: false, error: `metric is one of ${METRICS.join(", ")}` });
    const hours = Math.min(Math.max(Number(request.query.hours ?? 24), 0.1), 720);
    const history = systemMonitor.history(metric, hours, 300);
    return reply.type("image/svg+xml").send(seriesSvg(history.series, `${metric} over ${hours} h`, METRIC_UNITS[metric]));
  });

  // ---------------------------------------------------------------- files from and to agents

  const agentDevice = (request: { headers: Record<string, unknown> }) => {
    const deviceId = String(request.headers["x-jarvis-device-id"] ?? "");
    const authorization = String(request.headers.authorization ?? "");
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    return deviceId && token && devices.authenticate(deviceId, token) ? deviceId : undefined;
  };

  app.post<{ Querystring: { name?: string; purpose?: string } }>("/api/v1/agents/files", async (request, reply) => {
    const deviceId = agentDevice(request);
    if (!deviceId) return reply.code(401).send({ error: "Invalid device credentials" });
    if (!(request.body && typeof (request.body as Readable).pipe === "function")) {
      return reply.code(415).send({ error: "Send the file as application/octet-stream" });
    }
    try {
      const file = await agentFiles.receive(deviceId, String(request.query.name ?? "file"), String(request.query.purpose ?? "file"), request.body as Readable);
      events.publish("device.file.received", file);
      return file;
    } catch (error) {
      return reply.code(413).send({ error: error instanceof Error ? error.message : "Upload failed" });
    }
  });

  app.get<{ Params: { id: string } }>("/api/v1/agents/files/:id", async (request, reply) => {
    const deviceId = agentDevice(request);
    if (!deviceId) return reply.code(401).send({ error: "Invalid device credentials" });
    const file = agentFiles.get(request.params.id);
    // A device can only download what was sent to it.
    if (!file || file.deviceId !== deviceId || file.direction !== "to-device") return reply.code(404).send({ error: "File not found" });
    return reply.type("application/octet-stream").send(createReadStream(file.path));
  });

  app.get<{ Params: { id: string } }>("/api/v1/devices/:id/files", async (request) => {
    permissions.assertAllowed("devices.read");
    return { files: agentFiles.list(request.params.id) };
  });

  app.get<{ Params: { fileId: string } }>("/api/v1/devices/files/:fileId", async (request, reply) => {
    permissions.assertAllowed("devices.read");
    const file = agentFiles.get(request.params.fileId);
    if (!file) return reply.code(404).send({ error: "File not found" });
    return reply
      .header("content-disposition", `attachment; filename="${file.name.replace(/"/g, "")}"`)
      .type(file.name.endsWith(".png") ? "image/png" : "application/octet-stream")
      .send(createReadStream(file.path));
  });

  app.delete<{ Params: { fileId: string } }>("/api/v1/devices/files/:fileId", async (request) => {
    permissions.assertAllowed("devices.manage", true);
    return { ok: await agentFiles.remove(request.params.fileId) };
  });

  // Checking the AI can take seconds when it is down, so /health answers from the last check and refreshes it in the background.
  let aiCheck: { at: number; result?: { ok: boolean; detail?: string }; running?: Promise<{ ok: boolean; detail?: string }> } = { at: 0 };
  const aiHealthNow = async () => {
    if (!aiCheck.running && Date.now() - aiCheck.at > 10_000) {
      aiCheck.running = ai
        .health()
        .catch((error: unknown) => ({ ok: false, detail: error instanceof Error ? error.message : "Unknown error" }))
        .then((result) => {
          aiCheck = { at: Date.now(), result };
          return result;
        });
    }
    if (aiCheck.result) return aiCheck.result;
    return within(aiCheck.running!, 1500).catch(() => ({ ok: false, detail: "Checking the AI…" }));
  };

  app.get("/health", async () => {
    const aiHealth = await aiHealthNow();

    return {
      ok: true,
      service: "nekosune-jarvis",
      version: CORE_VERSION,
      assistant: config.assistantName,
      network: offlineCache.network,
      ai: {
        provider: ai.id,
        model: ai.info?.model,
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

  // ---------------------------------------------------------------- Spotify through Spicetify
  app.get<{ Querystring: { token?: string } }>("/api/v1/spicetify/ws", { websocket: true }, (socket, request) => {
    spicetify.attach(socket as any, String(request.query?.token ?? ""), request.ip);
  });
  app.get("/api/v1/spicetify", async () => ({ ...spicetify.status(), spicetifyInstalled: Boolean(await spicetify.spicetifyExe()) }));
  app.get("/api/v1/spicetify/pairing", async () => ({ code: spicetify.token() }));
  app.post("/api/v1/spicetify/pairing", async () => {
    store.audit("api", "spicetify.pairing.changed", {});
    return { code: spicetify.newToken() };
  });
  // What search looks like inside this Spotify version (for when Spotify changes it).
  app.get<{ Querystring: { q?: string } }>("/api/v1/spicetify/diagnose", async (request) => spicetify.call("diagnose", { query: request.query.q ?? "bangarang" }, 20_000));
  app.post("/api/v1/spicetify/install", async (_request, reply) => {
    try {
      const result = await spicetify.install();
      store.audit("api", "spicetify.installed", { file: result.file });
      return { ok: true, ...result };
    } catch (error) {
      return reply.code(500).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/v1/permissions", async () => ({
    permissions: permissions.list()
  }));

  // Logins for browser autofill. Only people (through this API) can save them; the AI can
  // fill them in, on their own site only, but never read them.
  app.get("/api/v1/browser/logins", async () => {
    permissions.assertAllowed("secrets.manage", true);
    return { logins: browserVault.logins() };
  });
  app.post<{ Body: { name?: string; url?: string; username?: string; password?: string } }>(
    "/api/v1/browser/logins",
    async (request, reply) => {
      try {
        permissions.assertAllowed("secrets.manage", true);
        const body = request.body ?? {};
        const login = browserVault.saveLogin(String(body.name ?? ""), String(body.url ?? ""), String(body.username ?? ""), String(body.password ?? ""));
        store.audit("api", "browser.login.save", login);
        return { ok: true, login };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not save the login";
        return reply.code(message.startsWith("Permission") ? 403 : 400).send({ ok: false, error: message });
      }
    }
  );
  app.delete<{ Params: { name: string } }>("/api/v1/browser/logins/:name", async (request) => {
    permissions.assertAllowed("secrets.manage", true);
    const ok = browserVault.deleteLogin(request.params.name);
    if (ok) store.audit("api", "browser.login.delete", { name: request.params.name });
    return { ok };
  });

  // Calling these endpoints is itself the user's approval, so "ask" passes and "deny" blocks.
  app.get("/api/v1/secrets", async () => {
    permissions.assertAllowed("secrets.manage", true);
    return {
      secrets: (secrets.list() as Array<{ name: string }>).filter(
        (item) =>
          !item.name.startsWith("oauth.") &&
          !item.name.startsWith("webhook.") &&
          !item.name.startsWith("browser.") &&
          !item.name.startsWith("auth.") &&
          !item.name.startsWith("ai.key.")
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
        if (name.startsWith("webhook.")) {
          return reply.code(400).send({ error: "webhook.* names are reserved for webhook secrets" });
        }
        if (name.startsWith("browser.")) {
          return reply.code(400).send({ error: "browser.* names are reserved; use /api/v1/browser/logins" });
        }
        if (name.startsWith("auth.")) {
          return reply.code(400).send({ error: "auth.* names are reserved" });
        }
        if (name.startsWith("ai.key.")) {
          return reply.code(400).send({ error: "ai.key.* names are reserved; use /api/v1/ai/profiles" });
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

  // ---------------------------------------------------------------- Stream panel: Twitch, Kick, OBS, chat and alerts
  let streamInfoCache: { at: number; value: unknown[] } | undefined;
  const coreSettings = new CoreSettings(configSchema);
  if (!process.env.NODE_TEST_CONTEXT) {
    const stopWatch = coreSettings.watch((change) => events.publish("core.settings.changed", change));
    app.addHook("onClose", async () => stopWatch());
  }

  app.get("/api/v1/core/settings", async () => coreSettings.list());

  app.post<{ Body: { values?: Record<string, unknown> } }>("/api/v1/core/settings", async (request, reply) => {
    try {
      return { ...coreSettings.save(request.body?.values ?? {}), restartNeeded: true };
    } catch (error) {
      return reply.code(400).send({ error: (error as Error).message });
    }
  });

  app.post("/api/v1/core/restart", async () => {
    // Under start-jarvis.bat the batch file starts the core again when it exits with 75;
    // otherwise the core starts a copy of itself, as the tray's Restart does.
    setTimeout(() => {
      void app.close().finally(() => {
        if (process.env.JARVIS_SUPERVISED === "1") process.exit(75);
        spawnProcess(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { cwd: process.cwd(), detached: true, stdio: "ignore", windowsHide: true }).unref();
        process.exit(0);
      });
    }, 300);
    return { restarting: true };
  });

  app.get("/api/v1/consoles/status", async () => {
    const saved = consoleSettings.get();
    return {
      psn: { connected: psn.connected, presence: psn.connected ? await psn.presence().catch((e) => ({ error: (e as Error).message })) : undefined },
      ps5Host: saved.ps5Host ?? null,
      ps5Credential: Boolean(saved.ps5Credential),
      xboxLiveId: saved.xboxLiveId ?? null,
      captureSource: saved.captureSource ?? null,
      progress: Object.values(gameProgress.get())
    };
  });

  app.post<{ Body: { npsso?: string } }>("/api/v1/consoles/psn", async (request, reply) => {
    try {
      return { connected: true, ...(await psn.connect(String(request.body?.npsso ?? ""))) };
    } catch (error) {
      return reply.code(400).send({ error: (error as Error).message });
    }
  });

  app.delete("/api/v1/consoles/psn", async () => {
    psn.disconnect();
    return { connected: false };
  });

  app.post<{ Body: Partial<ConsoleSettings> & { clearCredential?: boolean } }>("/api/v1/consoles/settings", async (request) => {
    const body = request.body ?? {};
    const saved = consoleSettings.get();
    const text = (v: unknown) => (typeof v === "string" ? v.trim() || undefined : undefined);
    if (body.clearCredential) secrets.delete("consoles.ps5.credential");
    consoleSettings.set({
      ps5Host: "ps5Host" in body ? text(body.ps5Host) : saved.ps5Host,
      xboxLiveId: "xboxLiveId" in body ? text(body.xboxLiveId) : saved.xboxLiveId,
      xboxHost: saved.xboxHost,
      captureSource: "captureSource" in body ? text(body.captureSource) : saved.captureSource,
      ps5Credential: text(body.ps5Credential)
    });
    return { saved: true };
  });

  app.get("/api/v1/streaming/status", async () => {
    if (!streamInfoCache || Date.now() - streamInfoCache.at > 15_000) {
      const value = await Promise.all(
        [twitchChannel, kickChannel].map(async (p) => {
          if (!p.configured) return { platform: p.id, connected: false };
          try {
            const info = await p.info();
            const missing = p instanceof TwitchChannel ? await p.missingScopes().catch(() => []) : [];
            return { connected: true, ...info, missingScopes: missing };
          } catch (error) {
            return { platform: p.id, connected: true, error: error instanceof Error ? error.message : String(error) };
          }
        })
      );
      streamInfoCache = { at: Date.now(), value };
    }
    const obsStatus = obs.configured ? await obs.status().catch((error: Error) => ({ error: obs.lastError || error.message })) : null;
    return {
      platforms: streamInfoCache.value,
      obs: obsStatus,
      chat: { status: streamChat.status, messages: streamChat.messages.slice(-40) },
      alerts: streamChat.alerts.slice(-15).reverse(),
      settings: {
        alertsSpeak: settings.get<boolean>("stream.alerts.speak", true) !== false,
        chatSpeak: settings.get<string>("stream.chat.speak", "off"),
        chatEnabled: settings.get<boolean>("stream.chat.enabled", true) !== false,
        obsUrl: settings.get<string | undefined>("obs.url", undefined) ?? config.obs.url,
        obsPassword: Boolean(credentials.get("OBS_WEBSOCKET_PASSWORD")) || Boolean(localObsPassword(settings.get<string | undefined>("obs.url", undefined) ?? config.obs.url))
      }
    };
  });
  app.post<{ Body: { alertsSpeak?: boolean; chatSpeak?: string; chatEnabled?: boolean; obsUrl?: string; obsPassword?: string } }>(
    "/api/v1/streaming/settings",
    async (request) => {
      const body = request.body ?? {};
      if (body.alertsSpeak !== undefined) settings.set("stream.alerts.speak", body.alertsSpeak !== false);
      if (body.chatSpeak !== undefined && ["off", "highlights", "all"].includes(body.chatSpeak)) settings.set("stream.chat.speak", body.chatSpeak);
      if (body.chatEnabled !== undefined) {
        settings.set("stream.chat.enabled", body.chatEnabled !== false);
        startStreamChat();
      }
      if (body.obsUrl !== undefined || body.obsPassword !== undefined) {
        if (body.obsUrl !== undefined) settings.set("obs.url", String(body.obsUrl).trim());
        if (body.obsPassword !== undefined) {
          if (body.obsPassword) secrets.set("OBS_WEBSOCKET_PASSWORD", String(body.obsPassword));
          else secrets.delete("OBS_WEBSOCKET_PASSWORD");
        }
        await obs.disconnect();
        await obs.connect();
      }
      streamInfoCache = undefined;
      return { ok: true };
    }
  );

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
    Querystring: { state?: string; code?: string; error?: string; error_description?: string; pickup?: string };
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
        void routines.resumeAfterApproval(approval, { ok: false, error: "denied" });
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
        const result = await tools.execute(approval.tool, approval.input, {
          approved: true,
          deviceId: approval.deviceId
        });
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
        // A paused routine carries on in the background.
        void routines.resumeAfterApproval(approval, { ok: true, result });
        return { ok: true, decision, result, ...(approval.resume ? { routineResumed: true } : {}) };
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
        void routines.resumeAfterApproval(approval, { ok: false, error: message });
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
      available: plugin.available,
      problems: plugin.problems,
      source: plugin.source,
      dependencies: plugin.dependencies ?? {},
      dependents: plugin.dependents,
      restartRequired: plugin.restartRequired,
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
        const { affected } = plugins.setEnabled(request.params.id, request.body.enabled);
        store.audit("api", "plugin.enabled", {
          pluginId: request.params.id,
          enabled: request.body.enabled
        });
        events.publish("plugin.updated", {
          pluginId: request.params.id,
          enabled: request.body.enabled
        });
        return { ok: true, affected };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Plugin update failed";
        return reply.code(message.startsWith("Unknown plugin") ? 404 : 409).send({
          ok: false,
          error: message
        });
      }
    }
  );

  app.get("/api/v1/plugins/manifest-schema", async () => pluginManifestJsonSchema);

  app.get<{ Params: { id: string } }>("/api/v1/plugins/:id/manifest", async (request, reply) => {
    const plugin = plugins.listStatus().find((item) => item.id === request.params.id);
    if (!plugin) return reply.code(404).send({ error: "Unknown plugin" });
    return plugin.manifest;
  });

  app.get("/api/v1/integrations", async () => ({
    integrations: await Promise.all(
      integrations.list().map(async (item) => ({
        ...integrations.status(item.id),
        health: await item.health().catch((error) => ({ ok: false, detail: String(error) }))
      }))
    )
  }));

  app.post<{ Params: { id: string } }>("/api/v1/integrations/:id/reconnect", async (request, reply) => {
    if (!integrations.get(request.params.id)) {
      return reply.code(404).send({ ok: false, error: "Unknown integration" });
    }
    store.audit("api", "integration.reconnect", { id: request.params.id });
    return { ok: true, integration: await integrations.reconnect(request.params.id) };
  });

  // A connection test for Settings: the integration's own test if it has one, else its health check.
  app.post<{ Params: { id: string } }>("/api/v1/integrations/:id/test", async (request, reply) => {
    const item = integrations.get(request.params.id) as
      | (ReturnType<typeof integrations.get> & { testConnection?: () => Promise<Record<string, unknown>> })
      | undefined;
    if (!item) return reply.code(404).send({ ok: false, error: "Unknown integration" });
    if (typeof item.testConnection === "function") {
      return { id: request.params.id, ...(await item.testConnection()) };
    }
    const started = Date.now();
    const health = await item.health().catch((error: unknown) => ({
      ok: false,
      detail: error instanceof Error ? error.message : String(error)
    }));
    return { id: request.params.id, ok: health.ok, ms: Date.now() - started, health };
  });

  // Logs are kept for integrations and for plugins (tool failures), by id.
  app.get<{ Params: { id: string }; Querystring: { level?: IntegrationLogLevel; limit?: string } }>(
    "/api/v1/integrations/:id/logs",
    async (request) => ({
      logs: integrations.logs({
        integrationId: request.params.id,
        level: request.query.level,
        limit: Number(request.query.limit ?? 100)
      })
    })
  );

  app.get<{ Querystring: { level?: IntegrationLogLevel; limit?: string } }>(
    "/api/v1/integration-logs",
    async (request) => ({
      logs: integrations.logs({ level: request.query.level, limit: Number(request.query.limit ?? 100) })
    })
  );

  // Every capability: the tools and integrations that provide it, and its permission rule.
  app.get("/api/v1/capabilities", async () => {
    const entries = new Map<
      string,
      { capability: string; decision: string; tools: string[]; integrations: string[]; available: boolean }
    >();
    const entry = (capability: string) => {
      let item = entries.get(capability);
      if (!item) {
        item = { capability, decision: permissions.get(capability), tools: [], integrations: [], available: false };
        entries.set(capability, item);
      }
      return item;
    };
    for (const plugin of plugins.listStatus()) {
      for (const tool of plugin.tools) {
        const item = entry(tool.capability);
        item.tools.push(tool.name);
        if (plugin.available && (plugin.configured?.(tool) ?? true)) item.available = true;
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
      capabilities: [...entries.values()].sort((a, b) => a.capability.localeCompare(b.capability))
    };
  });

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
      selected: ai.info?.model ?? config.ai.model,
      models: await ai.models()
    };
  });

  app.get("/api/v1/ai/providers", async () => ({
    providers: (ai.providers?.() ?? [ai]).map((provider, index) => ({
      index,
      role: index === 0 ? "primary" : "fallback",
      id: provider.id,
      ...provider.info,
      streaming: Boolean(provider.chatStream)
    })),
    presets: Object.entries(AI_PRESETS).map(([id, preset]) => ({
      id,
      label: preset.label,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
      requiresModel: Boolean(preset.requiresModel),
      requiresApiKey: Boolean(preset.requiresApiKey)
    }))
  }));

  // ---------------------------------------------------------------- switchable AI profiles

  // The profile used when the active one fails or runs out of time.
  app.post<{ Body: { id?: string | null } }>("/api/v1/ai/backup", async (request, reply) => {
    try {
      aiProfiles.setBackup(request.body?.id ?? null);
      store.audit(requestUser(request)?.username ?? "api", "ai.profile.backup", { id: request.body?.id ?? null });
      return { ok: true, backup: aiProfiles.backupId() };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not set the backup" });
    }
  });

  app.get("/api/v1/ai/profiles", async () => ({
    backup: aiProfiles.backupId(),
    active: aiProfiles.activeId(),
    model: ai.info?.model ?? null,
    profiles: aiProfiles.list(),
    presets: AiProfiles.presets()
  }));

  app.post<{ Body: ProfileInput }>("/api/v1/ai/profiles", async (request, reply) => {
    try {
      const profile = aiProfiles.save(request.body);
      store.audit(requestUser(request)?.username ?? "api", "ai.profile.save", { id: profile.id, provider: profile.provider });
      return { ok: true, profile };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Invalid profile" });
    }
  });

  app.delete<{ Params: { id: string } }>("/api/v1/ai/profiles/:id", async (request, reply) => {
    try {
      const removed = aiProfiles.remove(request.params.id);
      if (!removed) return reply.code(404).send({ ok: false, error: "No such profile" });
      store.audit(requestUser(request)?.username ?? "api", "ai.profile.delete", { id: request.params.id });
      return { ok: true };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not remove" });
    }
  });

  app.post<{ Params: { id: string } }>("/api/v1/ai/profiles/:id/activate", async (request, reply) => {
    try {
      const profile = aiProfiles.activate(request.params.id);
      aiCheck = { at: 0 };
      store.audit(requestUser(request)?.username ?? "api", "ai.profile.activate", { id: profile.id });
      return { ok: true, profile, model: ai.info?.model ?? null };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not switch" });
    }
  });

  // Test a saved profile ({id}) or unsaved settings before saving them.
  app.post<{ Body: { id?: string; chat?: boolean } & Partial<ProfileInput> }>("/api/v1/ai/profiles/test", async (request, reply) => {
    try {
      return { ok: true, result: await aiProfiles.test(request.body ?? {}, request.body?.chat !== false) };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Test failed" });
    }
  });

  app.post<{ Body: { id?: string } & Partial<ProfileInput> }>("/api/v1/ai/profiles/models", async (request, reply) => {
    try {
      return { ok: true, models: await aiProfiles.models(request.body ?? {}) };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : "Could not list models" });
    }
  });

  // Sends a one-word prompt to each configured provider unless chat is false.
  app.post<{ Body: { chat?: boolean; index?: number } | undefined }>(
    "/api/v1/ai/test",
    async (request, reply) => {
      const all = ai.providers?.() ?? [ai];
      const index = request.body?.index;
      if (index !== undefined && !all[index]) {
        return reply.code(404).send({ error: `No AI provider at index ${index}` });
      }
      const targets = index === undefined ? all : [all[index]];
      const results = await Promise.all(
        targets.map((provider) => testAiConnection(provider, request.body?.chat ?? true))
      );
      return { ok: results.every((result) => result.ok), results };
    }
  );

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
      provider?: "piper" | "edge" | "custom";
      outputPath?: string;
      voice?: string;
      rate?: string;
      pitch?: string;
      volume?: string;
    };
  }>("/api/v1/voice/tts", async (request, reply) => {
    try {
      let provider = request.body.provider;
      if (provider !== undefined && !isTtsProvider(provider)) {
        return reply.code(400).send({ ok: false, error: `Unknown provider ${provider}. Use piper, custom or edge.` });
      }
      if (!provider) {
        for (const id of config.tts.order) {
          if (await ttsProviders[id].provider.available().catch(() => false)) {
            provider = id;
            break;
          }
        }
      }
      provider ??= "edge";
      const entry = ttsProviders[provider];
      // Only the file name is used, so callers cannot write outside the TTS folder.
      const outputPath = path.join(
        speechDir,
        path.basename(request.body.outputPath ?? `output.${entry.format}`)
      );
      const selected = entry.provider;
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

  // Spoken lines that repeat (the start-up welcome) are kept, so Jarvis speaks at once next time.
  // The key covers the text and everything that picks the voice, so a new voice makes new audio.
  const speechCacheDir = path.resolve(config.dataDir, "tts-cache");
  const speechCacheKey = (text: string) => {
    const model = piperManager.model();
    return sha("sha256")
      .update(JSON.stringify({ text, tts: config.tts, piper: model, piperReady: Boolean(model && fsSync.existsSync(model)) }))
      .digest("hex")
      .slice(0, 32);
  };
  app.post<{ Body: { text?: string; cache?: boolean } }>("/api/v1/voice/speak", async (request, reply) => {
    const text = speakable(String(request.body?.text ?? ""));
    if (!text) return reply.code(400).send({ ok: false, error: "text is required" });
    const key = request.body?.cache ? speechCacheKey(text) : null;
    if (key) {
      for (const [ext, type] of [["wav", "audio/wav"], ["mp3", "audio/mpeg"], ["ogg", "audio/ogg"]] as const) {
        const file = path.join(speechCacheDir, `${key}.${ext}`);
        if (fsSync.existsSync(file)) return reply.type(type).send(await fs.readFile(file));
      }
    }
    try {
      const audio = await speech.audio(text);
      if (key) {
        const ext = audio.mimeType.includes("mpeg") ? "mp3" : audio.mimeType.includes("ogg") ? "ogg" : "wav";
        await fs.mkdir(speechCacheDir, { recursive: true });
        await fs.writeFile(path.join(speechCacheDir, `${key}.${ext}`), audio.data);
        // Keep the newest 20.
        const kept = (await fs.readdir(speechCacheDir)).map((name) => ({ name, at: fsSync.statSync(path.join(speechCacheDir, name)).mtimeMs }));
        for (const old of kept.sort((a, b) => b.at - a.at).slice(20)) await fs.rm(path.join(speechCacheDir, old.name), { force: true });
      }
      return reply.type(audio.mimeType).send(audio.data);
    } catch (error) {
      request.log.warn(error, "Speech failed");
      return reply.code(503).send({
        ok: false,
        error: "No working text-to-speech. Set PIPER_MODEL or install edge-tts."
      });
    }
  });

  // A short sample of a voice, to try voices, speeds and pitches before choosing one.
  app.get<{ Querystring: { provider?: string; voice?: string; rate?: string; pitch?: string; text?: string } }>(
    "/api/v1/voice/preview",
    async (request, reply) => {
      const { provider, voice, rate, pitch } = request.query;
      if (provider !== undefined && !isTtsProvider(provider)) {
        return reply.code(400).send({ ok: false, error: "Use provider piper, custom or edge" });
      }
      const text = speakable(request.query.text?.slice(0, 300) || `Hello, I'm ${config.assistantName}. This is how I sound.`);
      try {
        const audio = await speech.audio(text, { provider, voice, rate, pitch });
        return reply.header("x-tts-provider", audio.provider).type(audio.mimeType).send(audio.data);
      } catch (error) {
        return reply.code(503).send({ ok: false, error: error instanceof Error ? error.message : "Preview failed" });
      }
    }
  );

  // Checks that a text-to-speech provider works, and how fast it is.
  app.post<{ Body: { provider?: string } }>("/api/v1/voice/tts/test", async (request, reply) => {
    const id = request.body?.provider ?? "custom";
    if (!isTtsProvider(id)) return reply.code(400).send({ ok: false, error: "Use provider piper, custom or edge" });
    if (id === "custom") return { provider: id, ...(await customTts.test(speechDir)) };
    const started = Date.now();
    try {
      const audio = await speech.audio("Testing, one, two, three.", { provider: id });
      return { provider: id, ok: true, ms: Date.now() - started, bytes: audio.data.length };
    } catch (error) {
      return { provider: id, ok: false, error: error instanceof Error ? error.message : String(error) };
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
      const result = { ...devices.register(request.body), ...(tls ? { certificateFingerprint: tls.fingerprint } : {}) };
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

  app.get<{ Params: { id: string } }>("/api/v1/devices/:id/permissions", async (request) => ({
    deviceId: request.params.id,
    rules: permissions.listForDevice(request.params.id)
  }));

  // A device rule only takes effect when it is stricter than the global one.
  app.patch<{
    Params: { id: string; capability: string };
    Body: { decision: "allow" | "ask" | "deny" | null };
  }>("/api/v1/devices/:id/permissions/:capability", async (request, reply) => {
    const decision = request.body?.decision ?? null;
    if (decision !== null && !PERMISSION_DECISIONS.includes(decision)) {
      return reply.code(400).send({ ok: false, error: "decision must be allow, ask, deny or null" });
    }
    const { id, capability } = request.params;
    permissions.setForDevice(id, capability, decision);
    store.audit("api", "device.permission", { deviceId: id, capability, decision });
    events.publish("permission.updated", { deviceId: id, capability, decision });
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
  const noteChanges = z.object({
    title: z.string().min(1).optional(),
    body: z.string().optional(),
    append: z.string().optional(),
    tags: z.array(z.string()).optional(),
    addTags: z.array(z.string()).optional(),
    removeTags: z.array(z.string()).optional(),
    pinned: z.boolean().optional()
  });
  app.patch<{ Params: { id: string }; Body: unknown }>("/api/v1/notes/:id", async (request, reply) => {
    const changes = noteChanges.safeParse(request.body ?? {});
    if (!changes.success) return reply.code(400).send({ ok: false, error: issuesText(changes.error) });
    const note = store.updateNote(Number(request.params.id), changes.data);
    return note ? { note } : reply.code(404).send({ ok: false, error: "Note not found" });
  });
  app.get<{ Querystring: { q?: string; tag?: string; pinned?: string } }>("/api/v1/notes/search", async (request) => ({
    notes: store.searchNotes({ query: request.query.q, tag: request.query.tag, pinnedOnly: request.query.pinned === "true" })
  }));
  app.get<{ Querystring: { tag?: string } }>("/api/v1/notes/export", async (request, reply) =>
    reply
      .type("text/markdown; charset=utf-8")
      .header("content-disposition", 'attachment; filename="jarvis-notes.md"')
      .send(store.exportNotesMarkdown(request.query.tag))
  );

  app.get("/api/v1/lists", async () => ({ lists: store.listLists() }));
  app.delete<{ Params: { name: string; id: string } }>("/api/v1/lists/:name/items/:id", async (request, reply) => {
    const removed = store.removeListItem(request.params.name, Number(request.params.id));
    return removed ? { ok: true, removed } : reply.code(404).send({ ok: false, error: "Item not found" });
  });
  app.get<{ Params: { name: string }; Querystring: { format?: string; checked?: string } }>(
    "/api/v1/lists/:name/share",
    async (request, reply) => {
      const markdown = request.query.format === "markdown";
      return reply
        .type(markdown ? "text/markdown; charset=utf-8" : "text/plain; charset=utf-8")
        .send(store.listAsText(request.params.name, markdown ? "markdown" : "text", request.query.checked === "true"));
    }
  );
  app.delete<{ Params: { name: string } }>("/api/v1/lists/:name", async (request) => ({
    ok: store.deleteList(request.params.name)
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
  app.post<{ Body: { name?: string; fireAt: string; repeatRule?: string; sound?: string } }>("/api/v1/alarms", async (request) => ({
    alarm: store.createAlarm(request.body.name ?? "Alarm", request.body.fireAt, request.body.repeatRule, request.body.sound)
  }));
  app.post<{ Body: { id?: number } }>("/api/v1/alarms/dismiss", async (request, reply) => {
    const alarm = store.dismissAlarm(request.body?.id);
    if (!alarm) return reply.code(404).send({ ok: false, error: "No alarm to dismiss" });
    events.publish("alarm.dismissed", { id: alarm.id, snoozed: false });
    return { ok: true, id: alarm.id };
  });
  app.post<{ Body: { id?: number; minutes?: number } }>("/api/v1/alarms/snooze", async (request, reply) => {
    const minutes = Math.min(120, Math.max(1, Number(request.body?.minutes ?? 9) || 9));
    const alarm = store.snoozeAlarm(request.body?.id, minutes * 60000);
    if (!alarm) return reply.code(404).send({ ok: false, error: "No alarm to snooze" });
    events.publish("alarm.dismissed", { id: alarm.snoozedFrom, snoozed: true });
    return { ok: true, alarm };
  });

  app.delete<{ Params: { id: string } }>("/api/v1/alarms/:id", async (request) => ({
    ok: store.deleteAlarm(Number(request.params.id))
  }));

  app.get<{ Querystring: { unreadOnly?: string; minPriority?: string } }>("/api/v1/notifications", async (request) => {
    permissions.assertAllowed("notifications.read");
    const minPriority = PRIORITIES.find((item) => item === request.query.minPriority);
    return {
      notifications: store.listNotifications(
        100,
        request.query.unreadOnly === "true",
        minPriority
      )
    };
  });
  app.post("/api/v1/notifications/read-all", async () => {
    permissions.assertAllowed("notifications.read");
    return { ok: true, marked: store.markAllNotificationsRead() };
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

  const secretsDenied = (reply: { code(status: number): { send(body: unknown): unknown } }) =>
    permissions.get("secrets.manage") === "deny"
      ? reply.code(403).send({ ok: false, error: "Permission denied: secrets.manage" })
      : undefined;
  const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

  // Other services post here with the source's secret; no Jarvis API token is needed.
  app.post<{ Params: { source: string }; Querystring: { secret?: string }; Body: unknown }>(
    "/api/v1/webhooks/in/:source",
    async (request, reply) => {
      const header = request.headers["x-jarvis-webhook-secret"];
      const authorization = request.headers.authorization ?? "";
      const secret =
        (typeof header === "string" ? header : "") ||
        (authorization.startsWith("Bearer ") ? authorization.slice(7) : "") ||
        (request.query.secret ?? "");
      const job = webhooks.receive(request.params.source, secret, request.body ?? null);
      if (job === undefined) {
        return reply.code(401).send({ ok: false, error: "Unknown webhook source or wrong secret" });
      }
      return reply.code(202).send({ ok: true, queued: job });
    }
  );

  app.get("/api/v1/webhooks/sources", async (_request, reply) => {
    return secretsDenied(reply) ?? { sources: webhooks.listSources() };
  });
  app.post<{ Body: { name: string } }>("/api/v1/webhooks/sources", async (request, reply) => {
    const denied = secretsDenied(reply);
    if (denied) return denied;
    try {
      const source = webhooks.createSource(String(request.body?.name ?? ""));
      store.audit("api", "webhook.source.create", { name: source.name });
      return { ok: true, ...source };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: errorText(error) });
    }
  });
  app.delete<{ Params: { name: string } }>("/api/v1/webhooks/sources/:name", async (request, reply) => {
    return secretsDenied(reply) ?? { ok: webhooks.deleteSource(request.params.name) };
  });
  app.get("/api/v1/webhooks/subscriptions", async (_request, reply) => {
    return secretsDenied(reply) ?? { subscriptions: webhooks.listSubscriptions() };
  });
  app.post<{ Body: { url: string; events: string[] } }>(
    "/api/v1/webhooks/subscriptions",
    async (request, reply) => {
      const denied = secretsDenied(reply);
      if (denied) return denied;
      try {
        const subscription = webhooks.addSubscription(
          String(request.body?.url ?? ""),
          Array.isArray(request.body?.events) ? request.body.events.map(String) : []
        );
        store.audit("api", "webhook.subscription.create", { id: subscription.id, url: subscription.url });
        return { ok: true, ...subscription };
      } catch (error) {
        return reply.code(400).send({ ok: false, error: errorText(error) });
      }
    }
  );
  app.delete<{ Params: { id: string } }>("/api/v1/webhooks/subscriptions/:id", async (request, reply) => {
    return secretsDenied(reply) ?? { ok: webhooks.deleteSubscription(request.params.id) };
  });

  app.get<{ Querystring: { status?: JobStatus; limit?: string } }>("/api/v1/queue", async (request) => ({
    stats: queue.stats(),
    jobs: queue.list({ status: request.query.status, limit: Number(request.query.limit ?? 50) })
  }));
  app.post<{ Params: { id: string } }>("/api/v1/queue/:id/retry", async (request, reply) => {
    return queue.retry(Number(request.params.id))
      ? { ok: true }
      : reply.code(404).send({ ok: false, error: "No failed job with that id" });
  });

  app.get("/api/v1/polls", async () => ({ polls: polls.list() }));
  app.post<{ Body: PollInput }>("/api/v1/polls", async (request, reply) => {
    try {
      return { ok: true, poll: polls.create(request.body ?? ({} as PollInput)) };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: errorText(error) });
    }
  });
  app.patch<{ Params: { id: string }; Body: { enabled: boolean } }>("/api/v1/polls/:id", async (request) => ({
    ok: polls.setEnabled(Number(request.params.id), Boolean(request.body?.enabled))
  }));
  app.delete<{ Params: { id: string } }>("/api/v1/polls/:id", async (request) => ({
    ok: polls.delete(Number(request.params.id))
  }));
  app.post<{ Params: { id: string } }>("/api/v1/polls/:id/run", async (request, reply) => {
    try {
      return { ok: true, poll: await polls.run(Number(request.params.id)) };
    } catch (error) {
      return reply.code(404).send({ ok: false, error: errorText(error) });
    }
  });

  app.get("/api/v1/routines", async () => ({ routines: store.listRoutines() }));
  app.post<{ Body: unknown }>("/api/v1/routines", async (request, reply) => {
    const parsed = routineDefinitionSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ ok: false, error: issuesText(parsed.error) });
    const routine = parsed.data;
    return {
      routine: store.createRoutine(routine.name, routine.trigger, routine.actions, routine.conditions, routine.enabled)
    };
  });
  app.put<{ Params: { id: string }; Body: unknown }>("/api/v1/routines/:id", async (request, reply) => {
    const parsed = routineDefinitionSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ ok: false, error: issuesText(parsed.error) });
    const routine = store.updateRoutine(Number(request.params.id), parsed.data);
    return routine ? { routine } : reply.code(404).send({ ok: false, error: "Routine not found" });
  });
  app.delete<{ Params: { id: string } }>("/api/v1/routines/:id", async (request, reply) => {
    const ok = store.deleteRoutine(Number(request.params.id));
    if (ok) store.audit("api", "routine.delete", { id: Number(request.params.id) });
    return ok ? { ok } : reply.code(404).send({ ok: false, error: "Routine not found" });
  });
  app.get("/api/v1/routines/export", async (_request, reply) =>
    reply
      .header("content-disposition", 'attachment; filename="jarvis-routines.json"')
      .send(exportRoutines(store.listRoutines() as Array<Record<string, unknown>>))
  );
  // mode=merge (default) updates routines with the same name; add keeps both; replace deletes the others first.
  app.post<{ Body: unknown; Querystring: { mode?: string } }>("/api/v1/routines/import", async (request, reply) => {
    const mode = request.query.mode ?? "merge";
    if (!["merge", "add", "replace"].includes(mode)) {
      return reply.code(400).send({ ok: false, error: "mode must be merge, add or replace" });
    }
    const parsed = routineExportSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.code(400).send({ ok: false, error: issuesText(parsed.error) });
    const existing = store.listRoutines() as Array<{ id: number; name: string }>;
    if (mode === "replace") for (const row of existing) store.deleteRoutine(row.id);
    let created = 0;
    let updated = 0;
    for (const routine of parsed.data.routines) {
      const match =
        mode === "merge" ? existing.find((row) => row.name.toLowerCase() === routine.name.toLowerCase()) : undefined;
      if (match) {
        store.updateRoutine(match.id, routine);
        updated++;
      } else {
        store.createRoutine(routine.name, routine.trigger, routine.actions, routine.conditions, routine.enabled);
        created++;
      }
    }
    store.audit("api", "routines.import", { mode, created, updated });
    return { ok: true, mode, created, updated };
  });
  app.get<{ Querystring: { limit?: string } }>("/api/v1/routines/runs", async (request) => ({
    runs: store.listRoutineRuns(undefined, Math.min(500, Number(request.query.limit) || 50))
  }));
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>("/api/v1/routines/:id/runs", async (request) => ({
    runs: store.listRoutineRuns(Number(request.params.id), Math.min(500, Number(request.query.limit) || 50))
  }));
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
  app.post<{ Body: { text: string; fireAt: string; repeatRule?: string; priority?: string } }>("/api/v1/reminders", async (request) => ({
    reminder: store.createReminder(
      request.body.text,
      request.body.fireAt,
      request.body.repeatRule,
      PRIORITIES.find((item) => item === request.body.priority) ?? "normal"
    )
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

      // Said out loud, an emergency stop works at once, without the AI.
      if (/^\W*(?:hey\s+)?(?:jarvis\W+)?emergency\s+stop\W*$/i.test(request.body.text ?? "")) {
        emergencyStop("voice", `Voice command on ${request.body.deviceId ?? "a satellite"}`);
        return { ok: true, reply: "Emergency stop. Everything is stopped until an admin resumes me.", approvals: [], conversationId: null };
      }

      if (!request.body.respond) {
        return { ok: true };
      }

      // "Take a note ..." is saved straight away, so it works even when the AI is offline.
      const voiceNote = /^\W*(?:please\s+)?(?:take|make)\s+a\s+note(?:\s+(?:that|saying|to))?[\s:,]+(.{2,})$|^\W*note\s+(?:to\s+self|down|that)[\s:,]+(.{2,})$/i.exec(
        (request.body.text ?? "").trim()
      );
      if (voiceNote) {
        const text = (voiceNote[1] ?? voiceNote[2]).trim().replace(/[.!]+$/, "");
        const note = store.createNote(text.length > 60 ? `${text.slice(0, 57)}...` : text, text, ["voice"]);
        events.publish("note.created", note);
        return { ok: true, reply: "Noted.", note, approvals: [], conversationId: null };
      }

      // While a supported game is running, its voice commands ("request landing",
      // "landing gear") press the game's keys at once, without waiting for the AI.
      if (!permissions.emergency && permissions.get("games.control", request.body.deviceId ?? null) === "allow") {
        const played = await games.run(request.body.text ?? "").catch(() => null);
        if (played) {
          events.publish("game.command", { ...played, deviceId: request.body.deviceId ?? null });
          store.audit(`satellite:${request.body.deviceId ?? "default"}`, "game.command", { text: request.body.text, command: played.command, pressed: played.pressed });
          events.publish("voice.reply", { text: played.reply, deviceId: request.body.deviceId ?? null });
          return { ok: true, reply: played.reply, game: played, approvals: [], conversationId: null };
        }
      }

      const conversationId = `satellite:${request.body.deviceId ?? "default"}`;
      // The last two hours of talk, so follow-ups work but yesterday's topics do not linger.
      const since = Date.now() - 2 * 3_600_000;
      const history = (store.conversationMessages(conversationId, 24) as Array<{
        role: "user" | "assistant";
        content: string;
        created_at?: string;
      }>).filter((item) => {
        const at = item.created_at ? Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(item.created_at) ? item.created_at : `${item.created_at.replace(" ", "T")}Z`) : NaN;
        return !Number.isFinite(at) || at >= since;
      });
      store.appendConversationMessage(conversationId, "user", request.body.text);

      let response: Awaited<ReturnType<typeof agent.chat>>;
      try {
        response = await agent.chat([
          ...history.map((item) => ({ role: item.role, content: item.content })),
          { role: "user", content: request.body.text }
        ], conversationId, undefined, { deviceId: request.body.deviceId ?? null, voice: true });
      } catch (error) {
        // Said out loud, so the person is not left waiting in silence.
        const message = error instanceof Error ? error.message : String(error);
        const slow = /timeout|timed out|aborted/i.test(message);
        const reply = slow
          ? `My AI, ${aiSwitch.active.info?.label ?? "the AI provider"}, did not answer in time. Try again, or switch to a faster AI provider.`
          : `My AI is not working right now: ${message.slice(0, 120)}`;
        request.log.warn({ error: message }, "voice request failed");
        events.publish("voice.reply", { text: reply, deviceId: request.body.deviceId ?? null });
        return { ok: false, reply, speech: reply, approvals: [], conversationId };
      }

      store.appendConversationMessage(conversationId, "assistant", response.content);

      events.publish("voice.reply", {
        text: response.content,
        deviceId: request.body.deviceId ?? null
      });

      return {
        ok: true,
        reply: response.content,
        // What the satellite says: plain speech, long lists cut down.
        speech: spokenText(response.content),
        // Keep the microphone open for the answer when Jarvis asked something.
        question: asksQuestion(response.content),
        ...(response.fallbackFrom ? { fallbackFrom: response.fallbackFrom } : {}),
        trace: response.trace,
        // Actions waiting for permission, so a satellite can ask out loud.
        approvals: (response.approvals ?? []).map((approval) => ({
          id: approval.id,
          tool: approval.tool,
          capability: approval.capability,
          expiresAt: approval.expiresAt
        })),
        conversationId
      };
    }
  );

  app.post<{ Body: { deviceId?: string; event?: "ended" | "error"; error?: string } }>(
    "/api/v1/satellite/media",
    async (request, reply) => {
      const deviceId = request.body?.deviceId?.trim();
      if (!deviceId) return reply.code(400).send({ ok: false, error: "deviceId is required" });
      player.addSatellite(deviceId);
      const event = request.body.event === "error" ? "error" : "ended";
      return { ok: player.report(deviceId, event, request.body.error) };
    }
  );

  app.get("/api/v1/media/status", async () => ({ ...player.status(), speakers: player.listOutputs() }));

  // Music playing in other apps on this computer: Spotify, browsers, VLC...
  app.get("/api/v1/media/now-playing", async () => nowPlaying.get());
  app.post<{ Params: { action: string } }>("/api/v1/media/now-playing/:action", async (request, reply) => {
    const actions = ["play", "pause", "toggle", "next", "previous", "stop"];
    if (!actions.includes(request.params.action)) return reply.code(400).send({ ok: false, error: `action is one of ${actions.join(", ")}` });
    return nowPlaying.control(request.params.action as NowPlayingAction);
  });
  app.post<{ Body: { source?: string } }>("/api/v1/media/now-playing/source", async (request) => {
    nowPlaying.setPreferredSource(String(request.body?.source ?? ""));
    return { ok: true, source: nowPlaying.preferredSource || "auto", sources: nowPlaying.sources };
  });

  app.get("/api/v1/media/queue", async () => ({ queue: player.queueItems() }));

  app.post<{ Params: { action: string } }>("/api/v1/media/:action", async (request, reply) => {
    const action = request.params.action;
    if (!["pause", "resume", "stop", "next", "previous"].includes(action)) {
      return reply.code(404).send({ ok: false, error: `Unknown media action: ${action}` });
    }
    permissions.assertAllowed("media.control");
    try {
      await player[action as "pause" | "resume" | "stop" | "next" | "previous"]();
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return { ok: true, ...player.status() };
  });

  const AUDIO_TYPES: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".wma": "audio/x-ms-wma"
  };

  // Satellites stream local music from here. Range requests allow seeking.
  app.get<{ Params: { id: string } }>("/api/v1/media/tracks/:id/stream", async (request, reply) => {
    const track = library.track(request.params.id);
    if (!track) return reply.code(404).send({ ok: false, error: "Unknown track" });
    let size: number;
    try {
      size = (await fs.stat(track.path)).size;
    } catch {
      return reply.code(404).send({ ok: false, error: "The file is gone; rescan the library" });
    }
    reply.header("accept-ranges", "bytes").type(AUDIO_TYPES[path.extname(track.path).toLowerCase()] ?? "application/octet-stream");
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        return reply.code(416).header("content-range", `bytes */${size}`).send();
      }
      reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", end - start + 1);
      return reply.send(createReadStream(track.path, { start, end }));
    }
    reply.header("content-length", size);
    return reply.send(createReadStream(track.path));
  });

  app.get<{ Params: { id: string } }>("/api/v1/media/tracks/:id/art", async (request, reply) => {
    const art = await library.art(request.params.id).catch(() => undefined);
    if (!art) return reply.code(404).send({ ok: false, error: "No album art" });
    return reply.type(art.format).header("cache-control", "max-age=86400").send(Buffer.from(art.data));
  });

  type ChatBody = {
    message?: string;
    messages?: ChatMessage[];
    conversationId?: string;
    /** The device asking, so its permission rules apply. */
    deviceId?: string;
  };
  type ChatDelta = (text: string, step: number, conversationId: string | null) => void;

  const hasChatInput = (body?: ChatBody) => Boolean(body?.messages?.length || body?.message);

  async function chatTurn(body: ChatBody, onDelta?: ChatDelta) {
    if (body.messages && body.messages.length > 0) {
      const conversationId = body.conversationId ?? null;
      const response = await agent.chat(
        body.messages,
        conversationId,
        onDelta && ((text, step) => onDelta(text, step, conversationId)),
        { deviceId: body.deviceId ?? null }
      );
      return { ...response, conversationId };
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
        ...history.map((item) => ({
          role: item.role,
          content: item.content
        } as ChatMessage)),
        { role: "user", content: message }
      ],
      conversationId,
      onDelta && ((text, step) => onDelta(text, step, conversationId)),
      { deviceId: body.deviceId ?? null }
    );

    store.appendConversationMessage(conversationId, "assistant", response.content);

    return { ...response, conversationId };
  }

  app.post<{ Body: ChatBody }>("/api/v1/chat", async (request, reply) => {
    permissions.assertAllowed("assistant.chat");

    if (!hasChatInput(request.body)) {
      return reply.code(400).send({
        error: "Provide either message or messages"
      });
    }

    return chatTurn(request.body);
  });

  // Server-sent events: "delta" with each piece of text, then "done" with the full reply
  // (the same body /api/v1/chat returns), or "error".
  app.post<{ Body: ChatBody }>("/api/v1/chat/stream", async (request, reply) => {
    permissions.assertAllowed("assistant.chat");

    if (!hasChatInput(request.body)) {
      return reply.code(400).send({
        error: "Provide either message or messages"
      });
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive"
    });
    const send = (event: string, data: unknown) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const result = await chatTurn(request.body, (text, step, conversationId) => {
        send("delta", { text, step });
        events.publish("chat.delta", { conversationId, text, step });
      });
      send("done", result);
    } catch (error) {
      send("error", { error: error instanceof Error ? error.message : "Chat failed" });
    } finally {
      reply.raw.end();
    }
  });

  return app;
}
