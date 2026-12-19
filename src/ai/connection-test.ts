import type { AiProvider } from "./types.js";

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Checks that a provider is reachable, lists models and answers a one-word prompt. */
export async function testAiConnection(provider: AiProvider, chat = true) {
  const health = await provider.health();

  let models: { ok: boolean; count?: number; error?: string } | undefined;
  if (provider.models) {
    try {
      models = { ok: true, count: (await provider.models()).length };
    } catch (error) {
      models = { ok: false, error: message(error) };
    }
  }

  let reply:
    | {
        ok: boolean;
        model?: string;
        text?: string;
        latencyMs: number;
        error?: string;
      }
    | undefined;
  if (chat) {
    const started = Date.now();
    try {
      const response = await provider.chat({
        messages: [{ role: "user", content: "Reply with the single word OK." }],
      });
      reply = {
        ok: true,
        model: response.model,
        text: response.content.slice(0, 200),
        latencyMs: Date.now() - started,
      };
    } catch (error) {
      reply = {
        ok: false,
        latencyMs: Date.now() - started,
        error: message(error),
      };
    }
  }

  return {
    provider: provider.id,
    label: provider.info?.label ?? provider.id,
    baseUrl: provider.info?.baseUrl,
    model: provider.info?.model,
    ok: chat ? Boolean(reply?.ok) : health.ok,
    health,
    models,
    chat: reply,
  };
}
