import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AssistantStore } from "../assistant/store.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const fireAt = z
  .string()
  .datetime({ offset: true })
  .describe(
    "ISO-8601 date and time with a UTC offset, e.g. 2026-01-31T07:30:00+00:00",
  );
const repeatRule = z
  .string()
  .optional()
  .describe(
    "iCalendar RRULE, e.g. FREQ=DAILY or FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  );

export function createAssistantPlugin(store: AssistantStore): JarvisPlugin {
  return {
    id: "assistant",
    name: "Assistant",
    version: "0.2.0",
    description: "Local timers, alarms, reminders, notes and lists.",
    tools: [
      {
        name: "assistant.timer.create",
        description: "Create a named countdown timer.",
        capability: "assistant.local",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
            durationMs: {
              type: "number",
              exclusiveMinimum: 0,
              description: "Milliseconds; 10 minutes is 600000",
            },
          },
          required: ["durationMs"],
          additionalProperties: false,
        },
        async execute(input) {
          const value = z
            .object({
              name: z.string().default("Timer"),
              durationMs: z.number().positive(),
            })
            .parse(input);
          return store.createTimer(value.name, value.durationMs);
        },
      },
      {
        name: "assistant.timer.list",
        description: "List active/paused timers.",
        capability: "assistant.local",
        async execute() {
          return store.listTimers();
        },
      },
      defineTool({
        name: "assistant.timer.pause",
        description: "Pause a running timer by ID.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.pauseTimer(value.id) };
        },
      }),
      defineTool({
        name: "assistant.timer.resume",
        description: "Resume a paused timer by ID.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.resumeTimer(value.id) };
        },
      }),
      defineTool({
        name: "assistant.timer.add_time",
        description: "Add or subtract milliseconds from a timer.",
        capability: "assistant.local",
        input: z.object({
          id: z.number().int().positive(),
          deltaMs: z
            .number()
            .int()
            .describe("Milliseconds to add; negative to subtract"),
        }),
        async execute(value) {
          return { ok: store.addTimerTime(value.id, value.deltaMs) };
        },
      }),
      defineTool({
        name: "assistant.timer.cancel",
        description: "Cancel a running or paused timer.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.cancelTimer(value.id) };
        },
      }),
      defineTool({
        name: "assistant.alarm.create",
        description:
          "Create an alarm using an ISO-8601 fire time and optional RRULE such as FREQ=DAILY.",
        capability: "assistant.local",
        input: z.object({
          name: z.string().default("Alarm"),
          fireAt,
          repeatRule,
        }),
        async execute(value) {
          return store.createAlarm(value.name, value.fireAt, value.repeatRule);
        },
      }),
      {
        name: "assistant.alarm.list",
        description: "List enabled alarms.",
        capability: "assistant.local",
        async execute() {
          return store.listAlarms();
        },
      },
      {
        name: "assistant.alarm.snooze",
        description: "Snooze an alarm by a duration in milliseconds.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({
              id: z.number().int().positive(),
              durationMs: z.number().int().positive(),
            })
            .parse(input);
          return {
            ok: store.updateAlarmFireAt(
              value.id,
              new Date(Date.now() + value.durationMs).toISOString(),
            ),
          };
        },
      },
      {
        name: "assistant.alarm.dismiss",
        description: "Dismiss/delete an alarm by ID.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({ id: z.number().int().positive() })
            .parse(input);
          return { ok: store.deleteAlarm(value.id) };
        },
      },
      defineTool({
        name: "assistant.alarm.cancel",
        description: "Delete an alarm by ID.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.deleteAlarm(value.id) };
        },
      }),
      defineTool({
        name: "assistant.reminder.create",
        description:
          "Create a reminder using an ISO-8601 fire time and optional RRULE.",
        capability: "assistant.local",
        input: z.object({ text: z.string().min(1), fireAt, repeatRule }),
        async execute(value) {
          return store.createReminder(
            value.text,
            value.fireAt,
            value.repeatRule,
          );
        },
      }),
      {
        name: "assistant.reminder.list",
        description: "List incomplete reminders.",
        capability: "assistant.local",
        async execute() {
          return store.listReminders();
        },
      },
      defineTool({
        name: "assistant.reminder.snooze",
        description: "Snooze a reminder by a duration in milliseconds.",
        capability: "assistant.local",
        input: z.object({
          id: z.number().int().positive(),
          durationMs: z
            .number()
            .int()
            .positive()
            .describe("Milliseconds; 10 minutes is 600000"),
        }),
        async execute(value) {
          return { ok: store.snoozeReminder(value.id, value.durationMs) };
        },
      }),
      defineTool({
        name: "assistant.reminder.complete",
        description: "Mark a reminder complete.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.completeReminder(value.id) };
        },
      }),
      defineTool({
        name: "assistant.reminder.delete",
        description: "Delete a reminder.",
        capability: "assistant.local",
        input: z.object({ id: z.number().int().positive() }),
        async execute(value) {
          return { ok: store.deleteReminder(value.id) };
        },
      }),
      defineTool({
        name: "assistant.note.create",
        description: "Create a local note.",
        capability: "assistant.local",
        input: z.object({
          title: z.string().min(1),
          body: z.string().default(""),
          tags: z.array(z.string()).default([]),
        }),
        async execute(value) {
          return store.createNote(value.title, value.body, value.tags);
        },
      }),
      {
        name: "assistant.note.update",
        description: "Edit a note title, body, tags or pinned state.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({
              id: z.number().int().positive(),
              title: z.string().min(1).optional(),
              body: z.string().optional(),
              tags: z.array(z.string()).optional(),
              pinned: z.boolean().optional(),
            })
            .parse(input);
          return store.updateNote(value.id, value);
        },
      },
      {
        name: "assistant.note.search",
        description: "Search notes by title, body or tags.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({
              query: z.string().min(1),
              limit: z.number().int().min(1).max(500).default(100),
            })
            .parse(input);
          return store.searchNotes(value.query, value.limit);
        },
      },
      {
        name: "assistant.note.export_markdown",
        description: "Export a note as Markdown in the Jarvis workspace.",
        capability: "files.write",
        async execute(input) {
          const value = z
            .object({
              id: z.number().int().positive(),
              path: z.string().min(1),
            })
            .parse(input);
          const note = store.getNote(value.id) as
            { title: string; body: string; tags: string } | undefined;
          if (!note) throw new Error("Note not found");
          const target = workspacePath(value.path);
          await fs.mkdir(path.dirname(target), { recursive: true });
          let tags: string[] = [];
          try {
            tags = JSON.parse(note.tags) as string[];
          } catch {}
          const markdown = [
            `# ${note.title}`,
            tags.length
              ? `\nTags: ${tags.map((tag) => `#${tag}`).join(" ")}\n`
              : "",
            note.body,
          ].join("\n");
          await fs.writeFile(target, markdown, "utf8");
          return { ok: true, path: value.path, format: "markdown" };
        },
      },
      {
        name: "assistant.note.create_markdown",
        description: "Create a note whose body is Markdown.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({
              title: z.string().min(1),
              markdown: z.string(),
              tags: z.array(z.string()).default([]),
            })
            .parse(input);
          return store.createNote(value.title, value.markdown, value.tags);
        },
      },
      defineTool({
        name: "assistant.list.add",
        description: "Add an item to a named list.",
        capability: "assistant.local",
        input: z.object({ list: z.string().min(1), text: z.string().min(1) }),
        async execute(value) {
          return store.addListItem(value.list, value.text);
        },
      }),
      defineTool({
        name: "assistant.list.read",
        description: "Read the items on a named list, such as shopping.",
        capability: "assistant.local",
        input: z.object({ list: z.string().min(1) }),
        async execute(value) {
          return store.getList(value.list);
        },
      }),
      {
        name: "assistant.list.remove",
        description: "Remove a list item by ID.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({ id: z.number().int().positive() })
            .parse(input);
          return { ok: store.removeListItem(value.id) };
        },
      },
      {
        name: "assistant.list.share",
        description: "Render a named list as shareable plain text.",
        capability: "assistant.local",
        async execute(input) {
          const value = z.object({ list: z.string().min(1) }).parse(input);
          const list = store.getList(value.list) as any;
          const text = [
            `# ${value.list}`,
            ...(list.items ?? []).map(
              (item: any) => `${item.checked ? "[x]" : "[ ]"} ${item.text}`,
            ),
          ].join("\n");
          return { name: value.list, text, items: list.items ?? [] };
        },
      },
      {
        name: "assistant.list.read_aloud",
        description:
          "Prepare a named list as a speech-friendly sentence payload.",
        capability: "assistant.local",
        async execute(input) {
          const value = z
            .object({
              list: z.string().min(1),
              includeChecked: z.boolean().default(false),
            })
            .parse(input);
          const list = store.getList(value.list) as any;
          const items = (list.items ?? []).filter(
            (item: any) => value.includeChecked || !item.checked,
          );
          const text = items.length
            ? `${value.list}: ${items.map((item: any) => item.text).join(", ")}`
            : `${value.list} is empty.`;
          return { text, items };
        },
      },
      {
        name: "assistant.note.list",
        description: "Read saved notes.",
        capability: "assistant.local",
        async execute() {
          return store.listNotes();
        },
      },
    ],
  };
}
