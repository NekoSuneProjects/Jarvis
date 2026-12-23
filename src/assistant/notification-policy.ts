export const PRIORITIES = ["low", "normal", "high", "critical"] as const;
export type Priority = (typeof PRIORITIES)[number];

export function priorityRank(priority: unknown): number {
  const index = PRIORITIES.indexOf(String(priority) as Priority);
  return index === -1 ? 1 : index;
}

export function atLeast(priority: unknown, minimum: Priority): boolean {
  return priorityRank(priority) >= priorityRank(minimum);
}

export interface QuietHours {
  /** HH:MM */
  start: string;
  /** HH:MM; may be earlier than start, for a window that crosses midnight. */
  end: string;
}

/** Reads "22:00-07:00". Empty or invalid text means no quiet hours. */
export function parseQuietHours(text: string): QuietHours | null {
  const match = /^\s*([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)\s*$/.exec(text ?? "");
  if (!match) return null;
  return { start: `${match[1]}:${match[2]}`, end: `${match[3]}:${match[4]}` };
}

const minutes = (text: string) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};

export function inQuietHours(quiet: QuietHours | null, date = new Date()): boolean {
  if (!quiet) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  const start = minutes(quiet.start);
  const end = minutes(quiet.end);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export type ReadAloud = "off" | "critical" | "high" | "all";

export interface NotificationPolicy {
  quietHours: QuietHours | null;
  readAloud: ReadAloud;
}

/**
 * Whether a notification may interrupt (desktop pop-up, or speech) now. During quiet
 * hours only critical notifications do. They are still saved and listed either way.
 */
export function mayInterrupt(policy: NotificationPolicy, priority: unknown, date = new Date()): boolean {
  return !inQuietHours(policy.quietHours, date) || priorityRank(priority) >= priorityRank("critical");
}

export function shouldReadAloud(policy: NotificationPolicy, priority: unknown, date = new Date()): boolean {
  if (policy.readAloud === "off") return false;
  const minimum: Priority = policy.readAloud === "all" ? "low" : policy.readAloud;
  return atLeast(priority, minimum) && mayInterrupt(policy, priority, date);
}
