import { EventEmitter } from "node:events";
import QRCode from "qrcode";
import { VRChat } from "vrchat";

/**
 * VRChat: sign in (username or email and password with two-factor, or a QR code
 * approved on a phone, as VRCX does), then events from the VRChat calendar
 * (followed groups, featured, the month, search), friends online, and a heads-up
 * before followed events start. Uses the `vrchat` npm SDK, as KitsuNexus does.
 *
 * The password is never stored: only VRChat's session cookie, encrypted in the
 * Jarvis vault. Requests are paced, as VRChat asks of third-party apps.
 */

export interface VrcStore {
  get(): string | undefined;
  set(value: string): void;
  delete(): void;
}

/** A Keyv store adapter keeping the SDK's session data in the vault (one encrypted JSON blob). */
class VaultKeyv extends EventEmitter {
  readonly opts = { namespace: "jarvis-vrchat" };
  private data: Record<string, unknown>;
  closed = false;

  constructor(private readonly store: VrcStore) {
    super();
    try {
      this.data = JSON.parse(store.get() ?? "{}");
    } catch {
      this.data = {};
    }
  }

  async get(key: string) {
    return this.data[key];
  }
  async set(key: string, value: unknown) {
    if (this.closed) return true; // A late reply for a session already signed out.
    this.data[key] = value;
    this.store.set(JSON.stringify(this.data));
    return true;
  }
  async delete(key: string) {
    delete this.data[key];
    this.store.set(JSON.stringify(this.data));
    return true;
  }
  async clear() {
    this.data = {};
    this.store.delete();
  }
}

export interface VrcEvent {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  group: string | null;
  groupId: string | null;
  category: string | null;
  access: string | null;
  interested: number | null;
  description: string;
  url: string | null;
  imageUrl: string | null;
}

export function mapEvent(e: any): VrcEvent {
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : String(d ?? ""));
  return {
    id: String(e.id),
    title: String(e.title ?? "Event"),
    startsAt: iso(e.startsAt),
    endsAt: iso(e.endsAt),
    group: e.ownerName ?? null,
    groupId: e.ownerId ?? null,
    category: e.category ?? null,
    access: e.accessType ?? null,
    interested: typeof e.interestedUserCount === "number" ? e.interestedUserCount : null,
    description: String(e.description ?? "").slice(0, 600),
    url: e.ownerId ? `https://vrchat.com/home/group/${e.ownerId}/calendar/${e.id}` : null,
    imageUrl: e.imageUrl ?? null
  };
}

type QrState =
  | { state: "idle" }
  | { state: "waiting"; image: string; url: string; userCode: string; expiresAt: string }
  | { state: "approved"; user: string }
  | { state: "expired" | "failed"; error?: string };

export class VrChatService {
  private client!: VRChat;
  private keyv!: VaultKeyv;
  private twoFactorMethods: string[] = [];
  private user: { id: string; displayName: string } | null = null;
  private lastCall = 0;
  private rateLimitedUntil = 0;
  private qr: QrState = { state: "idle" };
  private qrSession = 0;

  constructor(
    private readonly store: VrcStore,
    private readonly app: { name: string; version: string; contact: string },
    private readonly onSignedIn?: (user: { id: string; displayName: string }) => void
  ) {
    this.build();
  }

  private build() {
    if (this.keyv) this.keyv.closed = true;
    this.keyv = new VaultKeyv(this.store);
    this.client = new VRChat({ application: this.app, keyv: this.keyv as any });
    // VRChat says which second factors it wants in the login reply; the SDK does not pass that on.
    const interceptors = (this.client.client as any)?.interceptors?.response;
    interceptors?.use(async (response: Response) => {
      if (response?.status === 429) {
        const retry = Number.parseInt(response.headers?.get?.("retry-after") ?? "", 10);
        this.rateLimitedUntil = Date.now() + (retry > 0 ? retry * 1000 : 60_000);
      }
      try {
        if (response?.headers?.get?.("content-type")?.includes("application/json")) {
          const data = await response.clone().json();
          if (Array.isArray(data?.requiresTwoFactorAuth)) this.twoFactorMethods = data.requiresTwoFactorAuth.slice();
        }
      } catch {
        // Not JSON.
      }
      return response;
    });
  }

