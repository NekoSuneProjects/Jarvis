import { config } from "../config.js";
import { fetchWithRetry } from "../utils/http.js";
import { settingsFor, type AiSettings } from "./settings.js";
import type {
  AiModelInfo,
  AiProvider,
  AiProviderInfo,
  AiToolCall,
  ChatMessage,
  ChatRequest,
  ChatResponse,
} from "./types.js";
import {
  newToolCallId,
  parseArguments,
  readLines,
  requestError,
  toolNameMap,
  wireName,
  withSystemPrompt,
} from "./wire.js";

type WireToolCall = {
  id?: string;
  index?: number;
  function?: {
    name?: string;
    arguments?: string;
  };
};

type CompletionResponse = {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: WireToolCall[];
    };
  }>;
};

type CompletionChunk = {
  model?: string;
  error?: { message?: string };
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: WireToolCall[];
    };
  }>;
};

export const DEFAULT_TEMPERATURE = 0.7;

/** Any server with OpenAI's /chat/completions API: OpenAI, Groq, Gemini, OpenRouter, LM Studio, llama.cpp. */
export class OpenAiCompatibleProvider implements AiProvider {
  public readonly id: string;
  public readonly info: AiProviderInfo;
  private discoveredModel?: string;

  constructor(protected readonly settings: AiSettings = config.ai) {
    this.id = settings.provider;
    this.info = {
      kind: settings.provider,
      label: settings.label,
      baseUrl: settings.baseUrl,
      model: settings.model,
    };
  }

