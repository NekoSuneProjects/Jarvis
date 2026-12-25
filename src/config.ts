import "dotenv/config";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { AI_PROVIDERS, resolveAiSettings, type AiSettings, type AiSettingsInput } from "./ai/settings.js";
import { parseQuietHours, type NotificationPolicy } from "./assistant/notification-policy.js";

function defaultTrayIcon(): string {
  // This module lives in src/ or dist/ under the Core directory.
  const packaged = fileURLToPath(new URL("../../ui/jarvis.ico", import.meta.url));
  if (existsSync(packaged)) return packaged;
  return fileURLToPath(new URL("../apps/jarvis_ui/windows/runner/resources/app_icon.ico", import.meta.url));
}

const schema = z.object({
  JARVIS_HOST: z.string().default("127.0.0.1"),
  JARVIS_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  JARVIS_NAME: z.string().min(1).default("Neko"),

  AI_PROVIDER: z.enum(AI_PROVIDERS).default("ollama"),
  // Empty means the provider preset's default.
  AI_BASE_URL: z.string().default(""),
  AI_MODEL: z.string().default(""),
  AI_API_KEY: z.string().default(""),
  AI_TEMPERATURE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().min(0).max(2).optional()
  ),
  AI_MAX_TOOLS: z.coerce.number().int().min(0).default(24),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  AI_CONTEXT_LENGTH: z.coerce.number().int().min(0).default(0),
  AI_MAX_TOKENS: z.coerce.number().int().min(0).default(0),
  AI_EMBEDDING_MODEL: z.string().default(""),
  AI_HEADERS_JSON: z.string().default("{}"),
  AI_MODEL_SETTINGS_JSON: z.string().default("{}"),
  AI_FALLBACKS_JSON: z.string().default("[]"),
  AI_CUSTOM_REQUEST_TEMPLATE: z.string().default(""),
  AI_CUSTOM_RESPONSE_PATH: z.string().default(""),

  JARVIS_DATA_DIR: z.string().default("./data"),

  HOME_ASSISTANT_URL: z.string().default(""),
  HOME_ASSISTANT_TOKEN: z.string().default(""),

  MQTT_URL: z.string().default(""),
  MQTT_USERNAME: z.string().default(""),
  MQTT_PASSWORD: z.string().default(""),

  SEARXNG_URL: z.string().default(""),
  SEARCH_PROVIDER: z.enum(["searxng", "omniroute"]).default("searxng"),
  OMNIROUTE_URL: z.string().default(""),
  OMNIROUTE_API_KEY: z.string().default(""),
  OMNIROUTE_SEARCH_PROVIDER: z.string().default("searxng-search"),
  SPOTIFY_ACCESS_TOKEN: z.string().default(""),
  SPOTIFY_CLIENT_ID: z.string().default(""),
  // Signs in to Twitch and Kick for you; the client secrets stay on the relay.
  OAUTH_RELAY_URL: z.string().default("https://nekostreamappoauth2.nekosunevr.co.uk"),
  // OBS Studio's WebSocket server (Tools > WebSocket Server Settings); empty URL turns it off.
  OBS_WEBSOCKET_URL: z.string().default("ws://127.0.0.1:4455"),
  OBS_WEBSOCKET_PASSWORD: z.string().default(""),
  JARVIS_FILES_ROOT: z.string().default("./workspace"),

  PIPER_BIN: z.string().default("piper"),
  PIPER_MODEL: z.string().default(""),

  BROWSER_EXECUTABLE_PATH: z.string().default(""),
  BROWSER_CHANNEL: z.string().default("chrome"),
  BROWSER_HEADLESS: z.string().default("false"),
  // app: use the browser built into the Jarvis desktop app when it is open (else a hidden one);
  // window: always open a separate Chrome / Edge window, as before.
  BROWSER_MODE: z.enum(["app", "window"]).default("app"),
  // Where "search for ..." opens in the browser; %s is the search.
  BROWSER_SEARCH_URL: z.string().default("https://www.google.com/search?q=%s"),
  /** Folders holding code projects Jarvis may read and build, separated by ; or ,. */
  DEV_PROJECT_ROOTS: z.string().default(""),
  /** LibreHardwareMonitor's (or KitsuMonitor's sensor bridge) data.json. */
  HARDWARE_SENSORS_URL: z.string().default("http://127.0.0.1:8085/data.json"),
  /** Extra game folders (game.json and commands/*.json); data/games is always read. */
  GAMES_DIR: z.string().default(""),
  /** How VRChat can reach whoever runs this Jarvis (VRChat asks every app for contact details). */
  VRCHAT_CONTACT: z.string().default(""),
  /** Minutes before a followed VRChat group's event to tell you; 0 turns it off. */
  VRCHAT_EVENT_REMIND_MINUTES: z.coerce.number().int().min(0).max(1440).default(15),
  BROWSER_ENGINE: z.enum(["chromium", "firefox"]).default("chromium"),
  BROWSER_PROFILE: z.string().regex(/^[\w-]{0,40}$/, "use letters, numbers, - and _").default("default"),

  GOOGLE_ACCESS_TOKEN: z.string().default(""),
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_CLIENT_SECRET: z.string().default(""),
  DISCORD_BOT_TOKEN: z.string().default(""),
  GITHUB_TOKEN: z.string().default(""),

  JARVIS_PAIRING_CODE: z.string().default(""),
  AGENT_HEARTBEAT_SECONDS: z.coerce.number().int().min(5).max(3600).default(30),

  JELLYFIN_URL: z.string().default(""),
  JELLYFIN_API_KEY: z.string().default(""),
  PLEX_URL: z.string().default(""),
  PLEX_TOKEN: z.string().default(""),
  KODI_URL: z.string().default(""),
  KODI_USERNAME: z.string().default(""),
  KODI_PASSWORD: z.string().default(""),
  LOCAL_MUSIC_DIR: z.string().default(""),

  SSH_HOSTS_JSON: z.string().default("{}"),

  EDGE_TTS_BIN: z.string().default("edge-tts"),
  EDGE_TTS_VOICE: z.string().default("en-GB-SoniaNeural"),
  EDGE_TTS_RATE: z.string().default("+0%"),
  EDGE_TTS_PITCH: z.string().default("+0Hz"),

  JARVIS_API_TOKEN: z.string().default(""),
  JARVIS_SECRET_KEY: z.string().default(""),
  ADB_BIN: z.string().default("adb"),

  HUE_BRIDGE_URL: z.string().default(""),
  HUE_USERNAME: z.string().default(""),
  SHELLY_DEVICES_JSON: z.string().default("{}"),
  TASMOTA_DEVICES_JSON: z.string().default("{}"),

  JARVIS_PLUGINS_DIR: z.string().default(""),
  JARVIS_MOCK_INTEGRATIONS: z.string().default(""),
  INTEGRATION_HEALTH_SECONDS: z.coerce.number().int().min(5).default(60),

  MEDIA_PLAYER: z.string().default("auto"),
  MEDIA_NOW_PLAYING_ARTWORK: z.string().default("true"),
  MEDIA_DEFAULT_ZONES: z.string().default("core"),
  GITHUB_CLONE_DIR: z.string().default(""),
  DOCKER_HOSTS_JSON: z.string().default("{}"),
  NEWS_LOCALE: z.string().default(""),
  DESKTOP_NOTIFICATIONS: z.enum(["off", "high", "all"]).default("high"),
  QUIET_HOURS: z.string().default(""),
  NOTIFY_READ_ALOUD: z.enum(["off", "critical", "high", "all"]).default("off"),
  SEARCH_FALLBACK: z.enum(["none", "duckduckgo"]).default("none"),
  EDGE_TTS_FALLBACK_VOICE: z.string().default("en-GB-RyanNeural"),
  TTS_ORDER: z.string().default("piper,custom,edge"),
  CUSTOM_TTS_URL: z.string().default(""),
  CUSTOM_TTS_API_KEY: z.string().default(""),
  CUSTOM_TTS_AUTH_HEADER: z.string().default("Authorization"),
  CUSTOM_TTS_AUTH_SCHEME: z.string().default("Bearer"),
  CUSTOM_TTS_METHOD: z.enum(["POST", "GET"]).default("POST"),
  CUSTOM_TTS_BODY: z.string().default(""),
  CUSTOM_TTS_VOICE: z.string().default("alloy"),
  CUSTOM_TTS_VOICE_MAP_JSON: z.string().default("{}"),
  CUSTOM_TTS_HEADERS_JSON: z.string().default("{}"),
  CUSTOM_TTS_FORMAT: z.enum(["mp3", "wav", "ogg", "opus", "flac", "aac"]).default("mp3"),
  CUSTOM_TTS_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  MQTT_CA_FILE: z.string().default(""),
  MQTT_CERT_FILE: z.string().default(""),
  MQTT_KEY_FILE: z.string().default(""),
  MQTT_TLS_INSECURE: z.string().default("false"),
  MQTT_BASE_TOPIC: z.string().default("jarvis"),
  VOICE_SATELLITE_LOCAL: z.enum(["auto", "true", "false"]).default("auto"),
  VOICE_SATELLITE_PYTHON: z.string().default(""),
  VOICE_SATELLITE_ARGS: z.string().default(""),
  VOICE_SATELLITE_MODELS_DIR: z.string().default(""),
  MQTT_PUBLISH_EVENTS: z.string().default("voice.,timer.,alarm.,reminder.,routine."),
  MQTT_HA_DISCOVERY: z.string().default("true"),
  MQTT_DISCOVERY_PREFIX: z.string().default("homeassistant"),
  JARVIS_TRAY: z.string().default("false"),
  JARVIS_TRAY_OPEN: z.string().default(""),
  JARVIS_TRAY_ICON: z.string().default(""),
  JARVIS_HEADLESS: z.string().default("false"),
  JELLYFIN_USER: z.string().default(""),
  SSH_HOST_KEY_POLICY: z.enum(["tofu", "strict", "off"]).default("tofu"),
  DISCORD_USER_ID: z.string().default(""),
  DISCORD_WATCH_CHANNELS: z.string().default(""),
  MAPS_DISTANCE_UNIT: z.enum(["mi", "km"]).default("mi"),
  MAPS_COUNTRY_CODES: z.string().default(""),
  NOMINATIM_URL: z.string().default("https://nominatim.openstreetmap.org"),
  ROUTING_URL: z.string().default("https://routing.openstreetmap.de"),
  ADSB_LOCAL_URL: z.string().default(""),
  AISSTREAM_API_KEY: z.string().default(""),
  DEVICE_CHECK_MINUTES: z.coerce.number().min(0).default(5),
  HA_WATCH_SECONDS: z.coerce.number().min(0).default(30),
  MONITOR_SAMPLE_SECONDS: z.coerce.number().min(0).default(60),
  MONITOR_HISTORY_DAYS: z.coerce.number().min(1).max(365).default(7),
  MONITOR_ALERTS: z.string().default(""),
  AUTH_ACCESS_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  AUTH_REFRESH_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  AUTH_IDLE_DAYS: z.coerce.number().int().min(0).max(365).default(14),
  JARVIS_NETWORK_MODE: z.enum(["local", "lan", "any"]).default("lan"),
  JARVIS_PUBLIC_URL: z.string().default(""),
  TLS_CERT_FILE: z.string().default(""),
  TLS_KEY_FILE: z.string().default(""),
  JARVIS_KEY_STORE: z.enum(["file", "os"]).default("file"),
  AGENT_FILE_MAX_MB: z.coerce.number().int().min(1).max(2048).default(50)
});

