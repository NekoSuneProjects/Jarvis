import type { JarvisDatabase } from "../storage/database.js";

export type NetworkState = "online" | "offline" | "unknown";

export interface StaleInfo {
  stale: true;
  cachedAt: string;
  error: string;
}

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Errors that mean the network or service could not be reached, not a bad request. */
export function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return true;
  if (error instanceof TypeError && /fetch failed|network/i.test(error.message))
    return true;
  return /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|ENETUNREACH/.test(
    `${error.message} ${String((error as { cause?: unknown }).cause ?? "")}`,
  );
}

/**
 * Keeps the last good answer of online lookups, and returns it (marked stale) when the
 * service cannot be reached. Also tracks whether Jarvis looks online, from those calls.
 */
export class OfflineCache {
  private database?: JarvisDatabase;
  private readonly memory = new Map<
    string,
    { value: unknown; cachedAt: string }
  >();
  private onChange?: (state: NetworkState) => void;
  network: NetworkState = "unknown";

  attach(database: JarvisDatabase, onChange?: (state: NetworkState) => void) {
    this.database = database;
    this.onChange = onChange;
  }

  private setNetwork(state: NetworkState) {
    if (this.network === state) return;
    this.network = state;
    this.onChange?.(state);
  }

  private read(key: string): { value: unknown; cachedAt: string } | undefined {
    const db = this.database?.db;
    if (!db) return this.memory.get(key);
    const row = db
      .prepare("SELECT value_json,cached_at FROM offline_cache WHERE key=?")
      .get(key) as { value_json: string; cached_at: string } | undefined;
    return row
      ? { value: JSON.parse(row.value_json), cachedAt: row.cached_at }
      : undefined;
  }

  private write(key: string, value: unknown) {
    const cachedAt = new Date().toISOString();
    const db = this.database?.db;
    if (!db) {
      this.memory.set(key, { value, cachedAt });
      return;
    }
    db.prepare(
      `INSERT INTO offline_cache (key,value_json,cached_at) VALUES (?,?,?)
       ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, cached_at=excluded.cached_at`,
    ).run(key, JSON.stringify(value), cachedAt);
  }

  /**
   * Runs `fetcher`; on failure returns the cached answer if one is under a week old.
   * Object answers served from the cache carry an `offline` field saying so.
   */
  async wrap<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
    try {
      const value = await fetcher();
      this.setNetwork("online");
      this.write(key, value);
      return value;
    } catch (error) {
      if (isNetworkError(error)) this.setNetwork("offline");
      const cached = this.read(key);
      if (!cached || Date.now() - Date.parse(cached.cachedAt) > MAX_AGE_MS)
        throw error;
      const offline: StaleInfo = {
        stale: true,
        cachedAt: cached.cachedAt,
        error: error instanceof Error ? error.message : String(error),
      };
      const value = cached.value;
      return (
        value && typeof value === "object" && !Array.isArray(value)
          ? { ...(value as object), offline }
          : value
      ) as T;
    }
  }
}

export const offlineCache = new OfflineCache();
