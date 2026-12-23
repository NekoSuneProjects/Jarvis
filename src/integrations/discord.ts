const API = "https://discord.com/api/v10";

export interface DiscordMessageSummary {
  id: string;
  channelId: string;
  author: string;
  authorId: string;
  content: string;
  at: string;
  link?: string;
}

/** Message fields to the short form the AI sees. */
export function simplifyMessage(message: any, guildId?: string): DiscordMessageSummary {
  return {
    id: message.id,
    channelId: message.channel_id,
    author: message.author?.global_name ?? message.author?.username ?? "unknown",
    authorId: message.author?.id ?? "",
    content: String(message.content ?? "").slice(0, 1500) + (message.attachments?.length ? ` [${message.attachments.length} attachment(s)]` : ""),
    at: message.timestamp,
    ...(guildId ? { link: `https://discord.com/channels/${guildId}/${message.channel_id}/${message.id}` } : {})
  };
}

const TEXT_CHANNELS = new Set([0, 5, 11, 12]);

export class DiscordIntegration {
  private botId?: string;

  constructor(private readonly botToken: () => string) {}

  get configured() {
    return Boolean(this.botToken());
  }

  private async request(path: string, init: RequestInit = {}): Promise<any> {
    if (!this.botToken()) throw new Error("Discord bot token is not configured");
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(`${API}${path}`, {
        ...init,
        headers: {
          authorization: `Bot ${this.botToken()}`,
          "content-type": "application/json",
          "user-agent": "NekoSuneJarvis/0.1",
          ...(init.headers ?? {})
        },
        signal: AbortSignal.timeout(15000)
      });
      // Discord asks clients to wait when they are rate limited.
      if (response.status === 429 && attempt < 2) {
        const body = (await response.json().catch(() => ({}))) as { retry_after?: number };
        await new Promise((resolve) => setTimeout(resolve, Math.min(5, body.retry_after ?? 1) * 1000));
        continue;
      }
      if (response.status === 204) return null;
      if (response.status === 403) throw new Error("Discord says the bot is not allowed to do that here (check its channel permissions)");
      if (!response.ok) throw new Error(`Discord HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
      return response.json();
    }
  }

  me() {
    return this.request("/users/@me");
  }

  async id(): Promise<string> {
    this.botId ??= (await this.me()).id;
    return this.botId!;
  }

  guilds() {
    return this.request("/users/@me/guilds");
  }

  channels(guildId: string) {
    return this.request(`/guilds/${encodeURIComponent(guildId)}/channels`);
  }

  messages(channelId: string, limit = 25, before?: string) {
    return this.request(`/channels/${encodeURIComponent(channelId)}/messages?limit=${limit}${before ? `&before=${before}` : ""}`);
  }

  send(channelId: string, content: string, replyTo?: string) {
    return this.request(`/channels/${encodeURIComponent(channelId)}/messages`, {
      method: "POST",
      body: JSON.stringify({
        content,
        allowed_mentions: { parse: ["users"], replied_user: true },
        ...(replyTo ? { message_reference: { message_id: replyTo, channel_id: channelId, fail_if_not_exists: false } } : {})
      })
    });
  }

  /** The DM channel with a user; Discord returns the existing one if there is one. */
  async dmChannel(userId: string): Promise<string> {
    const channel = await this.request("/users/@me/channels", { method: "POST", body: JSON.stringify({ recipient_id: userId }) });
    return channel.id;
  }

  async sendDm(userId: string, content: string) {
    const channel = await this.dmChannel(userId);
    return simplifyMessage(await this.send(channel, content));
  }

  async readDms(userId: string, limit = 25) {
    const channel = await this.dmChannel(userId);
    return ((await this.messages(channel, limit)) as any[]).map((message) => simplifyMessage(message));
  }

  /** Text channels to look through: the given ones, or every text channel of every server, up to a limit. */
  async textChannels(channelIds: string[] = [], maxChannels = 30): Promise<Array<{ id: string; guildId?: string; name?: string }>> {
    if (channelIds.length) return channelIds.map((id) => ({ id }));
    const found: Array<{ id: string; guildId: string; name: string }> = [];
    for (const guild of (await this.guilds()) as any[]) {
      for (const channel of (await this.channels(guild.id)) as any[]) {
        if (TEXT_CHANNELS.has(channel.type)) found.push({ id: channel.id, guildId: guild.id, name: channel.name });
        if (found.length >= maxChannels) return found;
      }
    }
    return found;
  }

  /**
   * Searches recent messages for text. Bots cannot use Discord's own search, so this reads
   * the latest messages of each channel and filters them.
   */
  async search(query: string, options: { channelIds?: string[]; perChannel?: number; author?: string } = {}) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const results: DiscordMessageSummary[] = [];
    const channels = await this.textChannels(options.channelIds);
    for (const channel of channels) {
      const messages = (await this.messages(channel.id, Math.min(options.perChannel ?? 100, 100)).catch(() => [])) as any[];
      for (const message of messages) {
        const text = String(message.content ?? "").toLowerCase();
        if (!words.every((word) => text.includes(word))) continue;
        if (options.author && !`${message.author?.username} ${message.author?.global_name ?? ""} ${message.author?.id}`.toLowerCase().includes(options.author.toLowerCase())) continue;
        results.push(simplifyMessage(message, channel.guildId));
      }
    }
    return { query, channelsSearched: channels.length, results: results.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50) };
  }

  /** Recent messages that mention a user (the bot if none is given), the user's roles, or everyone. */
  async mentions(options: { userId?: string; channelIds?: string[]; sinceHours?: number; perChannel?: number } = {}) {
    const userId = options.userId || (await this.id());
    const since = Date.now() - (options.sinceHours ?? 24) * 3_600_000;
    const found: DiscordMessageSummary[] = [];
    for (const channel of await this.textChannels(options.channelIds)) {
      const messages = (await this.messages(channel.id, Math.min(options.perChannel ?? 50, 100)).catch(() => [])) as any[];
      for (const message of messages) {
        if (Date.parse(message.timestamp) < since) continue;
        const mentioned =
          (message.mentions ?? []).some((user: any) => user.id === userId) ||
          message.mention_everyone ||
          message.referenced_message?.author?.id === userId;
        if (mentioned && message.author?.id !== userId) found.push(simplifyMessage(message, channel.guildId));
      }
    }
    return found.sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Which voice channel a user is in, on each server the bot shares with them. */
  async voicePresence(userId?: string) {
    const target = userId || "@me";
    const where: Array<{ guild: string; channelId: string; muted: boolean; deafened: boolean }> = [];
    for (const guild of (await this.guilds()) as any[]) {
      const state = await this.request(`/guilds/${guild.id}/voice-states/${target}`).catch(() => null);
      if (state?.channel_id) {
        where.push({ guild: guild.name, channelId: state.channel_id, muted: Boolean(state.self_mute || state.mute), deafened: Boolean(state.self_deaf || state.deaf) });
      }
    }
    return { inVoice: where.length > 0, channels: where };
  }
}