  /** One request at a time, at least 400 ms apart, and nothing while VRChat asks us to slow down. */
  private async paced<T>(fn: () => Promise<T>): Promise<T> {
    if (Date.now() < this.rateLimitedUntil) {
      throw new Error(`VRChat asked Jarvis to slow down; try again in ${Math.ceil((this.rateLimitedUntil - Date.now()) / 1000)} s`);
    }
    const wait = this.lastCall + 400 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastCall = Date.now();
    return fn();
  }

  private static check(value: any, fallback: string) {
    if (value?.error) {
      const e = value.error;
      throw new Error(typeof e === "string" ? e : e?.error?.message ?? e?.message ?? fallback);
    }
    return value?.data;
  }

  get signedIn() {
    return Boolean(this.user);
  }

  status() {
    return { signedIn: this.signedIn, user: this.user, twoFactorMethods: this.twoFactorMethods, qr: this.qr };
  }

  /** Checks the saved session (after a restart). */
  async resume(): Promise<boolean> {
    if (!this.store.get()) return false;
    try {
      const me = await this.paced(() => this.client.getCurrentUser());
      const data: any = (me as any)?.data;
      if (data?.id) {
        this.user = { id: data.id, displayName: data.displayName };
        return true;
      }
    } catch {
      // Expired.
    }
    return false;
  }

