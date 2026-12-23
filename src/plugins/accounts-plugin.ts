import { z } from "zod";
import type { MailAccounts } from "../integrations/mail-accounts.js";
import type { VrChatService, VrcEvent } from "../integrations/vrchat.js";
import { windowsCalendarCreate, windowsCalendarDelete, windowsCalendarEvents } from "../integrations/windows-calendar.js";
import { defineTool, type JarvisPlugin, type JarvisTool } from "./plugin-registry.js";

/** Email over IMAP / SMTP, the Windows calendar, and VRChat. */
export function createAccountsPlugin(options: { mail: MailAccounts; vrchat: VrChatService }): JarvisPlugin {
  const { mail, vrchat } = options;
  return {
    id: "accounts",
    name: "Mail, Windows Calendar and VRChat",
    version: "0.1.0",
    description: "Email from any IMAP / SMTP account, the Windows calendar (every calendar Windows syncs, plus Outlook), and VRChat events and friends.",
    configured: (tool: JarvisTool) =>
      tool.name.startsWith("mail.") ? mail.list().length > 0 : tool.name.startsWith("wincal.") ? process.platform === "win32" : tool.name.startsWith("vrchat.") ? vrchat.signedIn : true,
    tools: [
      defineTool({
        name: "mail.accounts",
        description: "The email accounts set up in Jarvis (IMAP / SMTP), without passwords.",
        capability: "communication.read",
        input: z.object({}),
        async execute() {
          return { accounts: mail.publicList().map((a) => ({ id: a.id, label: a.label, email: a.email, provider: a.provider, canRead: Boolean(a.imap), canSend: Boolean(a.smtp) })) };
        }
      }),
      defineTool({
        name: "mail.list",
        description: "Recent emails in an account's inbox (or another folder): newest first, optionally only unread, or matching words in the sender, subject or body.",
        capability: "communication.read",
        input: z.object({ account: z.string().optional(), folder: z.string().optional(), unread: z.boolean().default(false), search: z.string().max(200).optional(), limit: z.number().int().min(1).max(100).default(15) }),
        async execute(value) {
          return mail.messages(value);
        }
      }),
      defineTool({
        name: "mail.read",
        description: "Read one email (by uid from mail.list) as text, with its attachment names.",
        capability: "communication.read",
        input: z.object({ uid: z.number().int().positive(), account: z.string().optional(), folder: z.string().optional(), markRead: z.boolean().default(false) }),
        async execute({ uid, ...rest }) {
          return mail.read(uid, rest);
        }
      }),
      defineTool({
        name: "mail.folders",
        description: "The folders of an email account.",
        capability: "communication.read",
        input: z.object({ account: z.string().optional() }),
        async execute({ account }) {
          return { folders: await mail.folders(account) };
        }
      }),
      defineTool({
        name: "mail.send",
        description: "Send an email from one of the accounts (SMTP). For a reply, pass inReplyTo with the original's messageId to keep the thread.",
        capability: "communication.send",
        input: z.object({ account: z.string().optional(), to: z.string().min(3), cc: z.string().optional(), bcc: z.string().optional(), subject: z.string().max(400), text: z.string().max(100_000), inReplyTo: z.string().optional() }),
        async execute(value) {
          return mail.send(value);
        }
      }),
      defineTool({
        name: "mail.update",
        description: "Mark an email read or unread, flag it, or move it to another folder (such as Archive or Trash).",
        capability: "communication.send",
        input: z.object({ uid: z.number().int().positive(), account: z.string().optional(), folder: z.string().optional(), seen: z.boolean().optional(), flagged: z.boolean().optional(), moveTo: z.string().optional() }),
        async execute({ uid, account, folder, ...change }) {
          return mail.flag(uid, change, { account, folder });
        }
      }),
      defineTool({
        name: "wincal.events",
        description: "Events in the Windows calendar: every calendar Windows Calendar syncs (Outlook.com, Microsoft 365, Google, iCloud...) plus classic Outlook when it is open. Defaults to the next 7 days.",
        capability: "calendar.read",
        input: z.object({ from: z.string().optional().describe("ISO date or time to start from; default now"), days: z.number().min(0.1).max(366).default(7), outlook: z.boolean().default(true) }),
        async execute({ from, days, outlook }) {
          const start = from ? new Date(from) : new Date();
          if (Number.isNaN(start.getTime())) throw new Error("from must be a date");
          return { from: start.toISOString(), days, events: await windowsCalendarEvents(start, days * 24, outlook) };
        }
      }),
      defineTool({
        name: "wincal.create",
        description: "Add an event to the Windows calendar (in a calendar called Jarvis, shown with the others in Windows Calendar).",
        capability: "calendar.write",
        input: z.object({ title: z.string().min(1).max(255), start: z.string().describe("ISO date and time"), minutes: z.number().int().min(1).max(60 * 24 * 14).default(60), allDay: z.boolean().default(false), location: z.string().max(255).optional(), details: z.string().max(4000).optional(), reminderMinutes: z.number().int().min(0).max(60 * 24 * 7).optional() }),
        async execute({ start, ...rest }) {
          const when = new Date(start);
          if (Number.isNaN(when.getTime())) throw new Error("start must be a date and time");
          return windowsCalendarCreate({ ...rest, start: when });
        }
      }),
      defineTool({
        name: "wincal.delete",
        description: "Remove an event Jarvis added to the Windows calendar (only from its own Jarvis calendar).",
        capability: "calendar.write",
        input: z.object({ id: z.string().min(1) }),
        async execute({ id }) {
          return windowsCalendarDelete(id);
        }
      }),
      defineTool({
        name: "vrchat.status",
        description: "Whether Jarvis is signed in to VRChat, and as whom.",
        capability: "vrchat.read",
        input: z.object({}),
        async execute() {
          const s = vrchat.status();
          return { signedIn: s.signedIn, user: s.user?.displayName ?? null };
        }
      }),
      defineTool({
        name: "vrchat.events",
        description: "VRChat events: from groups you follow (default), featured events, the whole calendar for a month, or a search by words. Times are UTC.",
        capability: "vrchat.read",
        input: z.object({ which: z.enum(["following", "featured", "calendar", "search"]).default("following"), query: z.string().max(100).optional(), month: z.string().optional().describe("Any date in the month, e.g. 2027-01-01"), upcomingOnly: z.boolean().default(true), limit: z.number().int().min(1).max(100).default(25) }),
        async execute({ upcomingOnly, ...rest }) {
          const now = new Date().toISOString();
          const events = (await vrchat.events(rest)).filter((e: VrcEvent) => !upcomingOnly || e.endsAt >= now);
          return { events };
        }
      }),
      defineTool({
        name: "vrchat.friends",
        description: "VRChat friends online now, with their status.",
        capability: "vrchat.read",
        input: z.object({ limit: z.number().int().min(1).max(100).default(50) }),
        async execute({ limit }) {
          return { online: await vrchat.friendsOnline(limit) };
        }
      })
    ]
  };
}

/**
 * Every 10 minutes, while signed in, tells the owner when an event from a followed
 * VRChat group starts within `minutesBefore` minutes (once per event).
 */
export function startVrchatReminders(vrchat: VrChatService, minutesBefore: number, notify: (event: VrcEvent, minutes: number) => void) {
  const told = new Set<string>();
  const check = async () => {
    if (!vrchat.signedIn || minutesBefore <= 0) return;
    try {
      const now = Date.now();
      for (const event of await vrchat.events({ which: "following", limit: 50 })) {
        const starts = Date.parse(event.startsAt);
        const key = `${event.id}@${event.startsAt}`;
        if (starts > now && starts - now <= minutesBefore * 60_000 && !told.has(key)) {
          told.add(key);
          notify(event, Math.round((starts - now) / 60_000));
        }
      }
    } catch {
      // Offline or rate limited: try again next time.
    }
  };
  const timer = setInterval(check, 10 * 60_000);
  timer.unref?.();
  setTimeout(check, 60_000).unref?.();
  return () => clearInterval(timer);
}
