import { z } from "zod";
import { announce } from "../assistant/alerts.js";
import type { EventBus } from "../events/event-bus.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createVoicePlugin(events: EventBus): JarvisPlugin {
  return {
    id: "voice",
    name: "Voice",
    version: "0.1.0",
    description: "Spoken announcements on voice satellites.",
    tools: [
      defineTool({
        name: "voice.announce",
        description:
          "Announce or broadcast a message aloud on every voice satellite, or on one of them.",
        capability: "notifications.send",
        input: z.object({
          text: z.string().trim().min(1).max(1000),
          device: z
            .string()
            .optional()
            .describe(
              "Satellite name such as bedroom; leave out for everywhere",
            ),
        }),
        async execute(value) {
          announce(events, { text: value.text, device: value.device ?? null });
          return { ok: true, sentTo: value.device ?? "all satellites" };
        },
      }),
    ],
  };
}
