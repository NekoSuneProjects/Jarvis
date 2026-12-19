import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { AssistantStore } from "./store.js";

export interface Announcement {
  text: string;
  /** Satellite name, or null for all of them. */
  device: string | null;
  chime: boolean;
  repeat: number;
}

export function announce(
  events: EventBus,
  announcement: Partial<Announcement> & { text: string },
): void {
  events.publish<Announcement>("voice.announce", {
    device: null,
    chime: true,
    repeat: 1,
    ...announcement,
  });
}

/** Turns fired alarms, timers and reminders into notifications and speech. */
export class AlertService {
  private unsubscribe?: () => void;

  constructor(
    private readonly store: AssistantStore,
    private readonly events: EventBus,
    private readonly desktopNotify: (
      title: string,
      body: string,
    ) => Promise<void>,
  ) {}

  start(): void {
    this.unsubscribe ??= this.events.subscribe((event) => this.handle(event));
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private handle(event: JarvisEvent): void {
    const { name = "", text = "" } = event.payload as {
      name?: string;
      text?: string;
    };
    switch (event.type) {
      case "timer.finished":
        return this.raise(
          "Timer",
          name === "Timer"
            ? "Your timer has finished."
            : `Your ${name} timer has finished.`,
          2,
        );
      case "alarm.fired":
        return this.raise(
          "Alarm",
          name === "Alarm" ? "Your alarm is going off." : `Alarm: ${name}.`,
          3,
        );
      case "reminder.fired":
        return this.raise("Reminder", `Reminder: ${text}`, 1);
    }
  }

  private raise(title: string, text: string, repeat: number): void {
    const notification = this.store.createNotification(
      title,
      text,
      "high",
      "assistant",
    );
    this.events.publish("notification.created", notification);
    announce(this.events, { text, repeat });
    // Optional extra: machines without a desktop cannot show it.
    this.desktopNotify(title, text).catch(() => {});
  }
}
