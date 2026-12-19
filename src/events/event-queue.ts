import type { JarvisDatabase } from "../storage/database.js";
import type { EventBus } from "./event-bus.js";

export type JobStatus = "pending" | "running" | "done" | "failed";

export interface QueuedJob {
  id: number;
  type: string;
  payload: unknown;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  availableAt: string;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
}

type JobRow = {
  id: number;
  type: string;
  payload_json: string;
  status: JobStatus;
  attempts: number;
  max_attempts: number;
  available_at: string;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
};

export type JobHandler = (payload: any, job: QueuedJob) => Promise<void>;

export interface EventQueueOptions {
  pollMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
}

const toJob = (row: JobRow): QueuedJob => ({
  id: row.id,
  type: row.type,
  payload: JSON.parse(row.payload_json),
  status: row.status,
  attempts: row.attempts,
  maxAttempts: row.max_attempts,
  availableAt: row.available_at,
  lastError: row.last_error,
  createdAt: row.created_at,
  finishedAt: row.finished_at,
});

/**
 * Work that runs in the background, one job at a time, and survives restarts. A job
 * that throws is retried with backoff until it has used its attempts.
 */
export class EventQueue {
  private readonly handlers = new Map<string, JobHandler>();
  private timer?: NodeJS.Timeout;
  private draining?: Promise<void>;

  constructor(
    private readonly database: JarvisDatabase,
    private readonly events?: EventBus,
    private readonly options: EventQueueOptions = {},
  ) {}

  handle(type: string, handler: JobHandler) {
    this.handlers.set(type, handler);
  }

  enqueue(
    type: string,
    payload: unknown,
    options: { maxAttempts?: number; delayMs?: number } = {},
  ) {
    const now = Date.now();
    const result = this.database.db
      .prepare(
        `INSERT INTO event_queue (type,payload_json,status,attempts,max_attempts,available_at,created_at)
         VALUES (?,?, 'pending',0,?,?,?)`,
      )
      .run(
        type,
        JSON.stringify(payload ?? null),
        Math.max(1, options.maxAttempts ?? 5),
        new Date(now + (options.delayMs ?? 0)).toISOString(),
        new Date(now).toISOString(),
      );
    if (this.timer) void this.drain();
    return Number(result.lastInsertRowid);
  }

  start() {
    if (this.timer) return;
    const db = this.database.db;
    // Jobs that were running when Jarvis stopped run again.
    db.prepare(
      "UPDATE event_queue SET status='pending' WHERE status='running'",
    ).run();
    db.prepare(
      "DELETE FROM event_queue WHERE status='done' AND finished_at < ?",
    ).run(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
    this.timer = setInterval(
      () => void this.drain(),
      this.options.pollMs ?? 1000,
    );
    this.timer.unref?.();
    void this.drain();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.draining;
  }

  /** Runs every job that is due. Concurrent calls share one run. */
  drain(): Promise<void> {
    this.draining ??= this.runDue().finally(() => {
      this.draining = undefined;
    });
    return this.draining;
  }

  private async runDue() {
    const db = this.database.db;
    for (;;) {
      const row = db
        .prepare(
          `SELECT * FROM event_queue WHERE status='pending' AND available_at <= ?
           ORDER BY available_at, id LIMIT 1`,
        )
        .get(new Date().toISOString()) as JobRow | undefined;
      if (!row) return;

      db.prepare(
        "UPDATE event_queue SET status='running', attempts=attempts+1 WHERE id=?",
      ).run(row.id);
      const job = toJob({
        ...row,
        status: "running",
        attempts: row.attempts + 1,
      });
      const handler = this.handlers.get(job.type);

      try {
        if (!handler) throw new Error(`No handler for ${job.type}`);
        await handler(job.payload, job);
        db.prepare(
          "UPDATE event_queue SET status='done', last_error=NULL, finished_at=? WHERE id=?",
        ).run(new Date().toISOString(), job.id);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        if (!handler || job.attempts >= job.maxAttempts) {
          db.prepare(
            "UPDATE event_queue SET status='failed', last_error=?, finished_at=? WHERE id=?",
          ).run(text, new Date().toISOString(), job.id);
          this.events?.publish("queue.failed", {
            id: job.id,
            type: job.type,
            error: text,
          });
        } else {
          const base = this.options.retryBaseMs ?? 5000;
          const delay = Math.min(
            this.options.retryMaxMs ?? 10 * 60 * 1000,
            base * 2 ** (job.attempts - 1),
          );
          db.prepare(
            "UPDATE event_queue SET status='pending', last_error=?, available_at=? WHERE id=?",
          ).run(text, new Date(Date.now() + delay).toISOString(), job.id);
        }
      }
    }
  }

  get(id: number): QueuedJob | undefined {
    const row = this.database.db
      .prepare("SELECT * FROM event_queue WHERE id=?")
      .get(id) as JobRow | undefined;
    return row ? toJob(row) : undefined;
  }

  list(filter: { status?: JobStatus; limit?: number } = {}): QueuedJob[] {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 500);
    const rows = (
      filter.status
        ? this.database.db
            .prepare(
              "SELECT * FROM event_queue WHERE status=? ORDER BY id DESC LIMIT ?",
            )
            .all(filter.status, limit)
        : this.database.db
            .prepare("SELECT * FROM event_queue ORDER BY id DESC LIMIT ?")
            .all(limit)
    ) as JobRow[];
    return rows.map(toJob);
  }

  stats(): Record<JobStatus, number> {
    const counts = { pending: 0, running: 0, done: 0, failed: 0 };
    const rows = this.database.db
      .prepare(
        "SELECT status, COUNT(*) AS count FROM event_queue GROUP BY status",
      )
      .all() as Array<{ status: JobStatus; count: number }>;
    for (const row of rows) counts[row.status] = row.count;
    return counts;
  }

  /** Runs a failed job again with fresh attempts. */
  retry(id: number): boolean {
    const result = this.database.db
      .prepare(
        `UPDATE event_queue SET status='pending', attempts=0, available_at=?, finished_at=NULL
         WHERE id=? AND status='failed'`,
      )
      .run(new Date().toISOString(), id);
    if (result.changes && this.timer) void this.drain();
    return result.changes > 0;
  }
}
