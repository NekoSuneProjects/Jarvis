import { createHash, randomBytes } from "node:crypto";
import type { EventBus } from "../events/event-bus.js";
import type { CredentialName, Credentials } from "./credentials.js";
import type { SecretVault } from "./secret-vault.js";

export type OAuthProviderId = "google" | "spotify" | "twitch" | "kick";

/** What an integration needs to make authenticated requests. */
export interface TokenSource {
  readonly configured: boolean;
  token(): Promise<string>;
}

interface Provider {
  name: string;
  /** Sign in through the OAuth relay, which holds the client secret. */
  relay?: boolean;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl?: string;
  scopes: string[];
  clientId?: CredentialName;
  clientSecret?: CredentialName;
  /** Manually supplied token, used when nobody has signed in. */
  accessToken?: CredentialName;
  extra?: Record<string, string>;
}

const PROVIDERS: Record<OAuthProviderId, Provider> = {
  google: {
    name: "Google",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    revokeUrl: "https://oauth2.googleapis.com/revoke",
    scopes: [
      // Full mail access is what permanent deletion requires.
      "https://mail.google.com/",
      "https://www.googleapis.com/auth/calendar",
      "https://www.googleapis.com/auth/drive"
    ],
    clientId: "GOOGLE_CLIENT_ID",
    clientSecret: "GOOGLE_CLIENT_SECRET",
    accessToken: "GOOGLE_ACCESS_TOKEN",
    // Google only returns a refresh token when both of these are set.
    extra: { access_type: "offline", prompt: "consent" }
  },
  spotify: {
    name: "Spotify",
    authorizeUrl: "https://accounts.spotify.com/authorize",
    tokenUrl: "https://accounts.spotify.com/api/token",
    scopes: [
      "user-read-playback-state",
      "user-modify-playback-state",
      "user-read-recently-played",
      "user-library-read",
      "user-library-modify",
      "playlist-read-private",
      "playlist-modify-public",
      "playlist-modify-private"
    ],
    clientId: "SPOTIFY_CLIENT_ID",
    accessToken: "SPOTIFY_ACCESS_TOKEN"
  },
  twitch: {
    name: "Twitch",
    relay: true,
    authorizeUrl: "",
    tokenUrl: "",
    // Changing the stream title and game.
    // Title and game, chat, follower alerts and clips.
    scopes: ["user:read:email", "channel:manage:broadcast", "chat:read", "user:write:chat", "moderator:read:followers", "clips:edit"]
  },
  kick: {
    name: "Kick",
    relay: true,
    authorizeUrl: "",
    tokenUrl: "",
    scopes: ["user:read", "channel:read", "channel:write", "chat:write"]
  }
};

interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

class OAuthError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

const LOGIN_TTL_MS = 10 * 60 * 1000;
const vaultName = (id: OAuthProviderId) => `oauth.${id}`;

export function isOAuthProvider(id: string): id is OAuthProviderId {
  return Object.hasOwn(PROVIDERS, id);
}

/** Browser sign-in (authorization code with PKCE) and token refresh. */
export class OAuthManager {
  private readonly logins = new Map<
    string,
    { id: OAuthProviderId; verifier: string; expiresAt: number }
  >();
  private readonly refreshing = new Map<OAuthProviderId, Promise<string>>();

  constructor(
    private readonly vault: SecretVault,
    private readonly credentials: Credentials,
    private readonly events: EventBus,
    private readonly port: number,
    private readonly relayUrl = ""
  ) {}

  /** Providers match this exactly, and Spotify rejects "localhost". */
  redirectUri(id: OAuthProviderId): string {
    return `http://127.0.0.1:${this.port}/oauth/callback/${id}`;
  }

  status() {
    return (Object.keys(PROVIDERS) as OAuthProviderId[]).map((id) => ({
      id,
      name: PROVIDERS[id].name,
      ready: this.missing(id).length === 0,
      missing: this.missing(id),
      connected: this.load(id) !== undefined,
      redirectUri: this.redirectUri(id),
      relay: PROVIDERS[id].relay === true
    }));
  }