/** Every core setting, for the settings editor. */
export const configSchema = schema;

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid Jarvis configuration:");
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

function errorText(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .map((issue) => `${issue.path.join(".") || "value"}: ${issue.message}`)
      .join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}

function json(name: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
}

function aiConfig(data: z.infer<typeof schema>): AiSettings & { maxTools: number; fallbacks: AiSettings[] } {
  const shared = { temperature: data.AI_TEMPERATURE, timeoutMs: data.AI_TIMEOUT_MS };
  // AI_PROVIDER=omniroute reuses the gateway settings that web search uses.
  const omni = data.AI_PROVIDER === "omniroute";
  const omniBase = data.OMNIROUTE_URL ? `${data.OMNIROUTE_URL.replace(/\/+$/, "").replace(/(\/api)?\/v1(\/.*)?$/, "")}/v1` : "";
  const primary = resolveAiSettings(
    {
      provider: data.AI_PROVIDER,
      baseUrl: data.AI_BASE_URL || (omni ? omniBase : ""),
      model: data.AI_MODEL,
      apiKey: data.AI_API_KEY || (omni ? data.OMNIROUTE_API_KEY : ""),
      ...shared,
      contextLength: data.AI_CONTEXT_LENGTH,
      maxTokens: data.AI_MAX_TOKENS,
      embeddingModel: data.AI_EMBEDDING_MODEL,
      headers: json("AI_HEADERS_JSON", data.AI_HEADERS_JSON) as Record<string, string>,
      modelSettings: json("AI_MODEL_SETTINGS_JSON", data.AI_MODEL_SETTINGS_JSON) as AiSettingsInput["modelSettings"],
      requestTemplate: data.AI_CUSTOM_REQUEST_TEMPLATE,
      responsePath: data.AI_CUSTOM_RESPONSE_PATH
    },
    process.env
  );

  const entries = json("AI_FALLBACKS_JSON", data.AI_FALLBACKS_JSON);
  if (!Array.isArray(entries)) throw new Error("AI_FALLBACKS_JSON must be a JSON array");
  const fallbacks = entries.map((entry, index) => {
    try {
      return resolveAiSettings(entry as AiSettingsInput, process.env, {
        ...shared,
        modelSettings: primary.modelSettings
      });
    } catch (error) {
      throw new Error(`AI_FALLBACKS_JSON[${index}]: ${errorText(error)}`);
    }
  });

  return { ...primary, maxTools: data.AI_MAX_TOOLS, fallbacks };
}

