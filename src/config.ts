import "dotenv/config";
import { z } from "zod";
import {
  AI_PROVIDERS,
  resolveAiSettings,
  type AiSettings,
  type AiSettingsInput,
} from "./ai/settings.js";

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
    z.coerce.number().min(0).max(2).optional(),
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
  JARVIS_LOG_LEVEL: z
    .enum(["trace", "debug", "info", "warn", "error", "fatal"])
    .default("info"),
  JARVIS_LOG_FILE: z.string().default("./data/logs/jarvis.log"),
  JARVIS_LOG_MAX_BYTES: z.coerce.number().int().positive().default(5242880),
  JARVIS_TLS_CERT: z.string().default(""),
  JARVIS_TLS_KEY: z.string().default(""),
  JARVIS_LOCAL_ONLY: z.string().default("true"),
  JARVIS_LAN_ONLY: z.string().default("true"),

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
  JARVIS_FILES_ROOT: z.string().default("./workspace"),

  PIPER_BIN: z.string().default("piper"),
  PIPER_VOICE: z
    .enum(["en_GB-jarvis-medium", "en_GB-jarvis-high"])
    .default("en_GB-jarvis-medium"),

  BROWSER_EXECUTABLE_PATH: z.string().default(""),
  BROWSER_CHANNEL: z.string().default("chrome"),
  BROWSER_HEADLESS: z.string().default("false"),
  BROWSER_ENGINE: z.enum(["chromium", "firefox"]).default("chromium"),
  BROWSER_PROFILE_DIR: z.string().default("./data/browser-profile"),
  BROWSER_MAX_ACTIONS_PER_MINUTE: z.coerce
    .number()
    .int()
    .min(5)
    .max(1000)
    .default(120),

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

  CUSTOM_TTS_URL: z.string().default(""),
  CUSTOM_TTS_API_KEY: z.string().default(""),
  CUSTOM_TTS_FORMAT: z.string().default("wav"),
  CUSTOM_TTS_VOICE_MAP_JSON: z.string().default("{}"),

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
  MEDIA_DEFAULT_ZONES: z.string().default("core"),
  GITHUB_CLONE_DIR: z.string().default(""),
  DOCKER_HOSTS_JSON: z.string().default("{}"),
  NEWS_LOCALE: z.string().default(""),
  DESKTOP_NOTIFICATIONS: z.enum(["off", "high", "all"]).default("high"),
  JARVIS_TRAY: z.string().default("false"),
  JARVIS_TRAY_OPEN: z.string().default(""),
  JARVIS_TRAY_ICON: z.string().default(""),
});

const parsed = schema.safeParse(process.env);

const AI_DEFAULT_URLS: Record<string, string> = {
  ollama: "http://127.0.0.1:11434/v1",
  "openai-compatible": "http://127.0.0.1:11434/v1",
  groq: "https://api.groq.com/openai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  "lm-studio": "http://127.0.0.1:1234/v1",
  "llama.cpp": "http://127.0.0.1:8080/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  "custom-http": "http://127.0.0.1:8080/v1",
};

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

