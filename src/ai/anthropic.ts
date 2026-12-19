import Anthropic from "@anthropic-ai/sdk";
import { modelEntry, settingsFor, type AiSettings } from "./settings.js";
import type {
  AiModelInfo,
  AiProvider,
  AiProviderInfo,
  AiToolCall,
  ChatMessage,
  ChatRequest,
  ChatResponse,
  VisionImage,
} from "./types.js";
import {
  parseArguments,
  toolNameMap,
  wireName,
  withSystemPrompt,
} from "./wire.js";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type ToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;

const DEFAULT_MAX_TOKENS = 16000;
/** Models that take the server-side refusal fallback in its "default" form. */
const SERVER_FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5|sonnet-5-5)/;
/** Models that bind thinking blocks to the conversation that produced them. */
const PRESERVED_THINKING_MODELS = /^claude-(fable|mythos|opus|sonnet|haiku)-5/;

function isToolError(content: string) {
  try {
    return (JSON.parse(content) as { ok?: unknown }).ok === false;
  } catch {
    return false;
  }
}

/** Claude through the Messages API, or any server that speaks it (set AI_BASE_URL). */
export class AnthropicProvider implements AiProvider {
  public readonly id: string;
  public readonly info: AiProviderInfo;
  private client?: Anthropic;

  constructor(private readonly settings: AiSettings) {
    this.id = settings.provider;
    this.info = {
      kind: settings.provider,
      label: settings.label,
      baseUrl: settings.baseUrl,
      model: settings.model,
    };
  }

  /** Features only Anthropic's own API is known to accept. */
  private get official() {
    try {
      return new URL(this.settings.baseUrl).hostname === "api.anthropic.com";
    } catch {
      return false;
    }
  }

  // Created on first use: without AI_API_KEY the SDK reads ANTHROPIC_API_KEY or an
  // `ant auth login` profile, and a missing credential should fail a request, not startup.
  private sdk(): Anthropic {
    this.client ??= new Anthropic({
      ...(this.settings.apiKey ? { apiKey: this.settings.apiKey } : {}),
      baseURL: this.settings.baseUrl,
      timeout: this.settings.timeoutMs,
      maxRetries: 2,
      defaultHeaders: this.settings.headers,
    });
    return this.client;
  }

  private wire(messages: ChatMessage[]) {
    const system: string[] = [];
    const out: MessageParam[] = [];

    for (const message of messages) {
      if (message.role === "system") {
        system.push(message.content);
      } else if (message.role === "user") {
        out.push({ role: "user", content: message.content });
      } else if (message.role === "assistant") {
        const own = message.providerData;
        if (own?.provider === this.id && Array.isArray(own.content)) {
          // Replayed unchanged so its thinking blocks stay valid.
          out.push({
            role: "assistant",
            content: own.content as ContentBlockParam[],
          });
          continue;
        }
        const blocks: ContentBlockParam[] = [];
        if (message.content)
          blocks.push({ type: "text", text: message.content });
        for (const call of message.toolCalls ?? []) {
          blocks.push({
            type: "tool_use",
            id: call.id,
            name: wireName(call.name),
            input: call.arguments,
          });
        }
        if (blocks.length) out.push({ role: "assistant", content: blocks });
      } else {
        const result: ToolResultBlockParam = {
          type: "tool_result",
          tool_use_id: message.toolCallId ?? "",
          content: message.content,
          ...(isToolError(message.content) ? { is_error: true } : {}),
        };
        // All results for one turn go back in a single user message.
        const last = out.at(-1);
        if (
          last?.role === "user" &&
          Array.isArray(last.content) &&
          last.content.every((block) => block.type === "tool_result")
        ) {
          last.content.push(result);
        } else {
          out.push({ role: "user", content: [result] });
        }
      }
    }

    return { system: system.join("\n\n"), messages: out };
  }

