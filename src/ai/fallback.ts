import type {
  AiProvider,
  ChatRequest,
  ChatResponse,
  VisionImage,
} from "./types.js";

const describe = (provider: AiProvider, error: unknown) =>
  `${provider.info?.label ?? provider.id}: ${error instanceof Error ? error.message : String(error)}`;

/** Tries each provider in order until one answers. */
export class FallbackProvider implements AiProvider {
  public readonly id: string;

  constructor(private readonly chain: AiProvider[]) {
    if (chain.length === 0)
      throw new Error("A fallback chain needs at least one provider");
    this.id = chain[0].id;
  }

  get info() {
    return this.chain[0].info;
  }

  providers() {
    return [...this.chain];
  }

  private async attempt<T>(
    run: (provider: AiProvider) => Promise<T> | undefined,
    canRetry: () => boolean = () => true,
  ): Promise<{ value: T; failures: string[] }> {
    const failures: string[] = [];
    for (const provider of this.chain) {
      try {
        const pending = run(provider);
        if (pending === undefined) continue;
        return { value: await pending, failures };
      } catch (error) {
        failures.push(describe(provider, error));
        if (!canRetry()) throw error;
      }
    }
    throw new Error(`All AI providers failed. ${failures.join(" | ")}`);
  }

  private tagged(result: { value: ChatResponse; failures: string[] }) {
    return result.failures.length
      ? { ...result.value, fallbackFrom: result.failures }
      : result.value;
  }

  async chat(request: ChatRequest) {
    return this.tagged(
      await this.attempt((provider) => provider.chat(request)),
    );
  }

  /** Falls back only until text has been streamed, so a reply is never mixed from two models. */
  async chatStream(request: ChatRequest, onDelta: (text: string) => void) {
    let started = false;
    const forward = (text: string) => {
      started = true;
      onDelta(text);
    };
    return this.tagged(
      await this.attempt(
        (provider) =>
          provider.chatStream
            ? provider.chatStream(request, forward)
            : provider.chat(request).then((response) => {
                if (response.content) forward(response.content);
                return response;
              }),
        () => !started,
      ),
    );
  }

  async health() {
    const results = await Promise.all(
      this.chain.map((provider) => provider.health()),
    );
    const detail = results
      .map(
        (result, index) =>
          `${this.chain[index].info?.label ?? this.chain[index].id}: ${result.ok ? "ok" : (result.detail ?? "down")}`,
      )
      .join("; ");
    return { ok: results.some((result) => result.ok), detail };
  }

  async models() {
    return (await this.attempt((provider) => provider.models?.())).value;
  }

  async embeddings(input: string | string[], model?: string) {
    return (
      await this.attempt((provider) => provider.embeddings?.(input, model))
    ).value;
  }

  async vision(prompt: string, images: VisionImage[], model?: string) {
    return this.tagged(
      await this.attempt((provider) =>
        provider.vision?.(prompt, images, model),
      ),
    );
  }
}
