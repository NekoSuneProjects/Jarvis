import type { EventBus } from "../events/event-bus.js";
import type { JarvisDatabase } from "../storage/database.js";
import type { ToolRouter } from "../tools/tool-router.js";

type PollRow = {
  id: number;
  name: string;
  tool: string;
  input_json: string;
  watch_path: string | null;
  interval_seconds: number;
  enabled: number;
  last_value_json: string | null;
  last_run_at: string | null;
  last_error: string | null;
  created_at: string;
};

export interface PollInput {
  name: string;
  tool: string;
  input?: unknown;
  /** Dot path into the result to compare, e.g. "state"; the whole result by default. */
  watch?: string;
  intervalSeconds: number;
}

export const MIN_POLL_SECONDS = 10;

/** JSON with sorted keys, so equal values always compare equal. */
function stable(value: unknown): string {
  return (
    JSON.stringify(value, (_key, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(
            Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
          )
        : item,
    ) ?? "null"
  );
}

function pick(value: unknown, path?: string | null): unknown {
  if (!path) return value;
  return path
    .split(".")
    .reduce<unknown>(
      (current, key) =>
        current === null || current === undefined
          ? undefined
          : (current as Record<string, unknown>)[key],
      value,
    );
}

/**
 * Runs a tool on a schedule and publishes "poll.changed" when the watched value changes,
 * so routines can react to services that cannot push events. Tools run with the normal
 * permission checks; a tool set to "ask" cannot run unattended and the poll reports it.
 */
export class PollingService {
  private timer?: NodeJS.Timeout;
  private readonly running = new Set<number>();

  constructor(
    private readonly database: JarvisDatabase,
    private readonly tools: ToolRouter,
    private readonly events: EventBus,
  ) {}

  private row(id: number) {
    return this.database.db
      .prepare("SELECT * FROM polls WHERE id=?")
      .get(id) as PollRow | undefined;
  }

  private view(row: PollRow) {
    return {
      id: row.id,
      name: row.name,
      tool: row.tool,
      input: JSON.parse(row.input_json),
      watch: row.watch_path,
      intervalSeconds: row.interval_seconds,
      enabled: Boolean(row.enabled),
      lastValue:
        row.last_value_json === null ? null : JSON.parse(row.last_value_json),
      lastRunAt: row.last_run_at,
      lastError: row.last_error,
    };
  }

  create(input: PollInput) {
    if (!input.name.trim()) throw new Error("A poll needs a name");
    if (!this.tools.list().some((tool) => tool.name === input.tool)) {
      throw new Error(`Unknown tool: ${input.tool}`);
    }
    if (
      !Number.isFinite(input.intervalSeconds) ||
      input.intervalSeconds < MIN_POLL_SECONDS
    ) {
      throw new Error(`intervalSeconds must be at least ${MIN_POLL_SECONDS}`);
    }
    const result = this.database.db
      .prepare(
        `INSERT INTO polls (name,tool,input_json,watch_path,interval_seconds,enabled,created_at)
         VALUES (?,?,?,?,?,1,?)`,
      )
      .run(
        input.name.trim(),
        input.tool,
        JSON.stringify(input.input ?? {}),
        input.watch ?? null,
        Math.round(input.intervalSeconds),
        new Date().toISOString(),
      );
    return this.view(this.row(Number(result.lastInsertRowid))!);
  }

  list() {
    return (
      this.database.db
        .prepare("SELECT * FROM polls ORDER BY id")
        .all() as PollRow[]
    ).map((row) => this.view(row));
  }

  setEnabled(id: number, enabled: boolean) {
    return (
      this.database.db
        .prepare("UPDATE polls SET enabled=? WHERE id=?")
        .run(enabled ? 1 : 0, id).changes > 0
    );
  }

  delete(id: number) {
    return (
      this.database.db.prepare("DELETE FROM polls WHERE id=?").run(id).changes >
      0
    );
  }

  start(tickMs = 5000) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runDue(), tickMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async runDue() {
    const now = Date.now();
    const due = (
      this.database.db
        .prepare("SELECT * FROM polls WHERE enabled=1")
        .all() as PollRow[]
    ).filter(
      (row) =>
        !row.last_run_at ||
        Date.parse(row.last_run_at) + row.interval_seconds * 1000 <= now,
    );
    await Promise.all(due.map((row) => this.run(row.id)));
  }

  /** Runs one poll now. The first result is a baseline and does not count as a change. */
  async run(id: number) {
    const row = this.row(id);
    if (!row) throw new Error("Poll not found");
    if (this.running.has(id)) return this.view(row);
    this.running.add(id);
    const ranAt = new Date().toISOString();

    try {
      const result = await this.tools.execute(
        row.tool,
        JSON.parse(row.input_json),
      );
      const value = pick(result, row.watch_path);
      const serialized = stable(value);
      const previous = row.last_value_json;
      this.database.db
        .prepare(
          "UPDATE polls SET last_value_json=?, last_run_at=?, last_error=NULL WHERE id=?",
        )
        .run(serialized, ranAt, id);
      if (previous !== null && previous !== serialized) {
        this.events.publish("poll.changed", {
          id,
          name: row.name,
          tool: row.tool,
          value,
          previous: JSON.parse(previous),
        });
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      this.database.db
        .prepare("UPDATE polls SET last_run_at=?, last_error=? WHERE id=?")
        .run(ranAt, text, id);
      if (row.last_error !== text) {
        this.events.publish("poll.failed", {
          id,
          name: row.name,
          tool: row.tool,
          error: text,
        });
      }
    } finally {
      this.running.delete(id);
    }
    return this.view(this.row(id)!);
  }
}
