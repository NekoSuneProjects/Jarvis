import type { JarvisDatabase } from "./database.js";

/** Small key/value store for user preferences such as units or the home location. */
export class Settings {
  constructor(private readonly database: JarvisDatabase) {}

  get<T>(key: string, fallback: T): T {
    const row = this.database.db
      .prepare("SELECT value_json FROM settings WHERE key=?")
      .get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown): void {
    if (value === undefined || value === null) {
      this.database.db.prepare("DELETE FROM settings WHERE key=?").run(key);
      return;
    }
    this.database.db
      .prepare(
        `INSERT INTO settings (key,value_json,updated_at) VALUES (?,?,?)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }
}