  start(id: OAuthProviderId): string {
    const missing = this.missing(id);
    if (missing.length) {
      throw new Error(`${PROVIDERS[id].name} sign-in needs ${missing.join(" and ")}`);
    }

    const now = Date.now();
    for (const [state, login] of this.logins) {
      if (login.expiresAt <= now) this.logins.delete(state);
    }

    const provider = PROVIDERS[id];
    const state = randomBytes(32).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    this.logins.set(state, { id, verifier, expiresAt: now + LOGIN_TTL_MS });

    if (provider.relay) {
      // The relay sends the browser to the provider, swaps the code itself and comes back with a one-time pickup.
      const url = new URL(`${this.relayUrl}/oauth/${id}/start`);
      url.search = new URLSearchParams({ redirect_uri: this.redirectUri(id), state, scope: provider.scopes.join(" ") }).toString();
      return url.toString();
    }

    const url = new URL(provider.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: provider.clientId ? this.credentials.get(provider.clientId) : "",
      response_type: "code",
      redirect_uri: this.redirectUri(id),
      scope: provider.scopes.join(" "),
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      ...provider.extra
    }).toString();
    return url.toString();
  }

  async finish(id: OAuthProviderId, query: { state?: string; code?: string; error?: string; error_description?: string; pickup?: string }) {
    const login = this.logins.get(query.state ?? "");
    this.logins.delete(query.state ?? "");
    if (!login || login.id !== id || login.expiresAt <= Date.now()) {
      throw new Error("This sign-in link has expired or was already used");
    }
    if (PROVIDERS[id].relay) {
      if (!query.pickup) throw new Error(`Sign-in was not completed (${query.error_description || query.error || "no pickup"})`);
      this.save(id, await this.relayTokens(id, "exchange", { pickup: query.pickup }));
      this.events.publish("oauth.connected", { id });
      return;
    }
    if (!query.code) throw new Error(`Sign-in was not completed (${query.error ?? "no code"})`);

    this.save(
      id,
      await this.requestTokens(id, {
        grant_type: "authorization_code",
        code: query.code,
        redirect_uri: this.redirectUri(id),
        code_verifier: login.verifier
      })
    );
    this.events.publish("oauth.connected", { id });
  }

  async disconnect(id: OAuthProviderId): Promise<boolean> {
    const tokens = this.load(id);
    const removed = this.vault.delete(vaultName(id));
    const { revokeUrl } = PROVIDERS[id];
    if (tokens && revokeUrl) {
      // Best effort: the local copy is already gone.
      await fetch(revokeUrl, {
        method: "POST",
        body: new URLSearchParams({ token: tokens.refreshToken ?? tokens.accessToken }),
        signal: AbortSignal.timeout(10000)
      }).catch(() => {});
    }
    if (removed) this.events.publish("oauth.disconnected", { id });
    return removed;
  }

  source(id: OAuthProviderId): TokenSource {
    const manager = this;
    return {
      get configured() {
        const manual = PROVIDERS[id].accessToken;
        return manager.load(id) !== undefined || (manual !== undefined && manager.credentials.get(manual) !== "");
      },
      token: () => this.token(id)
    };
  }

  private async token(id: OAuthProviderId): Promise<string> {
    const tokens = this.load(id);
    if (!tokens) {
      const name = PROVIDERS[id].accessToken;
      const manual = name ? this.credentials.get(name) : "";
      if (!manual) throw new Error(`${PROVIDERS[id].name} is not connected`);
      return manual;
    }
    if (tokens.expiresAt - 60_000 > Date.now()) return tokens.accessToken;

    // Share one refresh: providers can invalidate a refresh token once it is used.
    let pending = this.refreshing.get(id);
    if (!pending) {
      pending = this.refresh(id, tokens).finally(() => this.refreshing.delete(id));
      this.refreshing.set(id, pending);
    }
    return pending;
  }

  private async refresh(id: OAuthProviderId, tokens: StoredTokens): Promise<string> {
    const expired = `${PROVIDERS[id].name} sign-in has expired. Please connect it again.`;
    if (!tokens.refreshToken) {
      this.vault.delete(vaultName(id));
      this.events.publish("oauth.disconnected", { id, reason: "expired" });
      throw new Error(expired);
    }

    try {
      const fresh = PROVIDERS[id].relay
        ? await this.relayTokens(id, "refresh", { refresh_token: tokens.refreshToken })
        : await this.requestTokens(id, {
            grant_type: "refresh_token",
            refresh_token: tokens.refreshToken
          });
      // Skip saving if the account was disconnected while this was in flight.
      if (this.load(id)) {
        this.save(id, { ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken });
      }
      return fresh.accessToken;
    } catch (error) {
      if (error instanceof OAuthError && error.code === "invalid_grant") {
        this.vault.delete(vaultName(id));
        this.events.publish("oauth.disconnected", { id, reason: "expired" });
        throw new Error(expired);
      }
      throw error;
    }
  }

  /** Redeems a pickup, or refreshes, through the relay (it adds the client secret). */
  private async relayTokens(id: OAuthProviderId, action: "exchange" | "refresh", body: Record<string, string>): Promise<StoredTokens> {
    const response = await fetch(`${this.relayUrl}/oauth/${id}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; tokens?: TokenResponse; error?: string; error_description?: string };
    if (!response.ok || !data.tokens?.access_token) {
      const reason = data.error_description || data.error || "unknown error";
      // A refresh the provider refuses means signing in again.
      throw new OAuthError(`${PROVIDERS[id].name} sign-in failed (HTTP ${response.status}): ${reason}`, action === "refresh" && /invalid|refresh_failed/i.test(`${data.error} ${reason}`) ? "invalid_grant" : data.error);
    }
    return {
      accessToken: data.tokens.access_token,
      refreshToken: data.tokens.refresh_token,
      expiresAt: Date.now() + (data.tokens.expires_in ?? 3600) * 1000
    };
  }

  private async requestTokens(
    id: OAuthProviderId,
    parameters: Record<string, string>
  ): Promise<StoredTokens> {
    const provider = PROVIDERS[id];
    const body = new URLSearchParams({
      ...parameters,
      client_id: provider.clientId ? this.credentials.get(provider.clientId) : ""
    });
    if (provider.clientSecret) {
      body.set("client_secret", this.credentials.get(provider.clientSecret));
    }

    const response = await fetch(provider.tokenUrl, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(15000)
    });
    const data = (await response.json().catch(() => ({}))) as TokenResponse;
    if (!response.ok || !data.access_token) {
      throw new OAuthError(
        `${provider.name} sign-in failed (HTTP ${response.status}): ${data.error_description ?? data.error ?? "unknown error"}`,
        data.error
      );
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000
    };
  }

  private missing(id: OAuthProviderId): CredentialName[] {
    const { clientId, clientSecret } = PROVIDERS[id];
    return [...(clientId ? [clientId] : []), ...(clientSecret ? [clientSecret] : [])].filter(
      (name) => !this.credentials.get(name)
    );
  }

  private load(id: OAuthProviderId): StoredTokens | undefined {
    try {
      const raw = this.vault.get(vaultName(id));
      return raw ? (JSON.parse(raw) as StoredTokens) : undefined;
    } catch {
      return undefined;
    }
  }

  private save(id: OAuthProviderId, tokens: StoredTokens) {
    this.vault.set(vaultName(id), JSON.stringify(tokens));
  }
}
