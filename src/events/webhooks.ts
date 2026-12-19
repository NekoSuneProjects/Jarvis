import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { SecretVault } from "../security/secret-vault.js";
import type { JarvisDatabase } from "../storage/database.js";
import type { EventBus, JarvisEvent } from "./event-bus.js";
import type { EventQueue } from "./event-queue.js";

const SOURCE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;
/** Events too frequent for wildcard subscriptions; they must be named exactly. */
const NOISY = new Set(["chat.delta", "integration.log"]);

export function eventMatches(pattern: string, type: string): boolean {
  if (pattern === type) return true;
  if (NOISY.has(type)) return false;
  if (pattern === "*") return true;
  return pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1));
}

function sameSecret(expected: string, actual: string) {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signature(secret: string, body: string) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/**
 * Incoming webhooks: other services post to /api/v1/webhooks/in/<source> with that
 * source's secret, and Jarvis publishes the body as a "webhook.<source>" event.
 * Outgoing webhooks: Jarvis posts matching events to subscribed URLs, signed with HMAC,
 * through the background queue so failed deliveries are retried.
 */
export class WebhookService {
  private unsubscribe?: () => void;

  constructor(
    private readonly database: JarvisDatabase,
    private readonly vault: SecretVault,
    private readonly events: EventBus,
    private readonly queue: EventQueue,
  ) {
    queue.handle(
      "webhook.inbound",
      async (payload: {
        source: string;
        body: unknown;
        receivedAt: string;
      }) => {
        this.events.publish(`webhook.${payload.source}`, payload);
      },
    );
    queue.handle(
      "webhook.deliver",
      async (payload: { subscriptionId: string; event: JarvisEvent }) => {
        await this.deliver(payload.subscriptionId, payload.event);
      },
    );
  }

  // ---- incoming ----

  createSource(name: string) {
    if (!SOURCE_NAME.test(name)) {
      throw new Error(
        "Source names use lowercase letters, digits, dash and underscore",
      );
    }
    const secret = randomBytes(24).toString("base64url");
    this.vault.set(`webhook.in.${name}`, secret);
    this.database.db
      .prepare(
        "INSERT INTO webhook_sources (name,created_at) VALUES (?,?) ON CONFLICT(name) DO NOTHING",
      )
      .run(name, new Date().toISOString());
    return {
      name,
      secret,
      path: `/api/v1/webhooks/in/${name}`,
      event: `webhook.${name}`,
    };
  }

  listSources() {
    return this.database.db
      .prepare("SELECT name,created_at FROM webhook_sources ORDER BY name")
      .all();
  }

  deleteSource(name: string) {
    this.vault.delete(`webhook.in.${name}`);
    return (
      this.database.db
        .prepare("DELETE FROM webhook_sources WHERE name=?")
        .run(name).changes > 0
    );
  }

  /** Accepts a post if the source exists and the secret matches, and queues its event. */
  receive(name: string, secret: string, body: unknown): number | undefined {
    const known = this.database.db
      .prepare("SELECT 1 FROM webhook_sources WHERE name=?")
      .get(name);
    const expected = known ? this.vault.get(`webhook.in.${name}`) : undefined;
    if (!expected || !secret || !sameSecret(expected, secret)) return undefined;
    return this.queue.enqueue(
      "webhook.inbound",
      { source: name, body, receivedAt: new Date().toISOString() },
      {
        maxAttempts: 1,
      },
    );
  }

  // ---- outgoing ----

  addSubscription(url: string, patterns: string[]) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Webhook URLs must be http or https");
    }
    if (!patterns.length)
      throw new Error("List at least one event, e.g. integration.* or *");
    const id = randomUUID();
    const secret = randomBytes(24).toString("base64url");
    this.vault.set(`webhook.out.${id}`, secret);
    this.database.db
      .prepare(
        "INSERT INTO webhook_subscriptions (id,url,events_json,enabled,created_at) VALUES (?,?,?,1,?)",
      )
      .run(id, url, JSON.stringify(patterns), new Date().toISOString());
    return { id, url, events: patterns, secret };
  }

  listSubscriptions() {
    const rows = this.database.db
      .prepare(
        "SELECT id,url,events_json,enabled,created_at FROM webhook_subscriptions ORDER BY created_at",
      )
      .all() as Array<{
      id: string;
      url: string;
      events_json: string;
      enabled: number;
      created_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      events: JSON.parse(row.events_json) as string[],
      enabled: Boolean(row.enabled),
      createdAt: row.created_at,
    }));
  }

  deleteSubscription(id: string) {
    this.vault.delete(`webhook.out.${id}`);
    return (
      this.database.db
        .prepare("DELETE FROM webhook_subscriptions WHERE id=?")
        .run(id).changes > 0
    );
  }

  start() {
    if (this.unsubscribe) return;
    this.unsubscribe = this.events.subscribe((event) => {
      // Never forward the queue's own events, so a failing delivery cannot feed itself.
      if (event.type.startsWith("queue.")) return;
      for (const subscription of this.listSubscriptions()) {
        if (
          subscription.enabled &&
          subscription.events.some((pattern) =>
            eventMatches(pattern, event.type),
          )
        ) {
          this.queue.enqueue(
            "webhook.deliver",
            { subscriptionId: subscription.id, event },
            { maxAttempts: 6 },
          );
        }
      }
    });
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private async deliver(subscriptionId: string, event: JarvisEvent) {
    const subscription = this.listSubscriptions().find(
      (item) => item.id === subscriptionId,
    );
    if (!subscription || !subscription.enabled) return;
    const body = JSON.stringify(event);
    const secret = this.vault.get(`webhook.out.${subscriptionId}`) ?? "";
    const response = await fetch(subscription.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-jarvis-event": event.type,
        "x-jarvis-signature": signature(secret, body),
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw new Error(
        `Webhook ${subscription.url} answered HTTP ${response.status}`,
      );
  }
}
