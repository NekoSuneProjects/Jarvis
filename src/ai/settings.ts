import { z } from "zod";

export const AI_PROVIDERS = [
  "ollama",
  "openai-compatible",
  "openai",
  "anthropic",
  "gemini",
  "groq",
  "openrouter",
  "omniroute",
  "lmstudio",
  "llamacpp",
  "custom-http",
] as const;

export type AiProviderKind = (typeof AI_PROVIDERS)[number];

/** Which wire format a provider speaks. */
export type AiProtocol = "openai" | "ollama" | "anthropic" | "custom";

export interface AiPreset {
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  /** Empty means "use the first model the server lists". */
  model: string;
  /** Cloud services list many unrelated models, so AI_MODEL must be set for them. */
  requiresModel?: boolean;
  requiresApiKey?: boolean;
  headers?: Record<string, string>;
}

export const AI_PRESETS: Record<AiProviderKind, AiPreset> = {
  ollama: {
    label: "Ollama",
    protocol: "ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:3b",
  },
  "openai-compatible": {
    label: "OpenAI-compatible",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:3b",
  },
  openai: {
    label: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "",
    requiresModel: true,
    requiresApiKey: true,
  },
  anthropic: {
    label: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    model: "claude-opus-5-5",
  },
  gemini: {
    label: "Google Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "",
    requiresModel: true,
    requiresApiKey: true,
  },
  groq: {
    label: "Groq",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "",
    requiresModel: true,
    requiresApiKey: true,
  },
  openrouter: {
    label: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openrouter/auto",
    requiresApiKey: true,
    headers: { "X-Title": "NekoSune Jarvis" },
  },
  omniroute: {
    label: "OmniRoute",
    protocol: "openai",
    // Filled in from OMNIROUTE_URL when AI_BASE_URL is empty.
    baseUrl: "",
    model: "",
    requiresModel: true,
    requiresApiKey: true,
  },
  lmstudio: {
    label: "LM Studio",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "",
  },
  llamacpp: {
    label: "llama.cpp server",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "",
  },
  "custom-http": {
    label: "Custom HTTP",
    protocol: "custom",
    baseUrl: "",
    model: "",
  },
};

export const modelSettingsSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    /** Context window in tokens. Ollama applies it as num_ctx. */
    contextLength: z.number().int().positive().optional(),
    maxTokens: z.number().int().positive().optional(),
    /** Added to the system prompt when this model is used. */
    systemPrompt: z.string().optional(),
    /** Anthropic output effort. */
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
    /** Ollama keep_alive, e.g. "10m" or -1. */
    keepAlive: z.union([z.string(), z.number()]).optional(),
  })
  .strict();

export type ModelSettings = z.infer<typeof modelSettingsSchema>;

export interface AiSettings {
  provider: AiProviderKind;
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Undefined unless set, so providers that reject sampling settings can leave it out. */
  temperature?: number;
  timeoutMs: number;
  contextLength?: number;
  maxTokens?: number;
  embeddingModel: string;
  headers: Record<string, string>;
  modelSettings: Record<string, ModelSettings>;
  custom: {
    requestTemplate: string;
    responsePath: string;
  };
}

const inputSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
  /** Name of an environment variable that holds the key, so keys stay out of JSON. */
  apiKeyEnv: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  timeoutMs: z.number().int().positive().optional(),
  contextLength: z.number().int().min(0).optional(),
  maxTokens: z.number().int().min(0).optional(),
  embeddingModel: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  modelSettings: z.record(z.string(), modelSettingsSchema).optional(),
  requestTemplate: z.string().optional(),
  responsePath: z.string().optional(),
});

export type AiSettingsInput = z.input<typeof inputSchema>;

/** Fills in a provider's preset and checks that what it needs is there. */
export function resolveAiSettings(
  input: AiSettingsInput,
  env: Record<string, string | undefined> = {},
  defaults: Partial<AiSettingsInput> = {},
): AiSettings {
  const parsed = inputSchema.parse({ ...defaults, ...input });
  const preset = AI_PRESETS[parsed.provider];
  const baseUrl = (parsed.baseUrl || preset.baseUrl).replace(/\/+$/, "");
  const model = parsed.model || preset.model;
  const apiKey =
    parsed.apiKey || (parsed.apiKeyEnv ? (env[parsed.apiKeyEnv] ?? "") : "");
  const name = `${preset.label} (${parsed.provider})`;

  if (!baseUrl) {
    throw new Error(`${name} needs a base URL`);
  }
  try {
    new URL(baseUrl);
  } catch {
    throw new Error(`${name} base URL is not a valid URL: ${baseUrl}`);
  }
  if (preset.requiresModel && !model) {
    throw new Error(`${name} needs a model name (AI_MODEL)`);
  }
  if (preset.requiresApiKey && !apiKey) {
    throw new Error(`${name} needs an API key (AI_API_KEY)`);
  }
  if (parsed.requestTemplate) {
    try {
      JSON.parse(parsed.requestTemplate);
    } catch {
      throw new Error(`${name} request template is not valid JSON`);
    }
  }

  return {
    provider: parsed.provider,
    label: preset.label,
    protocol: preset.protocol,
    baseUrl,
    model,
    apiKey,
    temperature: parsed.temperature,
    timeoutMs: parsed.timeoutMs ?? 60000,
    contextLength: parsed.contextLength || undefined,
    maxTokens: parsed.maxTokens || undefined,
    embeddingModel: parsed.embeddingModel ?? "",
    headers: { ...preset.headers, ...parsed.headers },
    modelSettings: parsed.modelSettings ?? {},
    custom: {
      requestTemplate: parsed.requestTemplate ?? "",
      responsePath: parsed.responsePath ?? "",
    },
  };
}

/** The settings entry for a model: an exact name, else the longest matching "prefix*" key. */
export function modelEntry(settings: AiSettings, model: string): ModelSettings {
  const table = settings.modelSettings;
  if (table[model]) return table[model];
  const key = Object.keys(table)
    .filter(
      (candidate) =>
        candidate.endsWith("*") && model.startsWith(candidate.slice(0, -1)),
    )
    .sort((a, b) => b.length - a.length)[0];
  return key ? table[key] : {};
}

/** Per-model settings merged over the provider-wide ones. */
export function settingsFor(
  settings: AiSettings,
  model: string,
): ModelSettings {
  const entry = modelEntry(settings, model);
  return {
    ...entry,
    temperature: entry.temperature ?? settings.temperature,
    contextLength: entry.contextLength ?? settings.contextLength,
    maxTokens: entry.maxTokens ?? settings.maxTokens,
  };
}