let ai: ReturnType<typeof aiConfig>;
try {
  ai = aiConfig(parsed.data);
} catch (error) {
  console.error(`Invalid Jarvis AI configuration: ${errorText(error)}`);
  process.exit(1);
}

function dockerHosts(text: string): Record<string, string> {
  const value = json("DOCKER_HOSTS_JSON", text);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((url) => typeof url !== "string")) {
    throw new Error('DOCKER_HOSTS_JSON must map names to Docker URLs, such as {"nas":"ssh://me@nas"}');
  }
  return value as Record<string, string>;
}

let dockerHostMap: Record<string, string>;
try {
  dockerHostMap = dockerHosts(parsed.data.DOCKER_HOSTS_JSON);
} catch (error) {
  console.error(`Invalid Jarvis configuration: ${errorText(error)}`);
  process.exit(1);
}

const TTS_PROVIDERS = ["piper", "custom", "edge"] as const;
type TtsProviderId = (typeof TTS_PROVIDERS)[number];

function stringMap(name: string, text: string): Record<string, string> {
  const value = json(name, text);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((item) => typeof item !== "string")) {
    throw new Error(`${name} must be a JSON object of strings`);
  }
  return value as Record<string, string>;
}

function ttsSettings(data: z.infer<typeof schema>) {
  const order = [...new Set(data.TTS_ORDER.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean))];
  const unknown = order.filter((item) => !TTS_PROVIDERS.includes(item as TtsProviderId));
  if (unknown.length) throw new Error(`TTS_ORDER has unknown providers: ${unknown.join(", ")}. Use ${TTS_PROVIDERS.join(", ")}`);
  if (data.CUSTOM_TTS_BODY) json("CUSTOM_TTS_BODY", data.CUSTOM_TTS_BODY);
  if (data.QUIET_HOURS && !parseQuietHours(data.QUIET_HOURS)) {
    throw new Error("QUIET_HOURS must look like 22:00-07:00");
  }
  return {
    order: order as TtsProviderId[],
    customApiKey: data.CUSTOM_TTS_API_KEY,
    custom: {
      url: data.CUSTOM_TTS_URL,
      authHeader: data.CUSTOM_TTS_AUTH_HEADER,
      authScheme: data.CUSTOM_TTS_AUTH_SCHEME,
      method: data.CUSTOM_TTS_METHOD,
      bodyTemplate: data.CUSTOM_TTS_BODY,
      voice: data.CUSTOM_TTS_VOICE,
      voiceMap: stringMap("CUSTOM_TTS_VOICE_MAP_JSON", data.CUSTOM_TTS_VOICE_MAP_JSON),
      headers: stringMap("CUSTOM_TTS_HEADERS_JSON", data.CUSTOM_TTS_HEADERS_JSON),
      format: data.CUSTOM_TTS_FORMAT,
      timeoutMs: data.CUSTOM_TTS_TIMEOUT_MS
    }
  };
}

