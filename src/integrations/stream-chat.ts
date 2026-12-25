// Live chat and alerts (follows, subs, gifts, raids, bits) from Twitch and Kick.
// Twitch: chat over its IRC WebSocket, follows from EventSub. Kick: the Pusher feed its website uses
// (Kick's official events need a public webhook address, which a home PC does not have).
import WebSocket from "ws";
import type { EventBus } from "../events/event-bus.js";

const UA = "NekoSune-Jarvis/0.1 (self-hosted assistant)";

export interface ChatMessage {
  platform: "twitch" | "kick";
  user: string;
  text: string;
  color?: string;
  at: string;
  /** A question, or it mentions the streamer or Jarvis. */
  highlight: boolean;
}

export type AlertKind = "follow" | "sub" | "resub" | "gift" | "raid" | "bits";

export interface StreamAlert {
  platform: "twitch" | "kick";
  kind: AlertKind;
  user: string;
  /** Months, gifted count, raid viewers or bits. */
  amount?: number;
  message?: string;
  at: string;
  /** What Jarvis says out loud. */
  spoken: string;
}

/** What Jarvis says for an alert. */
export function alertLine(alert: Omit<StreamAlert, "spoken" | "at">): string {
  const where = alert.platform === "kick" ? " on Kick" : "";
  switch (alert.kind) {
    case "follow":
      return `${alert.user} just followed${where}.`;
    case "sub":
      return `${alert.user} just subscribed${where}. Thank you!`;
    case "resub":
      return `${alert.user} resubscribed${where}${alert.amount ? ` for ${alert.amount} months` : ""}.`;
    case "gift":
      return `${alert.user} gifted ${alert.amount ?? 1} sub${(alert.amount ?? 1) === 1 ? "" : "s"}${where}!`;
    case "raid":
      return `${alert.user} is raiding${where}${alert.amount ? ` with ${alert.amount} viewers` : ""}!`;
    case "bits":
      return `${alert.user} cheered ${alert.amount} bits.`;
  }
}

/** Twitch IRC tags ("@a=1;b=2 :prefix CMD #chan :text") into parts. */
export function parseIrc(line: string): { tags: Record<string, string>; prefix: string; command: string; params: string[]; text: string } {
  let rest = line;
  const tags: Record<string, string> = {};
  if (rest.startsWith("@")) {
    const space = rest.indexOf(" ");
    for (const pair of rest.slice(1, space).split(";")) {
      const at = pair.indexOf("=");
      tags[pair.slice(0, at)] = pair.slice(at + 1).replace(/\\s/g, " ").replace(/\\:/g, ";").replace(/\\\\/g, "\\");
    }
    rest = rest.slice(space + 1);
  }
  let prefix = "";
  if (rest.startsWith(":")) {
    const space = rest.indexOf(" ");
    prefix = rest.slice(1, space);
    rest = rest.slice(space + 1);
  }
  const textAt = rest.indexOf(" :");
  const text = textAt >= 0 ? rest.slice(textAt + 2) : "";
  const [command, ...params] = (textAt >= 0 ? rest.slice(0, textAt) : rest).split(" ");
  return { tags, prefix, command, params, text };
}

export class StreamChat {
  readonly messages: ChatMessage[] = [];
  readonly alerts: StreamAlert[] = [];
  private sockets = new Set<WebSocket>();
  private timers = new Set<NodeJS.Timeout>();
  private stopped = true;
  status: Record<"twitch" | "kick", string> = { twitch: "off", kick: "off" };

  constructor(
    private readonly events: EventBus,
    private readonly names: () => string[]
  ) {}

  private highlight(text: string) {
    const lower = text.toLowerCase();
    return /\?\s*$/.test(text) || ["jarvis", ...this.names().map((n) => n.toLowerCase())].some((n) => n && lower.includes(n));
  }

  private addMessage(message: Omit<ChatMessage, "at" | "highlight">) {
    const full: ChatMessage = { ...message, at: new Date().toISOString(), highlight: this.highlight(message.text) };
    this.messages.push(full);
    if (this.messages.length > 300) this.messages.shift();
    this.events.publish("stream.chat", full);
  }

