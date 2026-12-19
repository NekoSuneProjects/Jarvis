import { randomUUID } from "node:crypto";
import type { AiToolDefinition, ChatMessage } from "./types.js";

/** OpenAI and Anthropic reject dots in function names, so "docker.ps" is sent as "docker__ps". */
export const wireName = (name: string) => name.replace(/\./g, "__");

/** Maps names as the model sends them back to the tool names Jarvis uses. */
export function toolNameMap(tools?: AiToolDefinition[]) {
  return new Map((tools ?? []).map((tool) => [wireName(tool.name), tool.name]));
}

export function parseArguments(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value || "{}") as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

export const newToolCallId = () =>
  `call_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

/** Adds a model's own system prompt to the conversation's first system message. */
export function withSystemPrompt(
  messages: ChatMessage[],
  extra?: string,
): ChatMessage[] {
  if (!extra) return messages;
  const index = messages.findIndex((message) => message.role === "system");
  if (index === -1) {
    return [{ role: "system", content: extra }, ...messages];
  }
  return messages.map((message, position) =>
    position === index
      ? { ...message, content: `${message.content}\n\n${extra}` }
      : message,
  );
}

export async function requestError(response: Response, what: string) {
  const body = await response.text().catch(() => "");
  return new Error(
    `${what} failed (${response.status}): ${body.slice(0, 500)}`,
  );
}

/** Yields a streamed response body line by line (SSE and NDJSON). */
export async function* readLines(response: Response): AsyncGenerator<string> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      yield buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) yield buffer.replace(/\r$/, "");
}
