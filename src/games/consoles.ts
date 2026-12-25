import { X509Certificate } from "node:crypto";
import dgram from "node:dgram";

/**
 * PlayStation and Xbox without Home Assistant.
 *
 * PSN: what you are playing and trophy progress, through the same unofficial
 * sign-in Home Assistant uses (an NPSSO code from your PlayStation account).
 * Sony offers apps no way to start or close a game.
 *
 * On your own network: whether a PS5/PS4 is on or in rest mode and what it is
 * running (no sign-in), waking it (needs a Remote Play user-credential), and
 * finding and powering on an Xbox (it must be set to Sleep / Instant-on).
 */

// The PlayStation App's public client, the one psnawp and psn-api use.
const PSN_CLIENT = "09515159-7237-4370-9b40-3806e67c0891";
const PSN_BASIC = "MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A=";
const PSN_REDIRECT = "com.scee.psxandroid.scecompcall://redirect";
const PSN_SCOPE = "psn:mobile.v2.core psn:clientapp";
const PSN_AUTH = "https://ca.account.sony.com/api/authz/v3/oauth";
const PSN_API = "https://m.np.playstation.com/api";

export interface PsnTokens {
  access: string;
  refresh: string;
  expires: number;
  refreshExpires: number;
  accountId?: string;
}

export interface SecretSlot {
  get(): string | undefined;
  set(value: string): void;
  delete(): void;
}

async function psnToken(body: Record<string, string>): Promise<PsnTokens> {
  const response = await fetch(`${PSN_AUTH}/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${PSN_BASIC}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...body, token_format: "jwt" }),
    signal: AbortSignal.timeout(20_000)
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(`PlayStation sign-in failed: ${data.error_description ?? data.error ?? response.status}`);
  return {
    access: data.access_token,
    refresh: data.refresh_token,
    expires: Date.now() + Number(data.expires_in ?? 3600) * 1000 - 60_000,
    refreshExpires: Date.now() + Number(data.refresh_token_expires_in ?? 5_184_000) * 1000
  };
}

export interface TrophyTitle {
  name: string;
  id: string;
  service: string;
  platform: string;
  progress: number;
  lastPlayed: string;
}

export class PsnClient {
  private tokens?: PsnTokens;

  constructor(private readonly slot: SecretSlot) {
    try {
      const saved = slot.get();
      if (saved) this.tokens = JSON.parse(saved);
    } catch {
      this.tokens = undefined;
    }
  }

  get connected(): boolean {
    return Boolean(this.tokens && this.tokens.refreshExpires > Date.now());
  }

  /** Signs in with an NPSSO code (from https://ca.account.sony.com/api/v1/ssocookie while signed in to playstation.com). */
  async connect(npsso: string): Promise<{ accountId?: string }> {
    const code = npsso.trim().replace(/^\{?"?npsso"?\s*:\s*"?|"?\}?$/g, "");
    if (code.length < 20) throw new Error("That does not look like an NPSSO code (64 letters and numbers).");
    const url = `${PSN_AUTH}/authorize?${new URLSearchParams({ access_type: "offline", client_id: PSN_CLIENT, redirect_uri: PSN_REDIRECT, response_type: "code", scope: PSN_SCOPE })}`;
    const response = await fetch(url, { headers: { Cookie: `npsso=${code}` }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
    const location = response.headers.get("location") ?? "";
    const grant = new URL(location, "https://x.invalid").searchParams.get("code");
    if (!grant) throw new Error("PlayStation did not accept that NPSSO code. Sign in to playstation.com again and copy a fresh one.");
    this.tokens = await psnToken({ code: grant, redirect_uri: PSN_REDIRECT, grant_type: "authorization_code" });
    this.tokens.accountId = await this.accountId();
    this.save();
    return { accountId: this.tokens.accountId };
  }

  disconnect(): void {
    this.tokens = undefined;
    this.slot.delete();
  }

  private save() {
    if (this.tokens) this.slot.set(JSON.stringify(this.tokens));
  }

  private async access(): Promise<string> {
    if (!this.tokens) throw new Error("PlayStation is not connected. Add your NPSSO code under Games > Consoles.");
    if (this.tokens.expires < Date.now()) {
      if (this.tokens.refreshExpires < Date.now()) throw new Error("The PlayStation sign-in has expired. Add a fresh NPSSO code under Games > Consoles.");
      const accountId = this.tokens.accountId;
      this.tokens = { ...(await psnToken({ refresh_token: this.tokens.refresh, grant_type: "refresh_token", scope: PSN_SCOPE })), accountId };
      this.save();
    }
    return this.tokens.access;
  }

  private async get<T = any>(url: string): Promise<T> {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${await this.access()}`, "Accept-Language": "en-GB" }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`PlayStation answered ${response.status} for ${new URL(url).pathname}`);
    return (await response.json()) as T;
  }

  private async accountId(): Promise<string> {
    if (this.tokens?.accountId) return this.tokens.accountId;
    const me = await this.get<{ accountId: string }>("https://dms.api.playstation.com/api/v1/devices/accounts/me");
    return String(me.accountId);
  }

  /** Online or not, on which console, and the game being played. */
  async presence() {
    const id = await this.accountId();
    const data = await this.get<any>(`${PSN_API}/userProfile/v1/internal/users/${id}/basicPresences?type=primary`);
    const p = data.basicPresence ?? {};
    const game = (p.gameTitleInfoList ?? [])[0];
    return {
      online: (p.primaryPlatformInfo?.onlineStatus ?? p.availability) === "online" || p.availability === "availableToPlay",
      platform: p.primaryPlatformInfo?.platform as string | undefined,
      lastOnline: p.primaryPlatformInfo?.lastOnlineDate as string | undefined,
      playing: game ? { name: game.titleName as string, titleId: game.npTitleId as string, platform: (game.launchPlatform ?? game.format) as string } : undefined
    };
  }

  /** Recently played games with trophy progress. */
  async trophyTitles(limit = 30): Promise<TrophyTitle[]> {
    const data = await this.get<any>(`${PSN_API}/trophy/v1/users/${await this.accountId()}/trophyTitles?limit=${limit}`);
    return (data.trophyTitles ?? []).map((t: any) => ({
      name: t.trophyTitleName as string,
      id: t.npCommunicationId as string,
      service: t.npServiceName as string,
      platform: t.trophyTitlePlatform as string,
      progress: t.progress as number,
      lastPlayed: t.lastUpdatedDateTime as string
    }));
  }

  /** The trophies earned in one game, newest first: a good clue to how far into the story someone is. */
  async trophies(game: { id: string; service: string }) {
    const service = `npServiceName=${encodeURIComponent(game.service || "trophy2")}`;
    const [defs, mine] = await Promise.all([
      this.get<any>(`${PSN_API}/trophy/v1/npCommunicationIds/${game.id}/trophyGroups/all/trophies?${service}`),
      this.get<any>(`${PSN_API}/trophy/v1/users/${await this.accountId()}/npCommunicationIds/${game.id}/trophyGroups/all/trophies?${service}`)
    ]);
    const earned = new Map<number, any>((mine.trophies ?? []).filter((t: any) => t.earned).map((t: any) => [t.trophyId, t]));
    const all = (defs.trophies ?? []).map((t: any) => ({ name: t.trophyName as string, detail: t.trophyDetail as string, type: t.trophyType as string, earned: earned.has(t.trophyId), when: earned.get(t.trophyId)?.earnedDateTime as string | undefined }));
    return {
      earned: all.filter((t: any) => t.earned).sort((a: any, b: any) => String(b.when).localeCompare(String(a.when))),
      notYet: all.filter((t: any) => !t.earned && t.name).map((t: any) => t.name as string)
    };
  }
}

