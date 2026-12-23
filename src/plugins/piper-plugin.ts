import { z } from "zod";
import type { PiperManager } from "../voice/piper.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const voiceKey = z.string().min(3).describe("A voice key such as en_GB-alan-medium");

export function createPiperPlugin(piper: PiperManager): JarvisPlugin {
  return {
    id: "piper",
    name: "Piper voices",
    version: "0.1.0",
    description: "Download and choose local Piper text-to-speech voices, including UK English ones, and install Piper itself.",
    tools: [
      defineTool({
        name: "voice.piper.voices",
        description: "List Piper voices to download, by language (en_GB for UK English), and which are installed.",
        capability: "utility.read",
        input: z.object({ language: z.string().default("en_GB").describe("Such as en_GB, en_US, de, fr; 'all' for every language") }),
        async execute(value) {
          return piper.catalog(value.language === "all" ? undefined : value.language);
        }
      }),
      defineTool({
        name: "voice.piper.installed",
        description: "List downloaded Piper voices and which one is in use.",
        capability: "utility.read",
        input: z.object({}),
        async execute() {
          return { voices: await piper.installed(), model: piper.model() || null, program: await piper.bin() };
        }
      }),
      defineTool({
        name: "voice.piper.download",
        description: "Download a Piper voice (about 20-120 MB). Use it after with voice.piper.use.",
        capability: "files.write",
        input: z.object({ voice: voiceKey, use: z.boolean().default(true).describe("Switch to it once downloaded") }),
        async execute(value) {
          const result = await piper.download(value.voice);
          if (value.use) piper.use(value.voice);
          return { ...result, active: value.use };
        }
      }),
      defineTool({
        name: "voice.piper.use",
        description: "Switch Piper to a downloaded voice. Without a voice, go back to PIPER_MODEL.",
        capability: "utility.read",
        input: z.object({ voice: voiceKey.optional() }),
        async execute(value) {
          if (value.voice && !(await piper.installed()).some((voice) => voice.key === value.voice)) {
            throw new Error(`${value.voice} is not downloaded. Use voice.piper.download first.`);
          }
          return piper.use(value.voice ?? null);
        }
      }),
      defineTool({
        name: "voice.piper.remove",
        description: "Delete a downloaded Piper voice.",
        capability: "files.write",
        input: z.object({ voice: voiceKey }),
        async execute(value) {
          return piper.remove(value.voice);
        }
      }),
      defineTool({
        name: "voice.piper.install",
        description: "Download the Piper program for this computer (Windows, Linux, Raspberry Pi or macOS) into Jarvis's data folder.",
        capability: "files.write",
        input: z.object({}),
        async execute() {
          return piper.installProgram();
        }
      })
    ]
  };
}
