// Twitch and Kick: read and change the stream title, game (category) and tags.
import type { TokenSource } from "../security/oauth.js";
import { FALLBACK_CATEGORIES, TITLE_LIMITS, cleanTags, gameNameVariants, matchGame, splitTitle } from "./stream-titles.js";

const UA = "NekoSune-Jarvis/0.1 (self-hosted assistant)";

export type StreamPlatformId = "twitch" | "kick";

export interface StreamInfo {
  platform: StreamPlatformId;
  channel: string;
  title: string;
  /** The title's parts (split at "|") and its !commands, for editing one part. */
  parts: string[];
  commands: string[];
  titleLimit: number;
  game: string | null;
  tags: string[];
  live?: boolean;
  viewers?: number | null;
  startedAt?: string | null;
}

export interface Category {
  id: string;
  name: string;
}

export interface StreamPlatform {
  readonly id: StreamPlatformId;
  readonly name: string;
  readonly configured: boolean;
  readonly titleLimit: number;
  info(): Promise<StreamInfo>;
  searchCategories(query: string): Promise<Category[]>;
  apply(change: { title?: string; categoryId?: string; tags?: string[] }): Promise<void>;
}

export interface FoundCategory extends Category {
  /** True when the game was not found and a fallback such as Just Chatting is used. */
  fallback: boolean;
}

/**
 * The platform's category for a game, trying the ways it may be written ("GTA 6", "GTA VI",
 * "Grand Theft Auto VI"). Falls back to Just Chatting (or Chatting, or Other) when it is not listed.
 */
export async function findCategory(platform: StreamPlatform, game: string): Promise<FoundCategory> {
  for (const variant of gameNameVariants(game)) {
    const results = await platform.searchCategories(variant).catch(() => [] as Category[]);
    const hit = matchGame(results, game) ?? matchGame(results, variant);
    if (hit) return { ...hit, fallback: false };
  }
  for (const name of FALLBACK_CATEGORIES) {
    const results = await platform.searchCategories(name).catch(() => [] as Category[]);
    const hit = results.find((r) => r.name.toLowerCase() === name.toLowerCase());
    if (hit) return { ...hit, fallback: true };
  }
  throw new Error(`${platform.name} has no category for "${game}", and no Just Chatting either`);
}

const describe = (platform: StreamPlatformId, channel: string, title: string, game: string | null, tags: string[], live: boolean | undefined, viewers: number | null = null, startedAt: string | null = null): StreamInfo => {
  const { parts, commands } = splitTitle(title);
  return { platform, channel, title, parts, commands, titleLimit: TITLE_LIMITS[platform], game, tags, live, viewers, startedAt };
};

/** Permissions a platform needs for everything Jarvis does; signing in again adds them. */
export const WANTED_SCOPES: Record<StreamPlatformId, string[]> = {
  twitch: ["channel:manage:broadcast", "chat:read", "user:write:chat", "moderator:read:followers", "clips:edit"],
  kick: ["channel:write", "chat:write"]
};

async function readJson(response: Response, what: string) {
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = {};
  }
  if (!response.ok) {
    const b = body as { message?: string; error?: string };
    throw new Error(`${what} failed (HTTP ${response.status}): ${b.message || b.error || text.slice(0, 200) || "no details"}`);
  }
  return body as Record<string, unknown>;
}

export class TwitchChannel implements StreamPlatform {
  readonly id = "twitch" as const;
  readonly name = "Twitch";
  readonly titleLimit = TITLE_LIMITS.twitch;
  private me?: { token: string; clientId: string; userId: string; login: string; scopes: string[] };

  constructor(private readonly tokens: TokenSource) {}

  get configured() {
    return this.tokens.configured;
  }

  /** Helix needs the client id the token was made for; the validate endpoint tells us. */
  private async session() {
    const token = await this.tokens.token();
    if (this.me?.token === token) return this.me;
    const data = await readJson(
      await fetch("https://id.twitch.tv/oauth2/validate", { headers: { Authorization: `OAuth ${token}`, "User-Agent": UA }, signal: AbortSignal.timeout(10000) }),
      "Twitch sign-in check"
    );
    this.me = { token, clientId: String(data.client_id), userId: String(data.user_id), login: String(data.login), scopes: (data.scopes as string[]) ?? [] };
    return this.me;
  }

  /** The token and login, for chat. */
  async chatSession() {
    const me = await this.session();
    return { token: me.token, login: me.login };
  }

  /** Permissions missing from the sign-in (connect again to add them). */
  async missingScopes() {
    const me = await this.session();
    return WANTED_SCOPES.twitch.filter((scope) => !me.scopes.includes(scope));
  }

  /** Follower alerts on an EventSub WebSocket session. */
  async subscribeFollows(sessionId: string) {
    const me = await this.session();
    await this.helix("eventsub/subscriptions", {
      method: "POST",
      body: JSON.stringify({ type: "channel.follow", version: "2", condition: { broadcaster_user_id: me.userId, moderator_user_id: me.userId }, transport: { method: "websocket", session_id: sessionId } })
    });
  }

  async sendChat(text: string) {
    const me = await this.session();
    const result = await this.helix("chat/messages", { method: "POST", body: JSON.stringify({ broadcaster_id: me.userId, sender_id: me.userId, message: text }) });
    const sent = (result.data as Array<{ is_sent: boolean; drop_reason?: { message?: string } }>)?.[0];
    if (sent && !sent.is_sent) throw new Error(`Twitch did not send it: ${sent.drop_reason?.message ?? "no reason given"}`);
  }

