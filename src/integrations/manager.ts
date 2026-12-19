import type { EventBus } from "../events/event-bus.js";
import type { JarvisDatabase } from "../storage/database.js";
import type {
  IntegrationDiscovery,
  IntegrationState,
  JarvisIntegration,
} from "./types.js";

export type IntegrationLogLevel = "info" | "warn" | "error";

export interface IntegrationLogEntry {
  id?: number;
  integrationId: string;
  level: IntegrationLogLevel;
  message: string;
  detail?: unknown;
  at: string;
}

export interface IntegrationManagerOptions {
  events?: EventBus;
  database?: JarvisDatabase;
  /** Tells the user when an integration fails and when it recovers. */
  notify?: (title: string, body: string) => void;
  healthIntervalMs?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
}

interface Runtime {
  attempts: number;
  timer?: NodeJS.Timeout;
  nextRetryAt?: string;
  lastError?: string;
  lastConnectedAt?: string;
  lastCheckedAt?: string;
  discovered?: IntegrationDiscovery;
  /** The user has been told it failed, and has not yet been told it recovered. */
  notified: boolean;
}

const MAX_LOG_ROWS = 5000;
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Connects integrations, checks their health on a timer, reconnects failed ones with
 * backoff, keeps a log for each, and notifies the user when one fails or recovers.
 */
export class IntegrationManager {
  private readonly integrations = new Map<string, JarvisIntegration>();
  private readonly runtime = new Map<string, Runtime>();
  private readonly memoryLog: IntegrationLogEntry[] = [];
  private healthTimer?: NodeJS.Timeout;
  private stopped = false;
  private inserts = 0;
  /** Reconnects tried (retries and requested ones) and how many connected. */
  private readonly reconnects = { attempts: 0, successes: 0 };

  constructor(private readonly options: IntegrationManagerOptions = {}) {}

  register(integration: JarvisIntegration): void {
    if (this.integrations.has(integration.id)) {
      throw new Error(`Integration already registered: ${integration.id}`);
    }
    this.integrations.set(integration.id, integration);
    this.runtime.set(integration.id, { attempts: 0, notified: false });
  }

  get(id: string) {
    return this.integrations.get(id);
  }

  list() {
    return [...this.integrations.values()];
  }

  private rt(id: string): Runtime {
    const runtime = this.runtime.get(id);
    if (!runtime) throw new Error(`Unknown integration: ${id}`);
    return runtime;
  }

  status(id: string) {
    const integration = this.integrations.get(id);
    if (!integration) throw new Error(`Unknown integration: ${id}`);
    const runtime = this.rt(id);
    return {
      id: integration.id,
      name: integration.name,
      state: integration.state,
      mock: Boolean(integration.mock),
      capabilities: integration.capabilities,
      discovered: runtime.discovered ?? null,
      lastError: runtime.lastError ?? null,
      lastConnectedAt: runtime.lastConnectedAt ?? null,
      lastCheckedAt: runtime.lastCheckedAt ?? null,
      nextRetryAt: runtime.nextRetryAt ?? null,
      retryAttempts: runtime.attempts,
    };
  }

  log(
    integrationId: string,
    level: IntegrationLogLevel,
    text: string,
    detail?: unknown,
  ) {
    const entry: IntegrationLogEntry = {
      integrationId,
      level,
      message: text,
      ...(detail === undefined ? {} : { detail }),
      at: new Date().toISOString(),
    };

    const db = this.options.database?.db;
    if (db) {
      const result = db
        .prepare(
          "INSERT INTO integration_logs (integration_id,level,message,detail_json,at) VALUES (?,?,?,?,?)",
        )
        .run(
          integrationId,
          level,
          text,
          JSON.stringify(detail ?? {}),
          entry.at,
        );
      entry.id = Number(result.lastInsertRowid);
      if (++this.inserts % 100 === 0) {
        db.prepare("DELETE FROM integration_logs WHERE id <= ?").run(
          entry.id - MAX_LOG_ROWS,
        );
      }
    } else {
      this.memoryLog.push(entry);
      if (this.memoryLog.length > MAX_LOG_ROWS) this.memoryLog.shift();
    }

    this.options.events?.publish("integration.log", entry);
    return entry;
  }

