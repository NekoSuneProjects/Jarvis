import {
  OpenAiCompatibleProvider,
  DEFAULT_TEMPERATURE,
} from "./openai-compatible.js";
import { settingsFor } from "./settings.js";
import type { AiToolCall, ChatRequest, ChatResponse } from "./types.js";
import {
  newToolCallId,
  parseArguments,
  readLines,
  requestError,
  toolNameMap,
  wireName,
  withSystemPrompt,
} from "./wire.js";

type OllamaToolCall = {
  id?: string;
  function?: { name?: string; arguments?: unknown };
};

type OllamaChunk = {
  model?: string;
  error?: string;
  done?: boolean;
  message?: {
    content?: string;
    tool_calls?: OllamaToolCall[];
  };
};

/**
 * Chats through Ollama's own /api/chat, the only Ollama endpoint that accepts a context
 * length (num_ctx) and other model options. Models, embeddings and vision use its /v1 API.
 */
export class OllamaProvider extends OpenAiCompatibleProvider {
  private get nativeBase() {
    return this.settings.baseUrl.replace(/\/v1$/, "");
  }

  private async nativeBody(request: ChatRequest, stream: boolean) {
    const model = await this.modelFor(request.model);
    const options = settingsFor(this.settings, model);
    const callNames = new Map<string, string>();

    const messages = withSystemPrompt(
      request.messages,
      options.systemPrompt,
    ).map((message) => {
      if (message.role === "assistant" && message.toolCalls?.length) {
        for (const call of message.toolCalls) callNames.set(call.id, call.name);
        return {
          role: "assistant",
          content: message.content,
          tool_calls: message.toolCalls.map((call) => ({
            function: { name: wireName(call.name), arguments: call.arguments },
          })),
        };
      }
      if (message.role === "tool") {
        const name = message.toolCallId
          ? callNames.get(message.toolCallId)
          : undefined;
        return {
          role: "tool",
          content: message.content,
          ...(name ? { tool_name: wireName(name) } : {}),
        };
      }
      return { role: message.role, content: message.content };
    });

    return {
      model,
      messages,
      stream,
      options: {
        temperature:
          request.temperature ?? options.temperature ?? DEFAULT_TEMPERATURE,
        ...(options.topP !== undefined ? { top_p: options.topP } : {}),
        ...(options.contextLength ? { num_ctx: options.contextLength } : {}),
        ...(options.maxTokens ? { num_predict: options.maxTokens } : {}),
      },
      ...(options.keepAlive !== undefined
        ? { keep_alive: options.keepAlive }
        : {}),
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
          }
        : {}),
    };
  }

  private async send(request: ChatRequest, stream: boolean) {
    const body = await this.nativeBody(request, stream);
    const response = await fetch(`${this.nativeBase}/api/chat`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(this.settings.timeoutMs),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw await requestError(response, "Ollama request");
    }
    return { body, response };
  }

  private finish(
    request: ChatRequest,
    model: string,
    content: string,
    calls: OllamaToolCall[],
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

  override async chat(request: ChatRequest): Promise<ChatResponse> {
    const { body, response } = await this.send(request, false);
    const data = (await response.json()) as OllamaChunk;
    if (data.error) throw new Error(`Ollama request failed: ${data.error}`);
    return this.finish(
      request,
      data.model ?? body.model,
      data.message?.content ?? "",
      data.message?.tool_calls ?? [],
    );
  }

  override async chatStream(
    request: ChatRequest,
    onDelta: (text: string) => void,
  ): Promise<ChatResponse> {
    const { body, response } = await this.send(request, true);
    let model = body.model;
    let content = "";
    const calls: OllamaToolCall[] = [];

    for await (const line of readLines(response)) {
      if (!line.trim()) continue;
      let chunk: OllamaChunk;
      try {
        chunk = JSON.parse(line) as OllamaChunk;
      } catch {
        continue;
      }
      if (chunk.error) throw new Error(`Ollama stream failed: ${chunk.error}`);
      if (chunk.model) model = chunk.model;
      const text = chunk.message?.content;
      if (text) {
        content += text;
        onDelta(text);
      }
      calls.push(...(chunk.message?.tool_calls ?? []));
      if (chunk.done) break;
    }

    return this.finish(request, model, content, calls);
  }
}
