import { z } from "zod";
import type { OmniRouteClient } from "../integrations/omniroute.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const model = z.string().min(1).describe("Model id from omniroute.models");
const file = z
  .string()
  .min(1)
  .describe("File path inside the Jarvis workspace");

export function createOmniRoutePlugin(omni: OmniRouteClient): JarvisPlugin {
  return {
    id: "omniroute",
    name: "OmniRoute",
    version: "0.1.0",
    description:
      "OmniRoute AI gateway: images, speech, transcription, music, video, embeddings, rerank and moderation.",
    configured: () => omni.configured,
    tools: [
      defineTool({
        name: "omniroute.models",
        description:
          "List the models OmniRoute offers, optionally filtered by name or type (such as image, tts, embedding).",
        capability: "ai.read",
        input: z.object({
          filter: z.string().optional(),
          limit: z.number().int().min(1).max(1000).default(100),
        }),
        async execute(value) {
          const models = await omni.models(value.filter);
          return { total: models.length, models: models.slice(0, value.limit) };
        },
      }),
      defineTool({
        name: "omniroute.embeddings",
        description: "Turn text into embedding vectors.",
        capability: "ai.read",
        input: z.object({
          model,
          input: z.array(z.string().min(1)).min(1).max(100),
          includeVectors: z.boolean().default(false),
        }),
        async execute(value) {
          const result = await omni.embeddings(value.model, value.input);
          return value.includeVectors
            ? result
            : { ...result, vectors: undefined, count: result.vectors.length };
        },
      }),
      defineTool({
        name: "omniroute.rerank",
        description: "Order documents by how well they answer a query.",
        capability: "ai.read",
        input: z.object({
          model,
          query: z.string().min(1),
          documents: z.array(z.string()).min(1).max(500),
          topN: z.number().int().min(1).optional(),
        }),
        async execute(value) {
          return omni.rerank(
            value.model,
            value.query,
            value.documents,
            value.topN,
          );
        },
      }),
      defineTool({
        name: "omniroute.moderate",
        description: "Check text for harmful content with a moderation model.",
        capability: "ai.read",
        input: z.object({
          input: z.string().min(1),
          model: z.string().optional(),
        }),
        async execute(value) {
          return omni.moderate(value.input, value.model);
        },
      }),
      defineTool({
        name: "omniroute.image.generate",
        description:
          "Generate images from a prompt. Saved in the workspace under omniroute/images.",
        capability: "ai.generate",
        input: z.object({
          model,
          prompt: z.string().min(1),
          size: z.string().optional().describe("Such as 1024x1024"),
          n: z.number().int().min(1).max(4).default(1),
        }),
        async execute(value) {
          return omni.generateImage(value);
        },
      }),
      defineTool({
        name: "omniroute.image.edit",
        description:
          "Edit a workspace image with a prompt, optionally with a mask image.",
        capability: "ai.generate",
        input: z.object({
          model,
          prompt: z.string().min(1),
          image: file,
          mask: file.optional(),
          size: z.string().optional(),
          n: z.number().int().min(1).max(4).default(1),
        }),
        async execute(value) {
          return omni.editImage(value);
        },
      }),
      defineTool({
        name: "omniroute.transcribe",
        description: "Transcribe a workspace audio file to text.",
        capability: "ai.generate",
        input: z.object({
          model,
          file,
          language: z.string().optional(),
          prompt: z.string().optional(),
        }),
        async execute(value) {
          return omni.transcribe(value);
        },
      }),
      defineTool({
        name: "omniroute.speech",
        description:
          "Turn text into speech audio. Saved in the workspace under omniroute/speech.",
        capability: "ai.generate",
        input: z.object({
          model,
          input: z.string().min(1).max(10000),
          voice: z.string().optional(),
          format: z.enum(["mp3", "wav", "opus", "aac", "flac"]).default("mp3"),
          speed: z.number().min(0.25).max(4).optional(),
        }),
        async execute(value) {
          return omni.speech(value);
        },
      }),
      defineTool({
        name: "omniroute.music.generate",
        description:
          "Generate music from a prompt. Saved under omniroute/music, or returns the job if it is still running.",
        capability: "ai.generate",
        input: z.object({
          model,
          prompt: z.string().min(1),
          duration: z.number().min(1).max(600).optional().describe("Seconds"),
          options: z
            .record(z.string(), z.unknown())
            .default({})
            .describe("Extra model options"),
        }),
        async execute(value) {
          return omni.generate("music", {
            ...value.options,
            model: value.model,
            prompt: value.prompt,
            duration: value.duration,
          });
        },
      }),
      defineTool({
        name: "omniroute.video.generate",
        description:
          "Generate a video from a prompt. Saved under omniroute/video, or returns the job if it is still running.",
        capability: "ai.generate",
        input: z.object({
          model,
          prompt: z.string().min(1),
          options: z
            .record(z.string(), z.unknown())
            .default({})
            .describe("Extra model options such as duration or size"),
        }),
        async execute(value) {
          return omni.generate("video", {
            ...value.options,
            model: value.model,
            prompt: value.prompt,
          });
        },
      }),
      defineTool({
        name: "omniroute.api",
        description:
          "Call any other OmniRoute endpoint under /v1/, such as /v1/batches, /v1/files or /v1/responses.",
        capability: "ai.gateway",
        input: z.object({
          method: z.enum(["GET", "POST", "DELETE"]).default("GET"),
          path: z.string().min(1).describe("Such as /v1/batches"),
          body: z.unknown().optional(),
        }),
        async execute(value) {
          return omni.raw(value.method, value.path, value.body);
        },
      }),
    ],
  };
}
