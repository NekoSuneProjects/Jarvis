import { z } from "zod";
import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { JarvisDatabase } from "../storage/database.js";
import { compare } from "./conditions.js";

/**
 * Triggers on something changing at home rather than at a time: a Home Assistant entity
 * or a network device changing state, or someone arriving or leaving.
 */
export const deviceTriggerSchema = z
  .object({
    type: z.literal("device"),
    entity: z.string().optional().describe("A Home Assistant entity such as binary_sensor.front_door, or light.* for any light"),
    device: z.string().optional().describe("A saved network device name, for online/offline"),
    to: z.union([z.string(), z.number(), z.boolean()]).optional().describe("The new state, such as on, open or offline"),
    from: z.union([z.string(), z.number(), z.boolean()]).optional()
  })
  .refine((trigger) => Boolean(trigger.entity) !== Boolean(trigger.device), "Give entity or device, not both");

export const presenceTriggerSchema = z.object({
  type: z.literal("presence"),
  who: z.string().optional().describe("A person: name or entity such as person.sam. Leave out for anyone"),
  event: z.enum(["arrive", "leave", "change"]).default("arrive"),
  zone: z.string().default("home")
});

export const stateTriggerSchema = z.union([deviceTriggerSchema, presenceTriggerSchema]);
export type StateTrigger = z.output<typeof stateTriggerSchema>;

const entityMatches = (pattern: string, entity: string) =>
  pattern.endsWith("*") ? entity.startsWith(pattern.slice(0, -1)) : pattern === entity;

// Case does not matter for states: "Open" and "open" are the same.
const loose = (actual: unknown, expected: unknown) =>
  expected === undefined ||
  compare(typeof actual === "string" ? actual.toLowerCase() : actual, { equals: typeof expected === "string" ? expected.toLowerCase() : expected } as any);

/** Whether an event sets off a device or presence trigger. */
export function matchesStateTrigger(trigger: any, event: JarvisEvent): boolean {
  const payload = (event.payload ?? {}) as Record<string, any>;
  if (trigger?.type === "device") {
    if (trigger.entity && event.type === "entity.changed") {
      return entityMatches(trigger.entity, String(payload.entity)) && loose(payload.to, trigger.to) && loose(payload.from, trigger.from);
    }
    if (trigger.device && (event.type === "device.online" || event.type === "device.offline")) {
      const state = event.type === "device.online" ? "online" : "offline";
      return String(payload.name ?? "").toLowerCase() === String(trigger.device).toLowerCase() && loose(state, trigger.to);
    }
    return false;
  }
  if (trigger?.type === "presence" && event.type === "presence.changed") {
    const who = String(trigger.who ?? "").toLowerCase();
    if (who && String(payload.entity).toLowerCase() !== who && !String(payload.name ?? "").toLowerCase().includes(who)) return false;
    const zone = String(trigger.zone ?? "home").toLowerCase();
    const from = String(payload.from ?? "").toLowerCase();
    const to = String(payload.to ?? "").toLowerCase();
    if (trigger.event === "change") return from !== to;
    if (trigger.event === "leave") return from === zone && to !== zone;
    return to === zone && from !== zone;
  }
  return false;
}

export const PRESENCE_DOMAINS = ["person.", "device_tracker."];

/**
 * Polls Home Assistant and publishes entity.changed for every state change, and
 * presence.changed when a person or tracker moves. The first poll only records states.
 */
export class StateWatcher {
  private readonly last = new Map<string, string>();
  private timer?: NodeJS.Timeout;
  private primed = false;

  constructor(
    private readonly states: () => Promise<Array<{ entity_id: string; state: string; attributes?: Record<string, unknown> }>>,
    private readonly events: EventBus
  ) {}

  async poll() {
    const states = await this.states();
    for (const entity of states) {
      const previous = this.last.get(entity.entity_id);
      this.last.set(entity.entity_id, entity.state);
      if (!this.primed || previous === undefined || previous === entity.state) continue;
      const name = String(entity.attributes?.friendly_name ?? entity.entity_id);
      this.events.publish("entity.changed", { entity: entity.entity_id, name, from: previous, to: entity.state });
      if (PRESENCE_DOMAINS.some((domain) => entity.entity_id.startsWith(domain))) {
        this.events.publish("presence.changed", {
          entity: entity.entity_id,
          name,
          from: previous,
          to: entity.state,
          arrived: entity.state === "home",
          left: previous === "home"
        });
      }
    }
    this.primed = true;
  }

  start(seconds: number) {
    if (seconds <= 0 || this.timer) return;
    const tick = () => void this.poll().catch(() => {});
    tick();
    this.timer = setInterval(tick, seconds * 1000);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

export interface EventReminder {
  id: number;
  text: string;
  when: StateTrigger;
  priority: string;
  repeat: boolean;
  createdAt: string;
  lastFiredAt: string | null;
}

/**
 * Reminders that go off when something happens instead of at a time: "remind me to take
 * the bins out when I get home", "when the washing machine turns off".
 */
export class EventReminders {
  private unsubscribe?: () => void;

  constructor(private readonly database: JarvisDatabase, private readonly events: EventBus) {}

  private row(raw: any): EventReminder {
    return {
      id: raw.id,
      text: raw.text,
      when: JSON.parse(raw.when_json),
      priority: raw.priority,
      repeat: Boolean(raw.repeat),
      createdAt: raw.created_at,
      lastFiredAt: raw.last_fired_at ?? null
    };
  }

  create(text: string, when: StateTrigger, priority = "normal", repeat = false): EventReminder {
    const parsed = stateTriggerSchema.parse(when);
    const result = this.database.db
      .prepare("INSERT INTO event_reminders (text,when_json,priority,repeat,created_at) VALUES (?,?,?,?,?)")
      .run(text, JSON.stringify(parsed), priority, repeat ? 1 : 0, new Date().toISOString());
    return this.get(Number(result.lastInsertRowid));
  }

  get(id: number): EventReminder {
    const raw = this.database.db.prepare("SELECT * FROM event_reminders WHERE id=?").get(id);
    if (!raw) throw new Error("Reminder not found");
    return this.row(raw);
  }

  list(): EventReminder[] {
    return (this.database.db.prepare("SELECT * FROM event_reminders WHERE done=0 ORDER BY id").all() as any[]).map((raw) => this.row(raw));
  }

  delete(id: number) {
    return this.database.db.prepare("DELETE FROM event_reminders WHERE id=?").run(id).changes > 0;
  }

  handle(event: JarvisEvent) {
    if (!["entity.changed", "presence.changed", "device.online", "device.offline"].includes(event.type)) return;
    for (const reminder of this.list()) {
      if (!matchesStateTrigger(reminder.when, event)) continue;
      this.database.db
        .prepare("UPDATE event_reminders SET last_fired_at=?,done=? WHERE id=?")
        .run(new Date().toISOString(), reminder.repeat ? 0 : 1, reminder.id);
      this.events.publish("reminder.fired", { id: `event-${reminder.id}`, text: reminder.text, priority: reminder.priority, because: event.type });
    }
  }

  start() {
    this.unsubscribe ??= this.events.subscribe((event) => this.handle(event));
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
}
