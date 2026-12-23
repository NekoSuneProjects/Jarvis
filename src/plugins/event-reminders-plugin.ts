import { z } from "zod";
import { deviceTriggerSchema, presenceTriggerSchema, type EventReminders } from "../assistant/state-triggers.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createEventRemindersPlugin(reminders: EventReminders): JarvisPlugin {
  return {
    id: "event-reminders",
    name: "Event reminders",
    version: "0.1.0",
    description: "Reminders that go off when something happens: someone arrives or leaves, or a device changes state.",
    tools: [
      defineTool({
        name: "reminder.when",
        description:
          'Remind the user when something happens instead of at a time. Presence: "when I get home" ({type:"presence", who, event:"arrive"}). ' +
          'Device: "when the washing machine finishes" ({type:"device", entity:"sensor.washer_status", to:"idle"}) or a saved network device going online/offline.',
        capability: "assistant.local",
        input: z.object({
          text: z.string().min(1).max(500),
          when: z.union([deviceTriggerSchema, presenceTriggerSchema]),
          priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
          repeat: z.boolean().default(false).describe("Every time it happens, not just the next time")
        }),
        async execute(value) {
          return reminders.create(value.text, value.when, value.priority, value.repeat);
        }
      }),
      defineTool({
        name: "reminder.when.list",
        description: "List reminders waiting for something to happen.",
        capability: "assistant.local",
        input: z.object({}),
        async execute() {
          return reminders.list();
        }
      }),
      defineTool({
        name: "reminder.when.delete",
        description: "Delete a reminder that waits for something to happen.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int() }),
        async execute(value) {
          return { ok: reminders.delete(value.id) };
        }
      })
    ]
  };
}