function aiConfig(
  data: z.infer<typeof schema>,
): AiSettings & { maxTools: number; fallbacks: AiSettings[] } {
  const shared = {
    temperature: data.AI_TEMPERATURE,
    timeoutMs: data.AI_TIMEOUT_MS,
  };
  // AI_PROVIDER=omniroute reuses the gateway settings that web search uses.
  const omni = data.AI_PROVIDER === "omniroute";
  const omniBase = data.OMNIROUTE_URL
    ? `${data.OMNIROUTE_URL.replace(/\/+$/, "").replace(/(\/api)?\/v1(\/.*)?$/, "")}/v1`
    : "";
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
      headers: json("AI_HEADERS_JSON", data.AI_HEADERS_JSON) as Record<
        string,
        string
      >,
      modelSettings: json(
        "AI_MODEL_SETTINGS_JSON",
        data.AI_MODEL_SETTINGS_JSON,
      ) as AiSettingsInput["modelSettings"],
      requestTemplate: data.AI_CUSTOM_REQUEST_TEMPLATE,
      responsePath: data.AI_CUSTOM_RESPONSE_PATH,
    },
    process.env,
  );

  const entries = json("AI_FALLBACKS_JSON", data.AI_FALLBACKS_JSON);
  if (!Array.isArray(entries))
    throw new Error("AI_FALLBACKS_JSON must be a JSON array");
  const fallbacks = entries.map((entry, index) => {
    try {
      return resolveAiSettings(entry as AiSettingsInput, process.env, {
        ...shared,
        modelSettings: primary.modelSettings,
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
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.values(value).some((url) => typeof url !== "string")
  ) {
    throw new Error(
      'DOCKER_HOSTS_JSON must map names to Docker URLs, such as {"nas":"ssh://me@nas"}',
    );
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

export const config = {
  host:
    parsed.data.JARVIS_LOCAL_ONLY.toLowerCase() !== "false"
      ? "127.0.0.1"
      : parsed.data.JARVIS_HOST,
  port: parsed.data.JARVIS_PORT,
  assistantName: parsed.data.JARVIS_NAME,
  ai,
  dataDir: parsed.data.JARVIS_DATA_DIR,
  logging: {
    level: parsed.data.JARVIS_LOG_LEVEL,
    file: parsed.data.JARVIS_LOG_FILE,
    maxBytes: parsed.data.JARVIS_LOG_MAX_BYTES,
  },
  tls: {
    cert: parsed.data.JARVIS_TLS_CERT,
    key: parsed.data.JARVIS_TLS_KEY,
  },
  localOnly: parsed.data.JARVIS_LOCAL_ONLY.toLowerCase() !== "false",
  lanOnly: parsed.data.JARVIS_LAN_ONLY.toLowerCase() !== "false",
  homeAssistant: {
    url: parsed.data.HOME_ASSISTANT_URL,
    token: parsed.data.HOME_ASSISTANT_TOKEN,
  },
  mqtt: {
    url: parsed.data.MQTT_URL,
    username: parsed.data.MQTT_USERNAME,
    password: parsed.data.MQTT_PASSWORD,
  },
  searxngUrl: parsed.data.SEARXNG_URL,
  search: {
    /** Tried first; the other configured backend takes over if it fails. */
    provider: parsed.data.SEARCH_PROVIDER,
    omniroute: {
      url: parsed.data.OMNIROUTE_URL,
      apiKey: parsed.data.OMNIROUTE_API_KEY,
      provider: parsed.data.OMNIROUTE_SEARCH_PROVIDER,
    },
  },
  spotifyAccessToken: parsed.data.SPOTIFY_ACCESS_TOKEN,
  spotifyClientId: parsed.data.SPOTIFY_CLIENT_ID,
  filesRoot: parsed.data.JARVIS_FILES_ROOT,
  piper: {
    bin: parsed.data.PIPER_BIN,
    voice: parsed.data.PIPER_VOICE,
  },
  browser: {
    executablePath: parsed.data.BROWSER_EXECUTABLE_PATH,
    channel: parsed.data.BROWSER_CHANNEL,
    headless: parsed.data.BROWSER_HEADLESS.toLowerCase() === "true",
    engine: parsed.data.BROWSER_ENGINE,
    profileDir: parsed.data.BROWSER_PROFILE_DIR,
    maxActionsPerMinute: parsed.data.BROWSER_MAX_ACTIONS_PER_MINUTE,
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
  },
  plex: {
    url: parsed.data.PLEX_URL,
    token: parsed.data.PLEX_TOKEN,
  },
  kodi: {
    url: parsed.data.KODI_URL,
    username: parsed.data.KODI_USERNAME,
    password: parsed.data.KODI_PASSWORD,
  },
  localMusicDir: parsed.data.LOCAL_MUSIC_DIR,
  sshHostsJson: parsed.data.SSH_HOSTS_JSON,
  edgeTts: {
    bin: parsed.data.EDGE_TTS_BIN,
    voice: parsed.data.EDGE_TTS_VOICE,
    rate: parsed.data.EDGE_TTS_RATE,
    pitch: parsed.data.EDGE_TTS_PITCH,
  },
  customTts: {
    url: parsed.data.CUSTOM_TTS_URL,
    apiKey: parsed.data.CUSTOM_TTS_API_KEY,
    format: parsed.data.CUSTOM_TTS_FORMAT,
    voiceMapJson: parsed.data.CUSTOM_TTS_VOICE_MAP_JSON,
  },
  apiToken: parsed.data.JARVIS_API_TOKEN,
  secretKey: parsed.data.JARVIS_SECRET_KEY,
  adbBin: parsed.data.ADB_BIN,
  hue: {
    url: parsed.data.HUE_BRIDGE_URL,
    username: parsed.data.HUE_USERNAME,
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
    defaultZones: parsed.data.MEDIA_DEFAULT_ZONES.split(",")
      .map((zone) => zone.trim())
      .filter(Boolean),
  },
  githubCloneDir: parsed.data.GITHUB_CLONE_DIR,
  dockerHosts: dockerHostMap,
  /** Such as en-CA. Empty uses the computer's locale. */
  newsLocale:
    parsed.data.NEWS_LOCALE ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    "en-US",
  desktopNotifications: parsed.data.DESKTOP_NOTIFICATIONS,
  tray: parsed.data.JARVIS_TRAY.toLowerCase() === "true",
  trayOpen: parsed.data.JARVIS_TRAY_OPEN,
  trayIcon: parsed.data.JARVIS_TRAY_ICON,
} as const;
