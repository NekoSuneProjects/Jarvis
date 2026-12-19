export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface AiToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatMessage {
  role: ChatRole;
  content: string;
  toolCallId?: string;
  toolCalls?: AiToolCall[];
  /**
   * A provider's own copy of an assistant turn, sent back unchanged on the next request
   * (Anthropic needs its thinking blocks replayed). Other providers ignore it.
   */
  providerData?: ProviderData;
}

export interface ProviderData {
  provider: string;
  content: unknown;
}

export interface ChatRequest {
  messages: ChatMessage[];
  temperature?: number;
  tools?: AiToolDefinition[];
  model?: string;
}

export interface ChatResponse {
  content: string;
  model: string;
  provider: string;
  toolCalls: AiToolCall[];
  providerData?: ProviderData;
  /** Providers that failed before this one answered, when fallback routing is on. */
  fallbackFrom?: string[];
}

export interface AiModelInfo {
  id: string;
  ownedBy?: string;
  created?: number;
}

export interface EmbeddingResponse {
  model: string;
  embeddings: number[][];
  provider: string;
}

export interface VisionImage {
  mimeType: string;
  base64: string;
}

export interface AiProviderInfo {
  kind: string;
  label: string;
  baseUrl: string;
  model: string;
}

export interface AiProvider {
  readonly id: string;
  readonly info?: AiProviderInfo;
  chat(request: ChatRequest): Promise<ChatResponse>;
  /** Like chat, but calls onDelta with each piece of reply text as it arrives. */
  chatStream?(
    request: ChatRequest,
    onDelta: (text: string) => void,
  ): Promise<ChatResponse>;
  health(): Promise<{ ok: boolean; detail?: string }>;
  models?(): Promise<AiModelInfo[]>;
  embeddings?(
    input: string | string[],
    model?: string,
  ): Promise<EmbeddingResponse>;
  vision?(
    prompt: string,
    images: VisionImage[],
    model?: string,
  ): Promise<ChatResponse>;
  /** The providers behind a fallback router, in order. */
  providers?(): AiProvider[];
}
