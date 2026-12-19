import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { TtsProvider } from "./types.js";

/** Turns a written reply into something that sounds right when read aloud. */
export function speakable(text: string): string {
  return (
    text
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
      .slice(0, 3000)
  );
}

export class SpeechService {
  constructor(
    private readonly piper: TtsProvider,
    private readonly edge: TtsProvider,
    private readonly directory: string,
  ) {}

  /** Returns audio from Piper if it is set up (offline), otherwise from Edge TTS. */
  async audio(
    text: string,
  ): Promise<{ data: Buffer; mimeType: string; provider: string }> {
    const offline = await this.piper.available();
    const provider = offline ? this.piper : this.edge;
    const outputPath = path.join(
      this.directory,
      `${randomUUID()}.${offline ? "wav" : "mp3"}`,
    );
    try {
      await provider.synthesize({ text, outputPath });
      return {
        data: await fs.readFile(outputPath),
        mimeType: offline ? "audio/wav" : "audio/mpeg",
        provider: provider.id,
      };
    } finally {
      await fs.rm(outputPath, { force: true });
    }
  }
}
