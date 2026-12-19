import { settingsFor, type AiSettings } from "./settings.js";
import type {
  AiProvider,
  AiProviderInfo,
  ChatMessage,
  ChatRequest,
  ChatResponse,
} from "./types.js";
import { requestError, withSystemPrompt } from "./wire.js";

const DEFAULT_TEMPLATE = '{"model":"{{model}}","prompt":"{{conversation}}"}';
const COMMON_PATHS = [
  "response",
  "content",
  "text",
  "output",
  "reply",
  "message.content",
  "choices.0.message.content",
  "choices.0.text",
];

function lookup(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || current === undefined) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

/**
 * Any HTTP endpoint that takes a prompt and returns text. AI_CUSTOM_REQUEST_TEMPLATE is a
 * JSON body: a string that is exactly "{{messages}}" becomes the message array, and
 * {{model}}, {{prompt}}, {{system}}, {{conversation}} and {{temperature}} are filled in
 * anywhere. AI_CUSTOM_RESPONSE_PATH (e.g. "data.0.text") picks the reply out of the response.
 * It cannot call tools.
 */
export class CustomHttpProvider implements AiProvider {
  public readonly id: string;
  public readonly info: AiProviderInfo;

  constructor(private readonly settings: AiSettings) {
    this.id = settings.provider;
    this.info = {
      kind: settings.provider,
      label: settings.label,
      baseUrl: settings.baseUrl,
      model: settings.model,
    };
  }

  private headers() {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.settings.apiKey)
      headers.authorization = `Bearer ${this.settings.apiKey}`;
    return { ...headers, ...this.settings.headers };
  }

  /** Builds the request body from the template. */
  body(request: ChatRequest): unknown {
    const model = request.model ?? this.settings.model;
    const options = settingsFor(this.settings, model);
    const messages = withSystemPrompt(
      request.messages,
      options.systemPrompt,
    ).filter((message: ChatMessage) => message.role !== "tool");
    const values: Record<string, string> = {
      model,
      prompt:
        [...messages].reverse().find((message) => message.role === "user")
          ?.content ?? "",
      system: messages
        .filter((message) => message.role === "system")
        .map((message) => message.content)
        .join("\n\n"),
      conversation: messages
        .map((message) => `${message.role}: ${message.content}`)
        .join("\n\n"),
      temperature: String(request.temperature ?? options.temperature ?? 0.7),
    };

    const fill = (node: unknown): unknown => {
      if (typeof node === "string") {
        if (node === "{{messages}}") {
          return messages.map((message) => ({
            role: message.role,
            content: message.content,
          }));
        }
        if (node === "{{temperature}}") return Number(values.temperature);
        return node.replace(
          /\{\{(\w+)\}\}/g,
          (match, key: string) => values[key] ?? match,
        );
      }
      if (Array.isArray(node)) return node.map(fill);
      if (node && typeof node === "object") {
        return Object.fromEntries(
          Object.entries(node).map(([key, value]) => [key, fill(value)]),
        );
      }
      return node;
    };

    return fill(
      JSON.parse(this.settings.custom.requestTemplate || DEFAULT_TEMPLATE),
    );
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const response = await fetch(this.settings.baseUrl, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(this.settings.timeoutMs),
      body: JSON.stringify(this.body(request)),
    });
    if (!response.ok) throw await requestError(response, "Custom AI request");

    const raw = await response.text();
    let data: unknown = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      // A plain-text reply is used as is.
    }

    const paths = this.settings.custom.responsePath
      ? [this.settings.custom.responsePath]
      : COMMON_PATHS;
    const found =
      typeof data === "string"
        ? data
        : paths
            .map((path) => lookup(data, path))
            .find((value) => typeof value === "string");
    const content = typeof found === "string" ? found.trim() : "";
    if (!content) {
      throw new Error(
        `Custom AI response had no text at ${paths.join(", ")}. Set AI_CUSTOM_RESPONSE_PATH.`,
      );
    }

    return {
      content,
      model: request.model ?? this.settings.model,
      provider: this.id,
      toolCalls: [],
    };
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    try {
      const response = await fetch(this.settings.baseUrl, {
        method: "HEAD",
        headers: this.headers(),
        signal: AbortSignal.timeout(5000),
      });
      // Any answer short of a server error means the endpoint is reachable.
      return response.status < 500
        ? { ok: true }
        : { ok: false, detail: `HTTP ${response.status}` };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
