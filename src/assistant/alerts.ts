import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { AssistantStore } from "./store.js";
import { mayInterrupt, type NotificationPolicy } from "./notification-policy.js";

export interface Announcement {
  text: string;
  /** Satellite name, or null for all of them. */
  device: string | null;
  chime: boolean;
  repeat: number;
  /** An alarm's chosen sound, for satellites that have it. */
  sound?: string;
  /** Satellites ring alarms and timers until stopped, and speak the rest once. */
  kind?: "alarm" | "timer" | "reminder" | "announcement";
}

export function announce(
  events: EventBus,
  announcement: Partial<Announcement> & { text: string }
): void {
  events.publish<Announcement>("voice.announce", {
    device: null,
    chime: true,
    repeat: 1,
    ...announcement
  });
}

/** Turns fired alarms, timers and reminders into notifications and speech. */
export class AlertService {
  private unsubscribe?: () => void;

  constructor(
    private readonly store: AssistantStore,
    private readonly events: EventBus,
    private readonly desktopNotify: (title: string, body: string) => Promise<void>,
    private readonly policy: () => NotificationPolicy | undefined = () => undefined
  ) {}

  start(): void {
    this.unsubscribe ??= this.events.subscribe((event) => this.handle(event));
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private handle(event: JarvisEvent): void {
    const { name = "", text = "", sound, priority } = event.payload as {
      name?: string;
      text?: string;
      sound?: string | null;
      priority?: string;
    };
    switch (event.type) {
      case "timer.finished":
        return this.raise("Timer", name === "Timer" ? "Your timer has finished." : `Your ${name} timer has finished.`, 2, "high", {
          kind: "timer"
        });
      case "alarm.fired":
        return this.raise("Alarm", name === "Alarm" ? "Your alarm is going off." : `Alarm: ${name}.`, 3, "high", {
          sound,
          kind: "alarm"
        });
      case "reminder.fired":
        // Reminders keep their priority, so quiet hours can hush all but critical ones.
        return this.raise("Reminder", `Reminder: ${text}`, 1, priority === "critical" ? "critical" : "high", {
          quietPriority: priority ?? "normal",
          kind: "reminder"
        });
    }
  }

  private raise(
    title: string,
    text: string,
    repeat: number,
    priority: string,
    options: { sound?: string | null; quietPriority?: string; kind?: Announcement["kind"] } = {}
  ): void {
    const notification = this.store.createNotification(title, text, priority, "assistant");
    this.events.publish("notification.created", notification);
    // Alarms and timers were set on purpose, so they sound even in quiet hours.
    const policy = this.policy();
    if (options.quietPriority !== undefined && policy && !mayInterrupt(policy, options.quietPriority)) return;
    announce(this.events, {
      text,
      repeat,
      ...(options.kind ? { kind: options.kind } : {}),
      ...(options.sound ? { sound: options.sound } : {})
    });
    // Optional extra: machines without a desktop cannot show it.
    this.desktopNotify(title, text).catch(() => {});
  }
}