// ------------------------------------------------------------ on the local network

const send = (socket: dgram.Socket, data: Buffer | string, port: number, host: string) =>
  new Promise<void>((resolve) => socket.send(data, port, host, () => resolve()));

export interface PlayStationOnLan {
  host: string;
  type: string;
  name?: string;
  /** "on" or "rest". */
  state: "on" | "rest" | "unknown";
  runningApp?: string;
  runningTitleId?: string;
  id?: string;
}

/** Parses a PlayStation discovery answer ("HTTP/1.1 200 Ok", "620 Server Standby"). */
export function parsePlayStation(text: string, host: string): PlayStationOnLan | undefined {
  const lines = text.split(/\r?\n/);
  const status = lines[0]?.match(/^HTTP\/1\.1 (\d+)/)?.[1];
  if (!status) return undefined;
  const field = (key: string) => lines.find((l) => l.toLowerCase().startsWith(`${key}:`))?.slice(key.length + 1).trim();
  return {
    host,
    type: field("host-type") ?? "PlayStation",
    name: field("host-name"),
    state: status === "200" ? "on" : status === "620" ? "rest" : "unknown",
    runningApp: field("running-app-name"),
    runningTitleId: field("running-app-titleid"),
    id: field("host-id")
  };
}

/** Finds PlayStation consoles on the network (no sign-in needed). */
export async function findPlayStations(timeoutMs = 2500, host = "255.255.255.255"): Promise<PlayStationOnLan[]> {
  const socket = dgram.createSocket("udp4");
  const found = new Map<string, PlayStationOnLan>();
  socket.on("message", (msg, rinfo) => {
    const ps = parsePlayStation(msg.toString("utf8"), rinfo.address);
    if (ps) found.set(rinfo.address, ps);
  });
  await new Promise<void>((resolve) => socket.bind(0, () => resolve()));
  socket.setBroadcast(true);
  const search = "SRCH * HTTP/1.1\ndevice-discovery-protocol-version:00030010\n";
  for (let i = 0; i < 2; i++) {
    await send(socket, search, 9302, host); // PS5
    await send(socket, search.replace("00030010", "00020020"), 987, host); // PS4
    await new Promise((r) => setTimeout(r, 300));
  }
  await new Promise((r) => setTimeout(r, timeoutMs));
  socket.close();
  return [...found.values()];
}