let tts: ReturnType<typeof ttsSettings>;
try {
  tts = ttsSettings(parsed.data);
} catch (error) {
  console.error(`Invalid Jarvis configuration: ${errorText(error)}`);
  process.exit(1);
}

const truthy = (text: string) => ["true", "1", "yes", "on"].includes(text.trim().toLowerCase());

export const config = {
  host: parsed.data.JARVIS_HOST,
  port: parsed.data.JARVIS_PORT,
  assistantName: parsed.data.JARVIS_NAME,
  ai,
  dataDir: parsed.data.JARVIS_DATA_DIR,
  localSatellite: {
    /** auto: run it unless JARVIS_HEADLESS; true: always; false: never. */
    mode: parsed.data.VOICE_SATELLITE_LOCAL,
    python: parsed.data.VOICE_SATELLITE_PYTHON,
    args: parsed.data.VOICE_SATELLITE_ARGS,
    modelsDir: parsed.data.VOICE_SATELLITE_MODELS_DIR
  },
  homeAssistant: {
    url: parsed.data.HOME_ASSISTANT_URL,
    token: parsed.data.HOME_ASSISTANT_TOKEN
  },
  mqtt: {
    url: parsed.data.MQTT_URL,
    username: parsed.data.MQTT_USERNAME,
    password: parsed.data.MQTT_PASSWORD,
    tls: {
      ca: parsed.data.MQTT_CA_FILE || undefined,
      cert: parsed.data.MQTT_CERT_FILE || undefined,
      key: parsed.data.MQTT_KEY_FILE || undefined,
      rejectUnauthorized: !truthy(parsed.data.MQTT_TLS_INSECURE)
    },
    baseTopic: parsed.data.MQTT_BASE_TOPIC.replace(/\/+$/, "") || "jarvis",
    /** Event type prefixes published to MQTT. */
    publishEvents: parsed.data.MQTT_PUBLISH_EVENTS.split(",").map((item) => item.trim()).filter(Boolean),
    homeAssistantDiscovery: truthy(parsed.data.MQTT_HA_DISCOVERY),
    discoveryPrefix: parsed.data.MQTT_DISCOVERY_PREFIX
  },
  searxngUrl: parsed.data.SEARXNG_URL,
  search: {
    /** Tried first; the other configured backend takes over if it fails. */
    provider: parsed.data.SEARCH_PROVIDER,
    /** A no-key backend tried last, when the others fail or are not set up. */
    fallback: parsed.data.SEARCH_FALLBACK,
    omniroute: {
      url: parsed.data.OMNIROUTE_URL,
      apiKey: parsed.data.OMNIROUTE_API_KEY,
      provider: parsed.data.OMNIROUTE_SEARCH_PROVIDER
    }
  },
  spotifyAccessToken: parsed.data.SPOTIFY_ACCESS_TOKEN,
  spotifyClientId: parsed.data.SPOTIFY_CLIENT_ID,
  oauthRelayUrl: parsed.data.OAUTH_RELAY_URL.replace(/\/+$/, ""),
  obs: { url: parsed.data.OBS_WEBSOCKET_URL, password: parsed.data.OBS_WEBSOCKET_PASSWORD },
  filesRoot: parsed.data.JARVIS_FILES_ROOT,
  piper: {
    bin: parsed.data.PIPER_BIN,
    model: parsed.data.PIPER_MODEL
  },
  dev: {
    roots: parsed.data.DEV_PROJECT_ROOTS.split(/[;,]/).map((r) => r.trim()).filter(Boolean)
  },
  hardware: { sensorsUrl: parsed.data.HARDWARE_SENSORS_URL },
  games: { dir: parsed.data.GAMES_DIR },
  vrchat: { contact: parsed.data.VRCHAT_CONTACT, remindMinutes: parsed.data.VRCHAT_EVENT_REMIND_MINUTES },
  browser: {
    executablePath: parsed.data.BROWSER_EXECUTABLE_PATH,
    channel: parsed.data.BROWSER_CHANNEL,
    headless: parsed.data.BROWSER_HEADLESS.toLowerCase() === "true",
    mode: parsed.data.BROWSER_MODE,
    searchUrl: parsed.data.BROWSER_SEARCH_URL,
    engine: parsed.data.BROWSER_ENGINE,
    /** Persistent profile under data/browser-profiles. Empty keeps nothing between runs. */
    profile: parsed.data.BROWSER_PROFILE
  },
  googleAccessToken: parsed.data.GOOGLE_ACCESS_TOKEN,
  googleClientId: parsed.data.GOOGLE_CLIENT_ID,
  googleClientSecret: parsed.data.GOOGLE_CLIENT_SECRET,
  discordBotToken: parsed.data.DISCORD_BOT_TOKEN,
  githubToken: parsed.data.GITHUB_TOKEN,
  pairingCode: parsed.data.JARVIS_PAIRING_CODE,
  agentHeartbeatSeconds: parsed.data.AGENT_HEARTBEAT_SECONDS,
  jellyfin: {
    url: parsed.data.JELLYFIN_URL,
    apiKey: parsed.data.JELLYFIN_API_KEY,
    /** The user profile Jarvis acts as, by name; empty for the first admin. */
    user: parsed.data.JELLYFIN_USER
  },
  plex: {
    url: parsed.data.PLEX_URL,
    token: parsed.data.PLEX_TOKEN
  },
  kodi: {
    url: parsed.data.KODI_URL,
    username: parsed.data.KODI_USERNAME,
    password: parsed.data.KODI_PASSWORD
  },
  localMusicDir: parsed.data.LOCAL_MUSIC_DIR,
  sshHostsJson: parsed.data.SSH_HOSTS_JSON,
  edgeTts: {
    bin: parsed.data.EDGE_TTS_BIN,
    voice: parsed.data.EDGE_TTS_VOICE,
    rate: parsed.data.EDGE_TTS_RATE,
    pitch: parsed.data.EDGE_TTS_PITCH,
    /** Used when the chosen voice fails. */
    fallbackVoice: parsed.data.EDGE_TTS_FALLBACK_VOICE
  },
  /** Text-to-speech providers in the order they are tried, and the custom TTS API. */
  tts,
  apiToken: parsed.data.JARVIS_API_TOKEN,
  secretKey: parsed.data.JARVIS_SECRET_KEY,
  adbBin: parsed.data.ADB_BIN,
  hue: {
    url: parsed.data.HUE_BRIDGE_URL,
    username: parsed.data.HUE_USERNAME
  },
  shellyDevicesJson: parsed.data.SHELLY_DEVICES_JSON,
  tasmotaDevicesJson: parsed.data.TASMOTA_DEVICES_JSON,
  pluginsDir: parsed.data.JARVIS_PLUGINS_DIR,
  /** Integration ids to replace with in-memory stand-ins, or "all". */
  mockIntegrations: parsed.data.JARVIS_MOCK_INTEGRATIONS.split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean),
  integrationHealthMs: parsed.data.INTEGRATION_HEALTH_SECONDS * 1000,
  media: {
    /** auto tries mpv, then ffplay. */
    player: parsed.data.MEDIA_PLAYER,
    /** Album art for other apps' music, looked up on Deezer and iTunes by title and artist. */
    nowPlayingArtwork: parsed.data.MEDIA_NOW_PLAYING_ARTWORK.toLowerCase() !== "false",
    defaultZones: parsed.data.MEDIA_DEFAULT_ZONES.split(",").map((zone) => zone.trim()).filter(Boolean)
  },
  githubCloneDir: parsed.data.GITHUB_CLONE_DIR,
  dockerHosts: dockerHostMap,
  /** Such as en-CA. Empty uses the computer's locale. */
  newsLocale: parsed.data.NEWS_LOCALE || Intl.DateTimeFormat().resolvedOptions().locale || "en-US",
  desktopNotifications: parsed.data.DESKTOP_NOTIFICATIONS,
  notifications: {
    quietHours: parseQuietHours(parsed.data.QUIET_HOURS),
    readAloud: parsed.data.NOTIFY_READ_ALOUD
  } as NotificationPolicy,
  tray: parsed.data.JARVIS_TRAY.toLowerCase() === "true",
  trayOpen: parsed.data.JARVIS_TRAY_OPEN,
  trayIcon: parsed.data.JARVIS_TRAY_ICON || defaultTrayIcon(),
  /** No desktop: no tray icon, no desktop notifications, browser windows hidden. */
  headless: truthy(parsed.data.JARVIS_HEADLESS),
  sshHostKeyPolicy: parsed.data.SSH_HOST_KEY_POLICY,
  discord: {
    userId: parsed.data.DISCORD_USER_ID,
    watchChannels: parsed.data.DISCORD_WATCH_CHANNELS.split(",").map((item) => item.trim()).filter(Boolean)
  },
  maps: {
    unit: parsed.data.MAPS_DISTANCE_UNIT,
    countryCodes: parsed.data.MAPS_COUNTRY_CODES,
    nominatimUrl: parsed.data.NOMINATIM_URL,
    routingUrl: parsed.data.ROUTING_URL
  },
  world: {
    adsbLocalUrl: parsed.data.ADSB_LOCAL_URL || undefined,
    aisApiKey: parsed.data.AISSTREAM_API_KEY || undefined
  },
  devices: { checkMinutes: parsed.data.DEVICE_CHECK_MINUTES, agentFileMaxMb: parsed.data.AGENT_FILE_MAX_MB },
  homeAssistantWatchSeconds: parsed.data.HA_WATCH_SECONDS,
  monitor: {
    sampleSeconds: parsed.data.MONITOR_SAMPLE_SECONDS,
    historyDays: parsed.data.MONITOR_HISTORY_DAYS,
    alerts: parsed.data.MONITOR_ALERTS
  },
  auth: {
    accessMinutes: parsed.data.AUTH_ACCESS_MINUTES,
    refreshDays: parsed.data.AUTH_REFRESH_DAYS,
    idleDays: parsed.data.AUTH_IDLE_DAYS
  },
  /** Who may connect: this computer only, the local network, or anyone. */
  networkMode: parsed.data.JARVIS_NETWORK_MODE,
  publicUrl: parsed.data.JARVIS_PUBLIC_URL,
  tls: { certFile: parsed.data.TLS_CERT_FILE, keyFile: parsed.data.TLS_KEY_FILE },
  keyStore: parsed.data.JARVIS_KEY_STORE
} as const;