  /** A stream marker (live only), for finding the moment later. */
  async marker(description?: string) {
    const me = await this.session();
    const result = await this.helix("streams/markers", { method: "POST", body: JSON.stringify({ user_id: me.userId, ...(description ? { description: description.slice(0, 140) } : {}) }) });
    return (result.data as Array<{ position_seconds: number }>)?.[0];
  }

  /** A clip of the last 30 seconds (live only); the edit link opens it for trimming. */
  async clip() {
    const me = await this.session();
    const result = await this.helix(`clips?broadcaster_id=${me.userId}`, { method: "POST" });
    const clip = (result.data as Array<{ id: string; edit_url: string }>)?.[0];
    return clip ? { id: clip.id, url: `https://clips.twitch.tv/${clip.id}`, editUrl: clip.edit_url } : null;
  }

  private async helix(path: string, init: RequestInit = {}) {
    const me = await this.session();
    const response = await fetch(`https://api.twitch.tv/helix/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${me.token}`, "Client-Id": me.clientId, "Content-Type": "application/json", "User-Agent": UA, ...init.headers },
      signal: AbortSignal.timeout(15000)
    });
    return response.status === 204 ? ({} as Record<string, unknown>) : readJson(response, "Twitch");
  }

  async info(): Promise<StreamInfo> {
    const me = await this.session();
    const [channel, stream] = await Promise.all([
      this.helix(`channels?broadcaster_id=${me.userId}`),
      this.helix(`streams?user_id=${me.userId}`).catch(() => ({ data: [] }) as Record<string, unknown>)
    ]);
    const c = (channel.data as Array<{ title: string; game_name: string; broadcaster_login: string; tags?: string[] }>)[0];
    const live = ((stream.data as Array<{ viewer_count: number; started_at: string }>) ?? [])[0];
    return describe("twitch", c?.broadcaster_login ?? me.login, c?.title ?? "", c?.game_name || null, c?.tags ?? [], Boolean(live), live?.viewer_count ?? null, live?.started_at ?? null);
  }

  async searchCategories(query: string): Promise<Category[]> {
    const [exact, search] = await Promise.all([
      this.helix(`games?name=${encodeURIComponent(query)}`).catch(() => ({ data: [] }) as Record<string, unknown>),
      this.helix(`search/categories?first=25&query=${encodeURIComponent(query)}`)
    ]);
    const all = [...((exact.data as Category[]) ?? []), ...((search.data as Category[]) ?? [])];
    return all.map((c) => ({ id: String(c.id), name: c.name }));
  }

  async apply(change: { title?: string; categoryId?: string; tags?: string[] }) {
    const me = await this.session();
    const body: Record<string, unknown> = {};
    if (change.title !== undefined) body.title = change.title;
    if (change.categoryId) body.game_id = change.categoryId;
    if (change.tags) body.tags = cleanTags(change.tags);
    if (!Object.keys(body).length) throw new Error("Give a title, a game or tags");
    await this.helix(`channels?broadcaster_id=${me.userId}`, { method: "PATCH", body: JSON.stringify(body) });
  }
}

export class KickChannel implements StreamPlatform {
  readonly id = "kick" as const;
  readonly name = "Kick";
  readonly titleLimit = TITLE_LIMITS.kick;

  constructor(private readonly tokens: TokenSource) {}

  get configured() {
    return this.tokens.configured;
  }

  private async api(path: string, init: RequestInit = {}) {
    const response = await fetch(`https://api.kick.com/public/${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.tokens.token()}`, "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA, ...init.headers },
      signal: AbortSignal.timeout(15000)
    });
    return response.status === 204 ? ({} as Record<string, unknown>) : readJson(response, "Kick");
  }

  async info(): Promise<StreamInfo> {
    const data = await this.api("v1/channels");
    const c = (data.data as Array<{ slug: string; broadcaster_user_id: number; stream_title: string; category?: { name?: string }; stream?: { is_live?: boolean; custom_tags?: string[]; viewer_count?: number; start_time?: string } }>)[0];
    if (!c) throw new Error("Kick did not return your channel");
    this.userId = c.broadcaster_user_id;
    const live = c.stream?.is_live === true;
    return describe("kick", c.slug, c.stream_title ?? "", c.category?.name || null, c.stream?.custom_tags ?? [], live, live ? (c.stream?.viewer_count ?? null) : null, live && c.stream?.start_time && !c.stream.start_time.startsWith("0001") ? c.stream.start_time : null);
  }

  private userId?: number;

  async sendChat(text: string) {
    if (!this.userId) await this.info();
    await this.api("v1/chat", { method: "POST", body: JSON.stringify({ content: text.slice(0, 500), type: "user", broadcaster_user_id: this.userId }) });
  }

  async searchCategories(query: string): Promise<Category[]> {
    let results: Array<{ id: number; name: string }> = [];
    // v2 matches names (3 to 100 characters); the older v1 search is the fallback.
    if (query.length >= 3) {
      results = ((await this.api(`v2/categories?limit=25&name=${encodeURIComponent(query)}`).catch(() => ({}) as Record<string, unknown>)).data as typeof results) ?? [];
    }
    if (!results.length) {
      results = ((await this.api(`v1/categories?q=${encodeURIComponent(query)}`)).data as typeof results) ?? [];
    }
    return results.map((c) => ({ id: String(c.id), name: c.name }));
  }

  async apply(change: { title?: string; categoryId?: string; tags?: string[] }) {
    const body: Record<string, unknown> = {};
    if (change.title !== undefined) body.stream_title = change.title;
    if (change.categoryId) body.category_id = Number(change.categoryId);
    if (change.tags) body.custom_tags = cleanTags(change.tags);
    if (!Object.keys(body).length) throw new Error("Give a title, a game or tags");
    await this.api("v1/channels", { method: "PATCH", body: JSON.stringify(body) });
  }
}