  private addAlert(alert: Omit<StreamAlert, "at" | "spoken">) {
    const full: StreamAlert = { ...alert, at: new Date().toISOString(), spoken: alertLine(alert) };
    this.alerts.push(full);
    if (this.alerts.length > 100) this.alerts.shift();
    this.events.publish("stream.alert", full);
  }

  /** Messages since a time (ISO) or the last n. */
  recent(options: { since?: string; limit?: number; platform?: "twitch" | "kick" } = {}) {
    const since = options.since ? Date.parse(options.since) : 0;
    return this.messages.filter((m) => (!options.platform || m.platform === options.platform) && Date.parse(m.at) >= since).slice(-(options.limit ?? 50));
  }

  stop() {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const socket of this.sockets) socket.close();
    this.sockets.clear();
    this.status = { twitch: "off", kick: "off" };
  }

  private later(run: () => void, ms: number) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.stopped) run();
    }, ms);
    timer.unref?.();
    this.timers.add(timer);
  }

  private track(socket: WebSocket) {
    this.sockets.add(socket);
    socket.on("close", () => this.sockets.delete(socket));
    return socket;
  }

  /** Twitch chat (with subs, raids and bits) for the channel the token belongs to. */
  startTwitch(session: () => Promise<{ token: string; login: string }>) {
    this.stopped = false;
    const connect = async () => {
      let me: { token: string; login: string };
      try {
        me = await session();
      } catch (error) {
        this.status.twitch = `not connected: ${error instanceof Error ? error.message : error}`;
        return this.later(connect, 120_000);
      }
      const socket = this.track(new WebSocket("wss://irc-ws.chat.twitch.tv:443"));
      socket.on("open", () => {
        socket.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
        socket.send(`PASS oauth:${me.token}`);
        socket.send(`NICK ${me.login}`);
        socket.send(`JOIN #${me.login}`);
      });
      socket.on("message", (raw) => {
        for (const line of raw.toString().split("\r\n").filter(Boolean)) {
          const m = parseIrc(line);
          const user = m.tags["display-name"] || m.prefix.split("!")[0];
          if (m.command === "PING") socket.send(`PONG :${m.text}`);
          else if (m.command === "001") this.status.twitch = `connected to #${me.login}`;
          else if (m.command === "NOTICE" && /authentication failed|improperly formatted/i.test(m.text)) {
            this.status.twitch = "Twitch refused the sign-in for chat: connect Twitch again under Accounts";
            socket.close();
          } else if (m.command === "PRIVMSG") {
            this.addMessage({ platform: "twitch", user, text: m.text, color: m.tags.color || undefined });
            if (m.tags.bits) this.addAlert({ platform: "twitch", kind: "bits", user, amount: Number(m.tags.bits), message: m.text });
          } else if (m.command === "USERNOTICE") {
            const kind = m.tags["msg-id"];
            const login = m.tags["msg-param-displayName"] || m.tags["display-name"] || user;
            if (kind === "sub") this.addAlert({ platform: "twitch", kind: "sub", user, message: m.text || undefined });
            else if (kind === "resub") this.addAlert({ platform: "twitch", kind: "resub", user, amount: Number(m.tags["msg-param-cumulative-months"]) || undefined, message: m.text || undefined });
            else if (kind === "submysterygift") this.addAlert({ platform: "twitch", kind: "gift", user, amount: Number(m.tags["msg-param-mass-gift-count"]) || 1 });
            else if (kind === "subgift" && !m.tags["msg-param-community-gift-id"]) this.addAlert({ platform: "twitch", kind: "gift", user, amount: 1 });
            else if (kind === "raid") this.addAlert({ platform: "twitch", kind: "raid", user: login, amount: Number(m.tags["msg-param-viewerCount"]) || undefined });
          }
        }
      });
      socket.on("close", () => {
        if (this.stopped) return;
        if (!this.status.twitch.startsWith("Twitch refused")) this.status.twitch = "reconnecting";
        this.later(connect, 10_000);
      });
      socket.on("error", () => undefined);
    };
    void connect();
  }

  /** Twitch follows over EventSub (needs moderator:read:followers). */
  startTwitchFollows(subscribe: (sessionId: string) => Promise<void>, url = "wss://eventsub.wss.twitch.tv/ws") {
    this.stopped = false;
    const socket = this.track(new WebSocket(url));
    let keepalive: NodeJS.Timeout | undefined;
    let replaced = false;
    const watchdog = (seconds: number) => {
      clearTimeout(keepalive);
      keepalive = setTimeout(() => socket.terminate(), (seconds + 10) * 1000);
      keepalive.unref?.();
    };
    socket.on("message", (raw) => {
      let message: { metadata?: { message_type?: string; subscription_type?: string }; payload?: any };
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const type = message.metadata?.message_type;
      if (type === "session_welcome") {
        watchdog(message.payload.session.keepalive_timeout_seconds ?? 10);
        void subscribe(message.payload.session.id).catch((error) => {
          this.status.twitch += ` (follows off: ${error instanceof Error ? error.message : error})`;
        });
      } else if (type === "session_keepalive") watchdog(10);
      else if (type === "notification" && message.metadata?.subscription_type === "channel.follow") {
        watchdog(10);
        this.addAlert({ platform: "twitch", kind: "follow", user: message.payload.event.user_name });
      } else if (type === "session_reconnect") {
        replaced = true;
        this.startTwitchFollows(subscribe, message.payload.session.reconnect_url);
      }
    });
    socket.on("close", () => {
      clearTimeout(keepalive);
      if (!this.stopped && !replaced) this.later(() => this.startTwitchFollows(subscribe), 30_000);
    });
    socket.on("error", () => undefined);
  }

  /** Kick chat and alerts through the Pusher feed of Kick's website (unofficial; may break if Kick changes it). */
  startKick(channel: () => Promise<{ slug: string }>) {
    this.stopped = false;
    const connect = async () => {
      let ids: { chatroom: number; channel: number };
      try {
        const { slug } = await channel();
        const response = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
          headers: { Accept: "application/json", "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${UA}` },
          signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error(`Kick channel lookup failed (HTTP ${response.status})`);
        const data = (await response.json()) as { id: number; chatroom: { id: number } };
        ids = { chatroom: data.chatroom.id, channel: data.id };
      } catch (error) {
        this.status.kick = `not connected: ${error instanceof Error ? error.message : error}`;
        return this.later(connect, 120_000);
      }
      const socket = this.track(new WebSocket("wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false"));
      socket.on("message", (raw) => {
        let message: { event: string; data?: string; channel?: string };
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (message.event === "pusher:connection_established") {
          for (const name of [`chatrooms.${ids.chatroom}.v2`, `channel.${ids.channel}`, `chatroom_${ids.chatroom}`]) {
            socket.send(JSON.stringify({ event: "pusher:subscribe", data: { auth: "", channel: name } }));
          }
          this.status.kick = "connected (unofficial feed)";
          return;
        }
        if (message.event === "pusher:ping") return socket.send(JSON.stringify({ event: "pusher:pong", data: {} }));
        let data: any = {};
        try {
          data = typeof message.data === "string" ? JSON.parse(message.data) : (message.data ?? {});
        } catch {
          return;
        }
        const event = message.event.replace(/^App\\Events\\/, "");
        if (event === "ChatMessageEvent") {
          this.addMessage({ platform: "kick", user: data.sender?.username ?? "someone", text: String(data.content ?? "").replace(/\[emote:\d+:([^\]]+)\]/g, "$1"), color: data.sender?.identity?.color });
        } else if (event === "FollowersUpdated" && data.followed && data.username) {
          this.addAlert({ platform: "kick", kind: "follow", user: data.username });
        } else if (event === "SubscriptionEvent") {
          this.addAlert({ platform: "kick", kind: (data.months ?? 1) > 1 ? "resub" : "sub", user: data.username ?? "someone", amount: data.months });
        } else if (event === "GiftedSubscriptionsEvent") {
          this.addAlert({ platform: "kick", kind: "gift", user: data.gifter_username ?? "someone", amount: (data.gifted_usernames ?? []).length || 1 });
        } else if (event === "StreamHostEvent") {
          this.addAlert({ platform: "kick", kind: "raid", user: data.host_username ?? "someone", amount: data.number_viewers });
        }
      });
      socket.on("close", () => {
        if (this.stopped) return;
        this.status.kick = "reconnecting";
        this.later(connect, 10_000);
      });
      socket.on("error", () => undefined);
    };
    void connect();
  }
}