  protected headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };

    if (this.settings.apiKey) {
      headers.authorization = `Bearer ${this.settings.apiKey}`;
    }

    return { ...headers, ...this.settings.headers };
  }

  /** The requested model, else the configured one, else the first one the server lists. */
  protected async modelFor(requested?: string): Promise<string> {
    if (requested) return requested;
    if (this.settings.model) return this.settings.model;
    if (!this.discoveredModel) {
      const models = await this.models();
      if (models.length === 0) {
        throw new Error(
          `No AI_MODEL is set and ${this.settings.label} lists no models`,
        );
      }
      this.discoveredModel = models[0].id;
    }
    return this.discoveredModel;
  }

  private wireMessage(message: ChatMessage) {
    if (message.role === "tool") {
      return {
        role: "tool",
        content: message.content,
        tool_call_id: message.toolCallId,
      };
    }

    if (message.role === "assistant" && message.toolCalls?.length) {
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: wireName(call.name),
            arguments: JSON.stringify(call.arguments),
          },
        })),
      };
    }

    return {
      role: message.role,
      content: message.content,
    };
  }

  private async requestBody(request: ChatRequest, stream: boolean) {
    const model = await this.modelFor(request.model);
    const options = settingsFor(this.settings, model);

    return {
      model,
      messages: withSystemPrompt(request.messages, options.systemPrompt).map(
        (message) => this.wireMessage(message),
      ),
      temperature:
        request.temperature ?? options.temperature ?? DEFAULT_TEMPERATURE,
      ...(options.topP !== undefined ? { top_p: options.topP } : {}),
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      stream,
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: "function",
              function: {
                name: wireName(tool.name),
                description: tool.description,
                parameters: tool.parameters,
              },
            })),
            tool_choice: "auto",
          }
        : {}),
    };
  }

  private post(path: string, body: unknown) {
    return fetchWithRetry(`${this.settings.baseUrl}${path}`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(this.settings.timeoutMs),
      body: JSON.stringify(body),
    });
  }

  private result(
    request: ChatRequest,
    model: string,
    content: string,
    calls: WireToolCall[],
  ): ChatResponse {
    const toolNames = toolNameMap(request.tools);
    const toolCalls: AiToolCall[] = calls
      .filter((call) => call.function?.name)
      .map((call) => ({
        id: call.id || newToolCallId(),
        name: toolNames.get(call.function!.name!) ?? call.function!.name!,
        arguments: parseArguments(call.function?.arguments),
      }));

    const text = content.trim();
    if (!text && toolCalls.length === 0) {
      throw new Error("AI provider returned an empty response");
    }

    return { content: text, model, provider: this.id, toolCalls };
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const body = await this.requestBody(request, false);
    const response = await this.post("/chat/completions", body);

    if (!response.ok) {
      throw await requestError(response, "AI request");
    }

    const data = (await response.json()) as CompletionResponse;
    const message = data.choices?.[0]?.message;
    return this.result(
      request,
      data.model ?? body.model,
      message?.content ?? "",
      message?.tool_calls ?? [],
    );
  }

  async chatStream(
    request: ChatRequest,
    onDelta: (text: string) => void,
  ): Promise<ChatResponse> {
    const body = await this.requestBody(request, true);
    const response = await this.post("/chat/completions", body);

    if (!response.ok) {
      throw await requestError(response, "AI request");
    }

    let model = body.model;
    let content = "";
    const calls: Array<{ id: string; name: string; args: string }> = [];

    for await (const line of readLines(response)) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") break;

      let chunk: CompletionChunk;
      try {
        chunk = JSON.parse(payload) as CompletionChunk;
      } catch {
        continue;
      }
      if (chunk.error) {
        throw new Error(
          `AI stream failed: ${chunk.error.message ?? "unknown error"}`,
        );
      }
      if (chunk.model) model = chunk.model;

      const delta = chunk.choices?.[0]?.delta;
      if (delta?.content) {
        content += delta.content;
        onDelta(delta.content);
      }
      for (const call of delta?.tool_calls ?? []) {
        // Most servers send an index; some send each call whole without one.
        const index =
          call.index ??
          (call.id ? calls.length : Math.max(0, calls.length - 1));
        const slot = (calls[index] ??= { id: "", name: "", args: "" });
        if (call.id) slot.id = call.id;
        if (call.function?.name) slot.name = call.function.name;
        if (call.function?.arguments) slot.args += call.function.arguments;
      }
    }

    return this.result(
      request,
      model,
      content,
      calls.filter(Boolean).map((call) => ({
        id: call.id,
        function: { name: call.name, arguments: call.args },
      })),
    );
  }

  async models(): Promise<AiModelInfo[]> {
    const response = await fetchWithRetry(`${this.settings.baseUrl}/models`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error(`AI model discovery failed (HTTP ${response.status})`);
    }

    const data = (await response.json()) as {
      data?: Array<{ id?: string; owned_by?: string; created?: number }>;
    };

    return (data.data ?? [])
      .filter((model) => Boolean(model.id))
      .map((model) => ({
        id: model.id!,
        ownedBy: model.owned_by,
        created: model.created,
      }));
  }

  async embeddings(input: string | string[], model?: string) {
    const chosen =
      model || this.settings.embeddingModel || (await this.modelFor());
    const response = await this.post("/embeddings", { model: chosen, input });

    if (!response.ok) {
      throw await requestError(response, "AI embeddings");
    }

    const data = (await response.json()) as {
      model?: string;
      data?: Array<{ embedding?: number[]; index?: number }>;
    };

    const rows = [...(data.data ?? [])].sort(
      (a, b) => (a.index ?? 0) - (b.index ?? 0),
    );

    return {
      model: data.model ?? chosen,
      embeddings: rows.map((row) => row.embedding ?? []),
      provider: this.id,
    };
  }

  async vision(
    prompt: string,
    images: Array<{ mimeType: string; base64: string }>,
    model?: string,
  ): Promise<ChatResponse> {
    const chosen = await this.modelFor(model);
    const response = await this.post("/chat/completions", {
      model: chosen,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...images.map((image) => ({
              type: "image_url",
              image_url: {
                url: `data:${image.mimeType};base64,${image.base64}`,
              },
            })),
          ],
        },
      ],
      stream: false,
    });

    if (!response.ok) {
      throw await requestError(response, "AI vision request");
    }

    const data = (await response.json()) as CompletionResponse;
    const content = data.choices?.[0]?.message?.content?.trim() ?? "";
    if (!content)
      throw new Error("AI provider returned an empty vision response");

    return {
      content,
      model: data.model ?? chosen,
      provider: this.id,
      toolCalls: [],
    };
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    try {
      const response = await fetchWithRetry(`${this.settings.baseUrl}/models`, {
        headers: this.headers(),
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        return { ok: false, detail: `HTTP ${response.status}` };
      }

      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
