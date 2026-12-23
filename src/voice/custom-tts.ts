import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import type { TtsProvider, TtsRequest } from "./types.js";

export const AUDIO_FORMATS = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  aac: "audio/aac"
} as const;
export type AudioFormat = keyof typeof AUDIO_FORMATS;

export interface CustomTtsOptions {
  url: string;
  /** Read when each request is made, so a key changed in the vault applies at once. */
  apiKey: () => string;
  /** Header that carries the key, such as Authorization or X-Api-Key. */
  authHeader: string;
  /** Put before the key, such as Bearer. Empty sends the key alone. */
  authScheme: string;
  method: "POST" | "GET";
  /**
   * JSON request body. "{{text}}", "{{voice}}", "{{format}}", "{{speed}}", "{{rate}}",
   * "{{pitch}}" and "{{volume}}" are filled in; a value that is only a placeholder keeps
   * its type, so "{{speed}}" becomes the number 1.1. For GET they become query parameters.
   */
  bodyTemplate: string;
  voice: string;
  /** Jarvis voice names to the service's own, such as {"sonia":"en_GB-alba"}. */
  voiceMap: Record<string, string>;
  format: AudioFormat;
  timeoutMs: number;
  headers?: Record<string, string>;
}

/** OpenAI's /v1/audio/speech shape, which many self-hosted TTS servers copy. */
export const DEFAULT_TTS_BODY = JSON.stringify({
  model: "tts-1",
  input: "{{text}}",
  voice: "{{voice}}",
  response_format: "{{format}}",
  speed: "{{speed}}"
});

/** Edge-style "+10%" to a speed multiplier such as 1.1. */
export function speedFromRate(rate?: string): number {
  if (!rate) return 1;
  const percent = /^([+-]?\d+(?:\.\d+)?)%$/.exec(rate.trim());
  if (percent) return Math.min(4, Math.max(0.25, 1 + Number(percent[1]) / 100));
  const plain = Number(rate);
  return Number.isFinite(plain) && plain > 0 ? plain : 1;
}

export function fillTemplate(template: unknown, values: Record<string, string | number>): unknown {
  if (typeof template === "string") {
    const whole = /^\{\{(\w+)\}\}$/.exec(template);
    if (whole && whole[1] in values) return values[whole[1]];
    return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
  }
  if (Array.isArray(template)) return template.map((item) => fillTemplate(item, values));
  if (template && typeof template === "object") {
    return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fillTemplate(value, values)]));
  }
  return template;
}

export class CustomTtsProvider implements TtsProvider {
  readonly id = "custom";

  constructor(private readonly options: CustomTtsOptions) {
    if (options.url) JSON.parse(options.bodyTemplate || DEFAULT_TTS_BODY);
  }

  get format(): AudioFormat {
    return this.options.format;
  }

  get mimeType(): string {
    return AUDIO_FORMATS[this.options.format];
  }

  async available(): Promise<boolean> {
    return Boolean(this.options.url);
  }

  private request(request: Omit<TtsRequest, "outputPath">): { url: string; init: RequestInit } {
    const voice = this.options.voiceMap[request.voice ?? ""] ?? request.voice ?? this.options.voice;
    const values = {
      text: request.text,
      voice,
      format: this.options.format,
      speed: speedFromRate(request.rate),
      rate: request.rate ?? "+0%",
      pitch: request.pitch ?? "+0Hz",
      volume: request.volume ?? "+0%"
    };
    const filled = fillTemplate(JSON.parse(this.options.bodyTemplate || DEFAULT_TTS_BODY), values);
    const headers: Record<string, string> = { accept: `${this.mimeType}, audio/*`, ...(this.options.headers ?? {}) };
    const key = this.options.apiKey();
    if (key) headers[this.options.authHeader] = this.options.authScheme ? `${this.options.authScheme} ${key}` : key;

    if (this.options.method === "GET") {
      const url = new URL(this.options.url);
      for (const [name, value] of Object.entries((filled ?? {}) as Record<string, unknown>)) {
        url.searchParams.set(name, String(value));
      }
      return { url: url.toString(), init: { method: "GET", headers } };
    }
    headers["content-type"] = "application/json";
    return { url: this.options.url, init: { method: "POST", headers, body: JSON.stringify(filled) } };
  }

  /** Streams the audio to the output file as it arrives, so long replies need no big buffer. */
  async synthesize(request: TtsRequest): Promise<{ outputPath: string }> {
    if (!this.options.url) throw new Error("Custom TTS is not set up. Set CUSTOM_TTS_URL.");
    const { url, init } = this.request(request);
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(this.options.timeoutMs) });
    if (!response.ok) {
      throw new Error(`Custom TTS HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    const type = response.headers.get("content-type") ?? "";
    if (/json|text\/(plain|html)/i.test(type)) {
      throw new Error(`Custom TTS sent ${type} instead of audio: ${(await response.text()).slice(0, 300)}`);
    }
    if (!response.body) throw new Error("Custom TTS sent no audio");

    await fsp.mkdir(path.dirname(path.resolve(request.outputPath)), { recursive: true });
    try {
      await pipeline(Readable.fromWeb(response.body as WebReadableStream), fs.createWriteStream(request.outputPath));
    } catch (error) {
      await fsp.rm(request.outputPath, { force: true });
      throw error;
    }
    const { size } = await fsp.stat(request.outputPath);
    if (!size) {
      await fsp.rm(request.outputPath, { force: true });
      throw new Error("Custom TTS sent an empty response");
    }
    return { outputPath: request.outputPath };
  }

  /** Speaks a short phrase and reports how long it took and how much audio came back. */
  async test(directory: string): Promise<{ ok: boolean; ms?: number; bytes?: number; format?: string; error?: string }> {
    const outputPath = path.join(directory, `custom-tts-test.${this.options.format}`);
    const started = Date.now();
    try {
      await this.synthesize({ text: "Testing, one, two, three.", outputPath });
      const { size } = await fsp.stat(outputPath);
      return { ok: true, ms: Date.now() - started, bytes: size, format: this.options.format };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      await fsp.rm(outputPath, { force: true });
    }
  }
}
