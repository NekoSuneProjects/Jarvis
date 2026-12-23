import { createHash, createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import net from "node:net";
import type { JarvisDatabase } from "../storage/database.js";

export type Role = "admin" | "user";

export interface User {
  id: string;
  username: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string;
  sessionId: string;
}

export interface AccountOptions {
  accessMinutes: number;
  refreshDays: number;
  /** A session not used for this long ends, even before refreshDays. 0 = never. */
  idleDays: number;
}

const now = () => new Date();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export function hashPassword(password: string, salt = randomBytes(16)): string {
  const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = scryptSync(password, Buffer.from(salt, "base64"), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(expected, actual);
}

export function checkPasswordStrength(password: string, username = ""): void {
  if (password.length < 10) throw new Error("Use a password of at least 10 characters");
  if (username && password.toLowerCase().includes(username.toLowerCase())) throw new Error("The password must not contain the username");
  if (/^(.)\1+$/.test(password) || /^(?:0123456789|1234567890|password\d*)$/i.test(password)) throw new Error("That password is too easy to guess");
}

/**
 * Local user accounts. Signing in gives a short-lived access token and a refresh token.
 * Refresh tokens are single use: each refresh replaces it, and using an old one again
 * (a sign it was stolen) ends the whole session.
 */
export class Accounts {
  private readonly signingKey: Buffer;

  constructor(private readonly database: JarvisDatabase, signingKey: Buffer, private readonly options: AccountOptions) {
    this.signingKey = createHmac("sha256", signingKey).update("jarvis-access-tokens").digest();
  }

  private user(raw: any): User {
    return {
      id: raw.id,
      username: raw.username,
      role: raw.role,
      disabled: Boolean(raw.disabled),
      createdAt: raw.created_at,
      lastLoginAt: raw.last_login_at ?? null
    };
  }

  count(): number {
    return (this.database.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
  }

  list(): User[] {
    return (this.database.db.prepare("SELECT * FROM users ORDER BY username").all() as any[]).map((raw) => this.user(raw));
  }

  get(id: string): User | undefined {
    const raw = this.database.db.prepare("SELECT * FROM users WHERE id=?").get(id);
    return raw ? this.user(raw) : undefined;
  }

  create(username: string, password: string, role: Role = "user"): User {
    const name = username.trim().toLowerCase();
    if (!USERNAME.test(name)) throw new Error("Usernames are 2-32 letters, numbers, dots, - and _");
    checkPasswordStrength(password, name);
    if (this.database.db.prepare("SELECT 1 FROM users WHERE username=?").get(name)) throw new Error("That username is taken");
    const id = randomUUID();
    this.database.db
      .prepare("INSERT INTO users (id,username,password_hash,role,created_at) VALUES (?,?,?,?,?)")
      .run(id, name, hashPassword(password), role, now().toISOString());
    return this.get(id)!;
  }

  update(id: string, changes: { password?: string; role?: Role; disabled?: boolean }) {
    const user = this.get(id);
    if (!user) throw new Error("User not found");
    if ((changes.role === "user" || changes.disabled) && user.role === "admin" && this.adminsLeft(id) === 0) {
      throw new Error("Keep at least one active admin");
    }
    if (changes.password !== undefined) {
      checkPasswordStrength(changes.password, user.username);
      this.database.db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hashPassword(changes.password), id);
      this.revokeAll(id);
    }
    if (changes.role) this.database.db.prepare("UPDATE users SET role=? WHERE id=?").run(changes.role, id);
    if (changes.disabled !== undefined) {
      this.database.db.prepare("UPDATE users SET disabled=? WHERE id=?").run(changes.disabled ? 1 : 0, id);
      if (changes.disabled) this.revokeAll(id);
    }
    return this.get(id)!;
  }

  private adminsLeft(except: string) {
    return (this.database.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND disabled=0 AND id<>?").get(except) as { n: number }).n;
  }

  delete(id: string) {
    const user = this.get(id);
    if (!user) return false;
    if (user.role === "admin" && this.adminsLeft(id) === 0) throw new Error("Keep at least one active admin");
    this.database.db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(id);
    return this.database.db.prepare("DELETE FROM users WHERE id=?").run(id).changes > 0;
  }

  /** Returns tokens, or undefined for a wrong username or password (always the same answer). */
  login(username: string, password: string, client = ""): (TokenPair & { user: User }) | undefined {
    const raw = this.database.db.prepare("SELECT * FROM users WHERE username=?").get(username.trim().toLowerCase()) as any;
    // A dummy check keeps the timing the same whether or not the user exists.
    const ok = verifyPassword(password, raw?.password_hash ?? hashPassword("not-a-real-password"));
    if (!raw || !ok || raw.disabled) return undefined;
    this.database.db.prepare("UPDATE users SET last_login_at=? WHERE id=?").run(now().toISOString(), raw.id);
    const sessionId = randomUUID();
    const refresh = randomBytes(32).toString("base64url");
    const created = now();
    this.database.db
      .prepare("INSERT INTO auth_sessions (id,user_id,refresh_hash,client,created_at,last_used_at,expires_at) VALUES (?,?,?,?,?,?,?)")
      .run(sessionId, raw.id, sha256(refresh), client.slice(0, 200), created.toISOString(), created.toISOString(), new Date(created.getTime() + this.options.refreshDays * 86_400_000).toISOString());
    return { ...this.issue(sessionId, raw.id, refresh), user: this.user(raw) };
  }

  private issue(sessionId: string, userId: string, refreshToken: string): TokenPair {
    const expires = Date.now() + this.options.accessMinutes * 60_000;
    const payload = Buffer.from(JSON.stringify({ s: sessionId, u: userId, e: expires })).toString("base64url");
    const signature = createHmac("sha256", this.signingKey).update(payload).digest("base64url");
    const session = this.database.db.prepare("SELECT expires_at FROM auth_sessions WHERE id=?").get(sessionId) as { expires_at: string };
    return { accessToken: `jat.${payload}.${signature}`, refreshToken, expiresAt: new Date(expires).toISOString(), refreshExpiresAt: session.expires_at, sessionId };
  }

  private sessionValid(row: any) {
    if (!row || row.revoked) return false;
    const time = Date.now();
    if (Date.parse(row.expires_at) <= time) return false;
    if (this.options.idleDays > 0 && Date.parse(row.last_used_at) + this.options.idleDays * 86_400_000 <= time) return false;
    return true;
  }

  /** Exchanges a refresh token for new tokens. Reusing an old refresh token ends the session. */
  refresh(refreshToken: string): TokenPair | undefined {
    const hash = sha256(refreshToken);
    const row = this.database.db.prepare("SELECT * FROM auth_sessions WHERE refresh_hash=? OR previous_refresh_hash=?").get(hash, hash) as any;
    if (!row) return undefined;
    if (row.previous_refresh_hash === hash) {
      this.revoke(row.id);
      return undefined;
    }
    const user = this.get(row.user_id);
    if (!this.sessionValid(row) || !user || user.disabled) return undefined;
    const next = randomBytes(32).toString("base64url");
    this.database.db
      .prepare("UPDATE auth_sessions SET previous_refresh_hash=refresh_hash,refresh_hash=?,last_used_at=? WHERE id=?")
      .run(sha256(next), now().toISOString(), row.id);
    return this.issue(row.id, row.user_id, next);
  }

  /** The user and session an access token belongs to, if it is genuine, unexpired and not revoked. */
  verify(token: string): { user: User; sessionId: string } | undefined {
    const [prefix, payload, signature] = token.split(".");
    if (prefix !== "jat" || !payload || !signature) return undefined;
    const expected = createHmac("sha256", this.signingKey).update(payload).digest();
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    let claims: { s: string; u: string; e: number };
    try {
      claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
      return undefined;
    }
    if (!(claims.e > Date.now())) return undefined;
    const row = this.database.db.prepare("SELECT * FROM auth_sessions WHERE id=? AND user_id=?").get(claims.s, claims.u);
    const user = this.get(claims.u);
    if (!this.sessionValid(row) || !user || user.disabled) return undefined;
    return { user, sessionId: claims.s };
  }

  sessions(userId?: string) {
    const rows = (userId
      ? this.database.db.prepare("SELECT * FROM auth_sessions WHERE user_id=? ORDER BY last_used_at DESC").all(userId)
      : this.database.db.prepare("SELECT * FROM auth_sessions ORDER BY last_used_at DESC").all()) as any[];
    return rows
      .filter((row) => this.sessionValid(row))
      .map((row) => ({ id: row.id, userId: row.user_id, client: row.client, createdAt: row.created_at, lastUsedAt: row.last_used_at, expiresAt: row.expires_at }));
  }

  revoke(sessionId: string) {
    return this.database.db.prepare("UPDATE auth_sessions SET revoked=1 WHERE id=?").run(sessionId).changes > 0;
  }

  revokeAll(userId: string) {
    return this.database.db.prepare("UPDATE auth_sessions SET revoked=1 WHERE user_id=? AND revoked=0").run(userId).changes;
  }

  /** Removes sessions that can no longer be used. */
  prune() {
    this.database.db.prepare("DELETE FROM auth_sessions WHERE revoked=1 OR expires_at<?").run(now().toISOString());
  }
}

/** Counts failed sign-ins per address and blocks after too many. */
export class LoginLimiter {
  private readonly failures = new Map<string, number[]>();

  constructor(private readonly max = 5, private readonly windowMs = 5 * 60_000, private readonly clock: () => number = Date.now) {}

  private recent(key: string) {
    const time = this.clock();
    const list = (this.failures.get(key) ?? []).filter((at) => time - at < this.windowMs);
    this.failures.set(key, list);
    return list;
  }

  blocked(key: string): number {
    const list = this.recent(key);
    return list.length >= this.max ? Math.ceil((list[0] + this.windowMs - this.clock()) / 1000) : 0;
  }

  fail(key: string) {
    this.recent(key).push(this.clock());
  }

  succeed(key: string) {
    this.failures.delete(key);
  }
}

// ---------------------------------------------------------------- network modes

export type NetworkMode = "local" | "lan" | "any";

const PRIVATE_V4 = [
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
  ["127.0.0.0", 8],
  ["100.64.0.0", 10]
] as const;

const v4 = (address: string) => address.split(".").reduce((value, part) => (value << 8) + Number(part), 0) >>> 0;

export function isLoopback(address: string): boolean {
  const plain = address.replace(/^::ffff:/, "");
  return plain === "::1" || (net.isIPv4(plain) && plain.startsWith("127."));
}

/** Private, link-local, loopback and carrier-grade NAT (Tailscale) addresses. */
export function isPrivateAddress(address: string): boolean {
  const plain = address.replace(/^::ffff:/, "");
  if (net.isIPv4(plain)) {
    return PRIVATE_V4.some(([base, bits]) => (v4(plain) & (~0 << (32 - bits))) >>> 0 === (v4(base) & (~0 << (32 - bits))) >>> 0);
  }
  if (net.isIPv6(plain)) {
    const lower = plain.toLowerCase();
    return lower === "::1" || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower);
  }
  return false;
}

export function addressAllowed(mode: NetworkMode, address: string): boolean {
  if (mode === "any") return true;
  if (mode === "local") return isLoopback(address);
  return isPrivateAddress(address);
}
