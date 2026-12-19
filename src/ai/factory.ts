import { config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { CustomHttpProvider } from "./custom-http.js";
import { FallbackProvider } from "./fallback.js";
import { OllamaProvider } from "./ollama.js";
import { OpenAiCompatibleProvider } from "./openai-compatible.js";
import type { AiSettings } from "./settings.js";
import type { AiProvider } from "./types.js";

export function createProvider(settings: AiSettings): AiProvider {
  switch (settings.protocol) {
    case "ollama":
      return new OllamaProvider(settings);
    case "anthropic":
      return new AnthropicProvider(settings);
    case "custom":
      return new CustomHttpProvider(settings);
    default:
      return new OpenAiCompatibleProvider(settings);
  }
}

/** The configured provider, wrapped in fallback routing when AI_FALLBACKS_JSON lists more. */
export function createAiProvider(
  ai: AiSettings & { fallbacks: AiSettings[] } = config.ai,
): AiProvider {
  const chain = [ai, ...ai.fallbacks].map(createProvider);
  return chain.length === 1 ? chain[0] : new FallbackProvider(chain);
}