  private async run(
    request: ChatRequest,
    onDelta?: (text: string) => void,
  ): Promise<ChatResponse> {
    const model = request.model ?? this.settings.model;
    const options = settingsFor(this.settings, model);
    const official = this.official;
    const preserved = official && PRESERVED_THINKING_MODELS.test(model);
    const serverFallback = official && SERVER_FALLBACK_MODELS.test(model);
    // Current Claude models reject sampling settings, so only an explicit per-model or
    // per-request temperature is sent, never the global AI_TEMPERATURE.
    const temperature =
      request.temperature ?? modelEntry(this.settings, model).temperature;
    const betas = [
      ...(serverFallback ? ["server-side-fallback-2026-07-01"] : []),
      ...(preserved ? ["thinking-binding-controls-2026-08-01"] : []),
    ];
    const { system, messages } = this.wire(
      withSystemPrompt(request.messages, options.systemPrompt),
    );

    const stream = this.sdk().beta.messages.stream({
      model,
      max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
      ...(system ? { system } : {}),
      messages,
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              name: wireName(tool.name),
              description: tool.description,
              input_schema:
                tool.parameters as Anthropic.Beta.Messages.BetaTool.InputSchema,
              // Inputs then arrive unvalidated; Jarvis's tool router validates every input.
              ...(official ? { eager_input_streaming: true } : {}),
            })),
          }
        : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(options.effort ? { output_config: { effort: options.effort } } : {}),
      // The tool list grows when the model searches for tools, which would invalidate
      // earlier thinking blocks; have the API drop those instead of rejecting the request.
      ...(preserved
        ? {
            thinking: {
              type: "adaptive",
              block_binding: { prefix_mismatch_behavior: "drop_block" },
            },
          }
        : {}),
      ...(official ? { cache_control: { type: "ephemeral" } } : {}),
      ...(serverFallback ? { fallbacks: "default" } : {}),
      ...(betas.length ? { betas } : {}),
    } as Anthropic.Beta.Messages.MessageCreateParamsStreaming);

    if (onDelta) stream.on("text", (delta) => onDelta(delta));
    const message = await stream.finalMessage();

    const text = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    const toolNames = toolNameMap(request.tools);
    const toolCalls: AiToolCall[] = message.content.flatMap((block) =>
      block.type === "tool_use"
        ? [
            {
              id: block.id,
              name: toolNames.get(block.name) ?? block.name,
              arguments: parseArguments(block.input),
            },
          ]
        : [],
    );

    if (message.stop_reason === "refusal") {
      return {
        content: text || "Claude declined this request.",
        model: message.model,
        provider: this.id,
        toolCalls: [],
      };
    }
    if (message.stop_reason === "max_tokens" && toolCalls.length) {
      // A cut-off tool input can still look valid, so it is never run.
      throw new Error(
        `Claude's reply hit max_tokens while calling a tool. Raise maxTokens for ${model} in AI_MODEL_SETTINGS_JSON.`,
      );
    }
    if (!text && toolCalls.length === 0) {
      throw new Error("AI provider returned an empty response");
    }

    return {
      content: text,
      model: message.model,
      provider: this.id,
      toolCalls,
      providerData: { provider: this.id, content: message.content },
    };
  }

  chat(request: ChatRequest) {
    return this.run(request);
  }

  chatStream(request: ChatRequest, onDelta: (text: string) => void) {
    return this.run(request, onDelta);
  }

  async vision(
    prompt: string,
    images: VisionImage[],
    model?: string,
  ): Promise<ChatResponse> {
    const chosen = model ?? this.settings.model;
    const message = await this.sdk().messages.create({
      model: chosen,
      max_tokens:
        settingsFor(this.settings, chosen).maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: [
        {
          role: "user",
          content: [
            ...images.map((image) => ({
              type: "image" as const,
              source: {
                type: "base64" as const,
                media_type:
                  image.mimeType as Anthropic.Messages.Base64ImageSource["media_type"],
                data: image.base64,
              },
            })),
            { type: "text" as const, text: prompt },
          ],
        },
      ],
    });
    const content = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    if (!content)
      throw new Error("AI provider returned an empty vision response");
    return { content, model: message.model, provider: this.id, toolCalls: [] };
  }

  async models(): Promise<AiModelInfo[]> {
    const models: AiModelInfo[] = [];
    for await (const model of this.sdk().models.list()) {
      models.push({
        id: model.id,
        created: Math.floor(Date.parse(model.created_at) / 1000),
      });
    }
    return models;
  }

  async health(): Promise<{ ok: boolean; detail?: string }> {
    try {
      await this.sdk().models.list({ limit: 1 });
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }
}