  /** Signs in with a username or email and password. May need a two-factor code next. */
  async login(username: string, password: string) {
    this.twoFactorMethods = [];
    this.qrSession++;
    this.qr = { state: "idle" };
    await this.keyv.clear();
    this.build();
    let message = "Sign-in failed";
    try {
      const value: any = await this.paced(() => this.client.login({ username: username.trim(), password, twoFactorCode: "" }));
      if (value?.data?.id) return this.signedInAs(value.data);
      message = value?.error?.message ?? value?.error?.error?.message ?? message;
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    if (this.twoFactorMethods.length || /two.?factor|2fa|totp|otp/i.test(message)) {
      return { ok: true, needsTwoFactor: true, methods: this.twoFactorMethods.length ? this.twoFactorMethods : ["totp", "emailOtp"] };
    }
    return { ok: false, error: message };
  }

  /** The code from an authenticator app (totp), the email (emailOtp), or a recovery code (otp). */
  async verifyTwoFactor(code: string, method = "totp") {
    const body = { code: code.replace(/\s+/g, "") };
    const m = method.toLowerCase();
    const value: any = await this.paced(() =>
      m.includes("email") ? this.client.verify2FaEmailCode({ body }) : m === "otp" || m.includes("recovery") ? this.client.verifyRecoveryCode({ body }) : this.client.verify2Fa({ body })
    );
    const data = VrChatService.check(value, "Wrong code");
    if (data?.verified !== true) throw new Error("Wrong code");
    const me: any = await this.paced(() => this.client.getCurrentUser());
    return this.signedInAs(VrChatService.check(me, "Could not read the account"));
  }

  private signedInAs(data: any) {
    this.user = { id: data.id, displayName: data.displayName };
    this.twoFactorMethods = [];
    this.onSignedIn?.(this.user);
    return { ok: true, needsTwoFactor: false, user: this.user };
  }

  /**
   * Starts a QR sign-in: scan it with a phone signed in to VRChat and approve.
   * Jarvis then checks every few seconds until it is approved or expires.
   */
  async startQr() {
    const session = ++this.qrSession;
    await this.keyv.clear();
    this.build();
    // VRCX asks for the config first: it sets the cookies the device-code call expects.
    await this.paced(() => this.client.getConfig());
    const value: any = await this.paced(() => this.client.createDeviceCode());
    const device = VrChatService.check(value, "Could not start a QR sign-in");
    const image = await QRCode.toDataURL(device.verificationUrlComplete, { width: 256, margin: 1 });
    const expiresAt = new Date(Date.now() + (device.expiresIn || 300) * 1000);
    this.qr = { state: "waiting", image, url: device.verificationUrlComplete, userCode: device.userCode, expiresAt: expiresAt.toISOString() };
    void this.pollQr(session, device.deviceCode, Math.max(3, device.interval || 5), expiresAt.getTime());
    return this.qr;
  }

  cancelQr() {
    this.qrSession++;
    this.qr = { state: "idle" };
  }

  private async pollQr(session: number, deviceCode: string, interval: number, expires: number) {
    while (session === this.qrSession) {
      await new Promise((r) => setTimeout(r, interval * 1000));
      if (session !== this.qrSession) return;
      if (Date.now() > expires) {
        this.qr = { state: "expired" };
        return;
      }
      try {
        const value: any = await this.paced(() => this.client.checkDeviceCode({ body: { deviceCode } }));
        const text = JSON.stringify(value?.error ?? "");
        if (/slow_down/.test(text)) interval += 5;
        if (value?.data && "user" in value.data) {
          const user = value.data.user;
          this.signedInAs(user);
          this.qr = { state: "approved", user: user.displayName };
          return;
        }
        if (value?.error && !/authorization_pending|slow_down/.test(text)) {
          this.qr = { state: "failed", error: text.slice(0, 200) };
          return;
        }
      } catch (error) {
        if (!/authorization_pending|slow_down/.test(String(error))) {
          this.qr = { state: "failed", error: error instanceof Error ? error.message : String(error) };
          return;
        }
      }
    }
  }

  async logout() {
    this.qrSession++;
    try {
      if (this.user) await this.paced(() => this.client.logout());
    } catch {
      // Signed out locally regardless.
    }
    this.user = null;
    this.qr = { state: "idle" };
    await this.keyv.clear();
    this.build();
  }

  private needUser() {
    if (!this.user) throw new Error("Not signed in to VRChat. Sign in on the Integrations page (username and password, or QR code).");
  }

  /** Events: following (groups you follow), featured, the whole calendar for a month, or a search. */
  async events(options: { which?: "following" | "featured" | "calendar" | "search"; query?: string; month?: string; limit?: number } = {}): Promise<VrcEvent[]> {
    this.needUser();
    const n = Math.min(options.limit ?? 30, 100);
    const date = options.month ? new Date(options.month) : new Date();
    const which = options.query ? "search" : (options.which ?? "following");
    const value: any = await this.paced(() =>
      which === "featured"
        ? this.client.getFeaturedCalendarEvents({ query: { date, n } })
        : which === "calendar"
          ? this.client.getCalendarEvents({ query: { date, n } })
          : which === "search"
            ? this.client.searchCalendarEvents({ query: { searchTerm: options.query ?? "", n } } as any)
            : this.client.getFollowedCalendarEvents({ query: { date, n } })
    );
    const data = VrChatService.check(value, "Could not read VRChat events");
    const list = Array.isArray(data) ? data : (data?.results ?? []);
    return list.map(mapEvent).sort((a: VrcEvent, b: VrcEvent) => a.startsAt.localeCompare(b.startsAt));
  }

  /** Friends online now, with where they are when they share it. */
  async friendsOnline(limit = 100) {
    this.needUser();
    const value: any = await this.paced(() => this.client.getFriends({ query: { offline: false, n: Math.min(limit, 100) } }));
    const data = VrChatService.check(value, "Could not read friends");
    return (Array.isArray(data) ? data : []).map((f: any) => ({
      name: f.displayName,
      status: f.status,
      statusText: f.statusDescription || undefined,
      location: !f.location || f.location === "private" ? "private" : f.location === "offline" ? "offline" : f.location.startsWith("wrld_") ? "in a world" : f.location,
      platform: f.platform || f.last_platform
    }));
  }
}