  logs(
    filter: {
      integrationId?: string;
      level?: IntegrationLogLevel;
      limit?: number;
    } = {},
  ): IntegrationLogEntry[] {
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 1000);
    const db = this.options.database?.db;
    if (!db) {
      return this.memoryLog
        .filter(
          (entry) =>
            !filter.integrationId ||
            entry.integrationId === filter.integrationId,
        )
        .filter((entry) => !filter.level || entry.level === filter.level)
        .slice(-limit)
        .reverse();
    }

    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.integrationId) {
      where.push("integration_id=?");
      params.push(filter.integrationId);
    }
    if (filter.level) {
      where.push("level=?");
      params.push(filter.level);
    }
    const rows = db
      .prepare(
        `SELECT id,integration_id,level,message,detail_json,at FROM integration_logs
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY id DESC LIMIT ?`,
      )
      .all(...params, limit) as Array<{
      id: number;
      integration_id: string;
      level: IntegrationLogLevel;
      message: string;
      detail_json: string;
      at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      integrationId: row.integration_id,
      level: row.level,
      message: row.message,
      detail: JSON.parse(row.detail_json),
      at: row.at,
    }));
  }

  /** Publishes and logs a state change, and tells the user about failures and recoveries. */
  private observe(integration: JarvisIntegration, before: IntegrationState) {
    const after = integration.state;
    if (before === after) return;
    const runtime = this.rt(integration.id);

    this.options.events?.publish("integration.state", {
      id: integration.id,
      name: integration.name,
      state: after,
      previous: before,
      error: runtime.lastError ?? null,
    });
    this.log(
      integration.id,
      after === "error" ? "error" : "info",
      `${before} -> ${after}${after === "error" && runtime.lastError ? `: ${runtime.lastError}` : ""}`,
    );

    if (after === "error" && !runtime.notified) {
      runtime.notified = true;
      this.options.notify?.(
        `${integration.name} is not responding`,
        `${runtime.lastError ?? "The connection failed."} Jarvis will keep trying to reconnect.`,
      );
    } else if (after === "connected" && runtime.notified) {
      runtime.notified = false;
      this.options.notify?.(
        `${integration.name} is back`,
        `${integration.name} reconnected.`,
      );
    }
  }

  private scheduleRetry(integration: JarvisIntegration) {
    const runtime = this.rt(integration.id);
    if (this.stopped || runtime.timer) return;
    runtime.attempts += 1;
    const base = this.options.retryBaseMs ?? 5000;
    const delay = Math.min(
      this.options.retryMaxMs ?? 5 * 60 * 1000,
      base * 2 ** (runtime.attempts - 1),
    );
    runtime.nextRetryAt = new Date(Date.now() + delay).toISOString();
    runtime.timer = setTimeout(() => {
      runtime.timer = undefined;
      void this.reconnectCounted(integration.id);
    }, delay);
    runtime.timer.unref?.();
    this.log(
      integration.id,
      "info",
      `Reconnecting in ${Math.round(delay / 1000)}s (attempt ${runtime.attempts})`,
    );
  }

  private async discover(integration: JarvisIntegration) {
    if (!integration.discover) return;
    try {
      this.rt(integration.id).discovered = await integration.discover();
    } catch (error) {
      this.log(
        integration.id,
        "warn",
        `Capability discovery failed: ${message(error)}`,
      );
    }
  }

  async connect(id: string) {
    const integration = this.integrations.get(id);
    if (!integration) throw new Error(`Unknown integration: ${id}`);
    const runtime = this.rt(id);
    if (runtime.timer) {
      clearTimeout(runtime.timer);
      runtime.timer = undefined;
    }
    runtime.nextRetryAt = undefined;

    const before = integration.state;
    try {
      await integration.connect();
    } catch (error) {
      integration.state = "error";
      runtime.lastError = message(error);
    }

    if (integration.state === "connected") {
      runtime.attempts = 0;
      runtime.lastError = undefined;
      runtime.lastConnectedAt = new Date().toISOString();
      await this.discover(integration);
    }
    this.observe(integration, before);
    if (integration.state === "error") this.scheduleRetry(integration);
    return this.status(id);
  }

  /** Disconnects and connects again, starting the backoff over. */
  async reconnect(id: string) {
    const integration = this.integrations.get(id);
    if (!integration) throw new Error(`Unknown integration: ${id}`);
    this.rt(id).attempts = 0;
    this.log(id, "info", "Reconnect requested");
    try {
      await integration.disconnect();
    } catch (error) {
      this.log(
        id,
        "warn",
        `Disconnect before reconnect failed: ${message(error)}`,
      );
    }
    return this.reconnectCounted(id);
  }

  private async reconnectCounted(id: string) {
    this.reconnects.attempts++;
    const status = await this.connect(id);
    if (status.state === "connected") this.reconnects.successes++;
    return status;
  }

  reconnectMetrics() {
    return {
      ...this.reconnects,
      failures: this.reconnects.attempts - this.reconnects.successes,
    };
  }

  /** One health check: marks a failing integration as errored and schedules a reconnect. */
  async check(id: string) {
    const integration = this.integrations.get(id);
    if (!integration || integration.state === "disabled") return;
    const runtime = this.rt(id);
    const before = integration.state;
    const health = await integration
      .health()
      .catch((error) => ({ ok: false, detail: message(error) }));
    runtime.lastCheckedAt = new Date().toISOString();

    if (health.ok) {
      if (
        integration.state === "error" ||
        integration.state === "disconnected"
      ) {
        integration.state = "connected";
        runtime.attempts = 0;
        runtime.lastConnectedAt = runtime.lastCheckedAt;
      }
      runtime.lastError = undefined;
    } else {
      runtime.lastError = health.detail ?? "Health check failed";
      if (
        integration.state === "connected" ||
        integration.state === "disconnected"
      ) {
        integration.state = "error";
      }
    }

    this.observe(integration, before);
    if (integration.state === "error") this.scheduleRetry(integration);
  }

  async checkAll() {
    await Promise.all(
      this.list().map((integration) => this.check(integration.id)),
    );
  }

  async connectEnabled(): Promise<void> {
    this.stopped = false;
    if (!this.healthTimer) {
      this.healthTimer = setInterval(
        () => void this.checkAll(),
        this.options.healthIntervalMs ?? 60000,
      );
      this.healthTimer.unref?.();
    }
    await Promise.all(
      this.list().map((integration) => this.connect(integration.id)),
    );
  }

  /** Static capabilities plus what each integration discovered when it connected. */
  capabilities() {
    return this.list().map((integration) => ({
      id: integration.id,
      capabilities: [
        ...new Set([
          ...integration.capabilities,
          ...(this.rt(integration.id).discovered?.capabilities ?? []),
        ]),
      ],
    }));
  }

  async disconnectAll(): Promise<void> {
    this.stopped = true;
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = undefined;
    for (const runtime of this.runtime.values()) {
      if (runtime.timer) clearTimeout(runtime.timer);
      runtime.timer = undefined;
    }
    await Promise.allSettled(
      [...this.integrations.values()].map((item) => item.disconnect()),
    );
  }
}
