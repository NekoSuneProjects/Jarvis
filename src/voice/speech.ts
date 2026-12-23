import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { TtsProvider, TtsRequest } from "./types.js";

/** Turns a written reply into something that sounds right when read aloud. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " Code omitted. ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/^\s*(?:[-*+]|#{1,6}|>)\s+/gm, "")
    .replace(/(\*{1,3}|__)(\S(?:[^\n]*?\S)?)\1/g, "$2")
    // One line only: Piper starts a new recording for every line it is given.
    .replace(/([^.!?:;,\s])\s*\n\s*/g, "$1. ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 3000);
}

export interface SpeechProvider {
  provider: TtsProvider;
  /** File extension of the audio it writes, such as wav or mp3. */
  format: string;
  mimeType: string;
}

export type SpeechOptions = Omit<TtsRequest, "text" | "outputPath">;

/**
 * Speaks text with the first provider that works, in order (by default Piper, which is
 * offline, then a custom TTS API, then Edge TTS). A provider that is not set up is
 * skipped, and one that fails hands over to the next.
 */
export class SpeechService {
  constructor(
    private readonly providers: SpeechProvider[],
    private readonly directory: string
  ) {}

  get order(): string[] {
    return this.providers.map((entry) => entry.provider.id);
  }

  async audio(
    text: string,
    options: SpeechOptions & { provider?: string } = {}
  ): Promise<{ data: Buffer; mimeType: string; provider: string; failed?: string[] }> {
    const { provider: only, ...request } = options;
    const candidates = only ? this.providers.filter((entry) => entry.provider.id === only) : this.providers;
    if (only && !candidates.length) throw new Error(`Unknown text-to-speech provider: ${only}`);
    const failed: string[] = [];

    for (const entry of candidates) {
      if (!(await entry.provider.available().catch(() => false))) continue;
      const outputPath = path.join(this.directory, `${randomUUID()}.${entry.format}`);
      try {
        await entry.provider.synthesize({ text, outputPath, ...request });
        return {
          data: await fs.readFile(outputPath),
          mimeType: entry.mimeType,
          provider: entry.provider.id,
          ...(failed.length ? { failed } : {})
        };
      } catch (error) {
        failed.push(`${entry.provider.id}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await fs.rm(outputPath, { force: true });
      }
    }
    throw new Error(failed.length ? `Text-to-speech failed. ${failed.join("; ")}` : "No text-to-speech provider is set up");
  }
}