/** Wakes a PlayStation from rest mode. The credential comes from a Remote Play registration. */
export async function wakePlayStation(host: string, credential: string, ps5 = true): Promise<void> {
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => socket.bind(0, () => resolve()));
  socket.setBroadcast(true);
  const version = ps5 ? "00030010" : "00020020";
  const message = `WAKEUP * HTTP/1.1\nclient-type:vr\nauth-type:R\nmodel:w\napp-type:r\nuser-credential:${credential}\ndevice-discovery-protocol-version:${version}\n`;
  for (let i = 0; i < 3; i++) await send(socket, message, ps5 ? 9302 : 987, host);
  socket.close();
}

const sgString = (text: string) => {
  const bytes = Buffer.from(text, "utf8");
  const out = Buffer.alloc(bytes.length + 3);
  out.writeUInt16BE(bytes.length, 0);
  bytes.copy(out, 2);
  return out;
};

const simplePacket = (type: number, payload: Buffer) => {
  const header = Buffer.alloc(6);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(payload.length, 2);
  header.writeUInt16BE(0, 4);
  return Buffer.concat([header, payload]);
};

export interface XboxOnLan {
  host: string;
  name: string;
  liveId?: string;
  uuid?: string;
}

/** Parses an Xbox SmartGlass discovery answer. */
export function parseXbox(msg: Buffer, host: string): XboxOnLan | undefined {
  if (msg.length < 12 || msg.readUInt16BE(0) !== 0xdd01) return undefined;
  let at = 6 + 4 + 2; // header, flags, client type
  const str = () => {
    const len = msg.readUInt16BE(at);
    const value = msg.subarray(at + 2, at + 2 + len).toString("utf8");
    at += 2 + len + 1;
    return value;
  };
  const name = str();
  const uuid = str();
  at += 4; // last error
  let liveId: string | undefined;
  try {
    const len = msg.readUInt16BE(at);
    const cert = new X509Certificate(msg.subarray(at + 2, at + 2 + len));
    liveId = cert.subject.match(/CN=([^\n,]+)/)?.[1];
  } catch {
    liveId = undefined;
  }
  return { host, name, uuid, liveId };
}

/** Finds Xbox consoles that are on (or in Sleep mode) on the network. */
export async function findXboxes(timeoutMs = 2000, host = "255.255.255.255"): Promise<XboxOnLan[]> {
  const socket = dgram.createSocket("udp4");
  const found = new Map<string, XboxOnLan>();
  socket.on("message", (msg, rinfo) => {
    const xbox = parseXbox(msg, rinfo.address);
    if (xbox) found.set(rinfo.address, xbox);
  });
  await new Promise<void>((resolve) => socket.bind(0, () => resolve()));
  socket.setBroadcast(true);
  const payload = Buffer.alloc(10);
  payload.writeUInt32BE(0, 0); // flags
  payload.writeUInt16BE(3, 4); // client type: Windows desktop
  payload.writeUInt16BE(0, 6); // min version
  payload.writeUInt16BE(2, 8); // max version
  for (let i = 0; i < 3; i++) {
    await send(socket, simplePacket(0xdd00, payload), 5050, host);
    await new Promise((r) => setTimeout(r, 300));
  }
  await new Promise((r) => setTimeout(r, timeoutMs));
  socket.close();
  return [...found.values()];
}

/** Turns on an Xbox that is in Sleep (Instant-on) mode. */
export async function powerOnXbox(liveId: string, host = "255.255.255.255"): Promise<void> {
  const socket = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => socket.bind(0, () => resolve()));
  socket.setBroadcast(true);
  const packet = simplePacket(0xdd02, sgString(liveId));
  for (let i = 0; i < 5; i++) {
    await send(socket, packet, 5050, host);
    await new Promise((r) => setTimeout(r, 100));
  }
  socket.close();
}
