import type { ImapFlow } from "imapflow";
// Heavy libraries load on first use, so the Core starts faster.

/**
 * Email over IMAP (reading) and SMTP (sending), for any provider: a custom
 * server, or presets for Gmail, Yahoo, iCloud, Zoho, Fastmail, GMX, AOL, Proton
 * Mail Bridge and more. Passwords (usually an app password) are kept encrypted
 * in the vault, never in the settings or sent to the AI.
 *
 * Microsoft (Outlook.com, Hotmail, Microsoft 365) no longer accepts passwords
 * for IMAP or SMTP; it needs a Microsoft sign-in (OAuth), set up separately.
 */

export interface MailServer {
  host: string;
  port: number;
  /** true: TLS from the start (993, 465). false: STARTTLS or plain (587, 143, 1025). */
  secure: boolean;
}

export interface MailAccount {
  id: string;
  label: string;
  provider: string;
  email: string;
  /** The sign-in name, when it differs from the address. */
  username?: string;
  fromName?: string;
  imap?: MailServer;
  smtp?: MailServer;
  /** Accept self-signed certificates (Proton Mail Bridge, home servers). */
  allowSelfSigned?: boolean;
}

export const MAIL_PRESETS: Record<string, { label: string; domains?: string[]; imap?: MailServer; smtp: MailServer; note?: string; allowSelfSigned?: boolean }> = {
  gmail: { label: "Gmail", domains: ["gmail.com", "googlemail.com"], imap: { host: "imap.gmail.com", port: 993, secure: true }, smtp: { host: "smtp.gmail.com", port: 465, secure: true }, note: "Use an app password (Google Account > Security > App passwords; needs 2-Step Verification)." },
  yahoo: { label: "Yahoo Mail", domains: ["yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "ymail.com", "rocketmail.com"], imap: { host: "imap.mail.yahoo.com", port: 993, secure: true }, smtp: { host: "smtp.mail.yahoo.com", port: 465, secure: true }, note: "Use an app password (Yahoo Account security > Generate app password)." },
  icloud: { label: "iCloud Mail", domains: ["icloud.com", "me.com", "mac.com"], imap: { host: "imap.mail.me.com", port: 993, secure: true }, smtp: { host: "smtp.mail.me.com", port: 587, secure: false }, note: "Use an app-specific password from account.apple.com." },
  zoho: { label: "Zoho Mail", domains: ["zoho.com", "zohomail.com"], imap: { host: "imap.zoho.com", port: 993, secure: true }, smtp: { host: "smtp.zoho.com", port: 465, secure: true }, note: "EU accounts use imap.zoho.eu / smtp.zoho.eu." },
  fastmail: { label: "Fastmail", domains: ["fastmail.com", "fastmail.fm"], imap: { host: "imap.fastmail.com", port: 993, secure: true }, smtp: { host: "smtp.fastmail.com", port: 465, secure: true }, note: "Use an app password." },
  gmx: { label: "GMX", domains: ["gmx.com", "gmx.net", "gmx.de", "gmx.co.uk"], imap: { host: "imap.gmx.com", port: 993, secure: true }, smtp: { host: "mail.gmx.com", port: 587, secure: false } },
  aol: { label: "AOL Mail", domains: ["aol.com", "aim.com"], imap: { host: "imap.aol.com", port: 993, secure: true }, smtp: { host: "smtp.aol.com", port: 465, secure: true }, note: "Use an app password." },
  proton: { label: "Proton Mail (Bridge)", domains: ["proton.me", "protonmail.com", "pm.me"], imap: { host: "127.0.0.1", port: 1143, secure: false }, smtp: { host: "127.0.0.1", port: 1025, secure: false }, note: "Needs Proton Mail Bridge running; use the Bridge password it shows.", allowSelfSigned: true },
  custom: { label: "Custom server", imap: { host: "", port: 993, secure: true }, smtp: { host: "", port: 587, secure: false } },
  "smtp-only": { label: "SMTP only (sending)", smtp: { host: "", port: 587, secure: false }, note: "For a relay such as Brevo, Mailgun, SendGrid or your own server." }
};

/** Adds what to do to the errors providers give when mail apps are not allowed in yet. */
export function mailHelp(message: string, account: Pick<MailAccount, "imap" | "smtp">): string {
  const host = `${account.imap?.host ?? ""} ${account.smtp?.host ?? ""}`.toLowerCase();
  if (/enable imap|imap.*(disabled|not enabled)/i.test(message) && /zoho/.test(host)) {
    return `${message}. Zoho turns IMAP off until you switch it on: in Zoho Mail open Settings > Mail Accounts > IMAP and tick IMAP Access, then Save (it can take a few minutes). If the option is missing, the organisation admin turns it on in the Zoho Mail Admin Console > Users > (the user) > Mail Accounts > IMAP. With two-factor sign-in on, use an app password from accounts.zoho.com > Security > App Passwords.`;
  }
  if (/enable imap|imap.*(disabled|not enabled)/i.test(message)) return `${message}. Turn on IMAP access in your mail provider's settings, then test again.`;
  if (/application-specific password|app password|web login required|InvalidSecondFactor/i.test(message)) return `${message}. This account needs an app password instead of your normal password: make one in your account's security settings.`;
  if (/authenticat|invalid credentials|login failed|535/i.test(message) && /zoho/.test(host)) return `${message}. Check the password (an app password if two-factor sign-in is on). Accounts in Zoho's EU, India or Australia data centres use imap.zoho.eu / .in / .com.au instead of .com.`;
  return message;
}

export interface MailSummary {
  uid: number;
  from: string;
  to: string;
  subject: string;
  date: string;
  seen: boolean;
  flagged: boolean;
}

export class MailAccounts {
  constructor(
    private readonly settings: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void },
    private readonly vault: { get(name: string): string | undefined; set(name: string, value: string): void; delete(name: string): void }
  ) {}

  list(): MailAccount[] {
    return this.settings.get<MailAccount[]>("mail.accounts", []);
  }

  get(id?: string): MailAccount {
    const all = this.list();
    const account = id ? all.find((a) => a.id === id || a.email.toLowerCase() === id.toLowerCase() || a.label.toLowerCase() === id.toLowerCase()) : all[0];
    if (!account) throw new Error(all.length ? `No mail account "${id}". Accounts: ${all.map((a) => a.label).join(", ")}` : "No mail account is set up. Add one on the Email & Calendar page.");
    return account;
  }

  /** Adds or updates an account. The password goes to the vault; leave it out to keep the saved one. */
  save(input: Omit<MailAccount, "id"> & { id?: string; password?: string }) {
    const preset = MAIL_PRESETS[input.provider] ?? MAIL_PRESETS.custom;
    const id = input.id || input.email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const account: MailAccount = {
      id,
      label: input.label || input.email,
      provider: input.provider,
      email: input.email.trim(),
      username: input.username?.trim() || undefined,
      fromName: input.fromName?.trim() || undefined,
      imap: input.imap?.host ? input.imap : preset.imap?.host ? preset.imap : undefined,
      smtp: input.smtp?.host ? input.smtp : preset.smtp.host ? preset.smtp : undefined,
      allowSelfSigned: input.allowSelfSigned ?? preset.allowSelfSigned
    };
    if (!account.smtp && !account.imap) throw new Error("Give the IMAP or SMTP server for a custom account");
    if (input.password) this.vault.set(`mail.${id}.password`, input.password);
    else if (!this.vault.get(`mail.${id}.password`)) throw new Error("A password (or app password) is needed");
    this.settings.set("mail.accounts", [...this.list().filter((a) => a.id !== id), account]);
    return account;
  }

  remove(id: string) {
    const account = this.get(id);
    this.settings.set("mail.accounts", this.list().filter((a) => a.id !== account.id));
    this.vault.delete(`mail.${account.id}.password`);
    return { removed: account.label };
  }

  private auth(account: MailAccount) {
    const pass = this.vault.get(`mail.${account.id}.password`);
    if (!pass) throw new Error(`No password saved for ${account.label}`);
    return { user: account.username || account.email, pass };
  }

  private async imap<T>(account: MailAccount, work: (client: ImapFlow) => Promise<T>): Promise<T> {
    if (!account.imap) throw new Error(`${account.label} is set up for sending only (no IMAP server)`);
    const Imap = (await import("imapflow")).ImapFlow;
    const client = new Imap({
      host: account.imap.host,
      port: account.imap.port,
      secure: account.imap.secure,
      auth: this.auth(account),
      logger: false,
      tls: account.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
      socketTimeout: 60_000
    });
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.logout().catch(() => client.close());
    }
  }

  private async transport(account: MailAccount) {
    if (!account.smtp) throw new Error(`${account.label} has no SMTP server for sending`);
    const nodemailer = (await import("nodemailer")).default;
    return nodemailer.createTransport({
      host: account.smtp.host,
      port: account.smtp.port,
      secure: account.smtp.secure,
      requireTLS: !account.smtp.secure && account.smtp.port === 587,
      auth: this.auth(account),
      tls: account.allowSelfSigned ? { rejectUnauthorized: false } : undefined
    });
  }

  /** Checks the IMAP and SMTP sign-ins without reading or sending anything. */
  async test(id: string) {
    const account = this.get(id);
    const result: { imap?: string; smtp?: string } = {};
    if (account.imap) {
      try {
        result.imap = await this.imap(account, async (c) => {
          const status = await c.status("INBOX", { messages: true, unseen: true });
          return `ok (${status ? (status.unseen ?? 0) : 0} unread)`;
        });
      } catch (error) {
        result.imap = `failed: ${mailHelp(error instanceof Error ? (error as any).responseText ?? error.message : String(error), account)}`;
      }
    }
    if (account.smtp) {
      try {
        await (await this.transport(account)).verify();
        result.smtp = "ok";
      } catch (error) {
        result.smtp = `failed: ${mailHelp(error instanceof Error ? error.message : String(error), account)}`;
      }
    }
    return result;
  }

  async folders(id?: string) {
    const account = this.get(id);
    return this.imap(account, async (c) => (await c.list()).map((f) => ({ path: f.path, name: f.name, specialUse: f.specialUse ?? null })));
  }

  /** Newest messages first; `search` matches sender, subject or body text, `unread` only unread ones. */
  async messages(options: { account?: string; folder?: string; limit?: number; unread?: boolean; search?: string } = {}): Promise<{ account: string; folder: string; messages: MailSummary[] }> {
    const account = this.get(options.account);
    const folder = options.folder || "INBOX";
    const limit = Math.min(options.limit ?? 15, 100);
    const messages = await this.imap(account, async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        const query: Record<string, unknown> = {};
        if (options.unread) query.seen = false;
        if (options.search) query.or = [{ from: options.search }, { subject: options.search }, { body: options.search }];
        const found = Object.keys(query).length ? ((await c.search(query, { uid: true })) || []) : null;
        let uids: number[];
        if (found) uids = found.slice(-limit);
        else {
          const total = (c.mailbox && typeof c.mailbox === "object" ? c.mailbox.exists : 0) || 0;
          if (!total) return [];
          const from = Math.max(1, total - limit + 1);
          uids = [];
          for await (const m of c.fetch(`${from}:*`, { uid: true })) uids.push(m.uid);
        }
        if (!uids.length) return [];
        const out: MailSummary[] = [];
        for await (const m of c.fetch(uids, { envelope: true, flags: true, uid: true }, { uid: true })) {
          const env = m.envelope;
          const addr = (list?: Array<{ name?: string; address?: string }>) => (list ?? []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(", ");
          out.push({
            uid: m.uid,
            from: addr(env?.from as any),
            to: addr(env?.to as any),
            subject: env?.subject ?? "(no subject)",
            date: env?.date ? new Date(env.date).toISOString() : "",
            seen: m.flags?.has("\\Seen") ?? false,
            flagged: m.flags?.has("\\Flagged") ?? false
          });
        }
        return out.sort((a, b) => b.date.localeCompare(a.date));
      } finally {
        lock.release();
      }
    });
    return { account: account.label, folder, messages };
  }

  /** One message as text (the AI reads this; attachments are listed, not opened). */
  async read(uid: number, options: { account?: string; folder?: string; markRead?: boolean } = {}) {
    const account = this.get(options.account);
    const folder = options.folder || "INBOX";
    return this.imap(account, async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        const message = await c.fetchOne(String(uid), { source: true }, { uid: true });
        if (!message || !message.source) throw new Error(`No message ${uid} in ${folder}`);
        const { simpleParser } = await import("mailparser");
        const mail = await simpleParser(message.source);
        if (options.markRead) await c.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
        return {
          uid,
          from: mail.from?.text ?? "",
          to: Array.isArray(mail.to) ? mail.to.map((t) => t.text).join(", ") : (mail.to?.text ?? ""),
          cc: Array.isArray(mail.cc) ? mail.cc.map((t) => t.text).join(", ") : (mail.cc?.text ?? ""),
          subject: mail.subject ?? "",
          date: mail.date?.toISOString() ?? "",
          messageId: mail.messageId ?? null,
          text: (mail.text || String(mail.html || "").replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ")).replace(/\n{3,}/g, "\n\n").slice(0, 20_000),
          attachments: mail.attachments.map((a) => ({ name: a.filename ?? "attachment", type: a.contentType, size: a.size }))
        };
      } finally {
        lock.release();
      }
    });
  }

  async flag(uid: number, change: { seen?: boolean; flagged?: boolean; moveTo?: string }, options: { account?: string; folder?: string } = {}) {
    const account = this.get(options.account);
    const folder = options.folder || "INBOX";
    return this.imap(account, async (c) => {
      const lock = await c.getMailboxLock(folder);
      try {
        const id = String(uid);
        if (change.seen !== undefined) await (change.seen ? c.messageFlagsAdd(id, ["\\Seen"], { uid: true }) : c.messageFlagsRemove(id, ["\\Seen"], { uid: true }));
        if (change.flagged !== undefined) await (change.flagged ? c.messageFlagsAdd(id, ["\\Flagged"], { uid: true }) : c.messageFlagsRemove(id, ["\\Flagged"], { uid: true }));
        if (change.moveTo) await c.messageMove(id, change.moveTo, { uid: true });
        return { ok: true };
      } finally {
        lock.release();
      }
    });
  }

  /** Sends an email; a reply keeps the thread (inReplyTo is the original's messageId). */
  async send(message: { account?: string; to: string; cc?: string; bcc?: string; subject: string; text: string; html?: string; inReplyTo?: string }) {
    const account = this.get(message.account);
    const info = await (await this.transport(account)).sendMail({
      from: account.fromName ? `"${account.fromName.replace(/"/g, "")}" <${account.email}>` : account.email,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      html: message.html,
      inReplyTo: message.inReplyTo,
      references: message.inReplyTo
    });
    return { ok: true, account: account.label, messageId: info.messageId, accepted: info.accepted, rejected: info.rejected };
  }

  /** Accounts as shown to the app: never the password. */
  publicList() {
    return this.list().map((a) => ({ ...a, hasPassword: Boolean(this.vault.get(`mail.${a.id}.password`)) }));
  }
}
