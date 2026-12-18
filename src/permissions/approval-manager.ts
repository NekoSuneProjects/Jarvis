import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export interface ApprovalRequest {
  id: string;
  tool: string;
  capability: string;
  input: unknown;
  actor: string;
  conversationId: string | null;
  createdAt: string;
  expiresAt: string;
}

export type ApprovalDecision = "once" | "always" | "deny";

export const APPROVAL_DECISIONS: readonly ApprovalDecision[] = ["once", "always", "deny"];

/**
 * Holds tool calls that are waiting for a person to approve them.
 * Requests live in memory only, so nothing stale can be approved after a restart.
 */
export class ApprovalManager {
  private readonly pending = new Map<string, ApprovalRequest>();

  constructor(private readonly ttlMs = 10 * 60 * 1000) {}

  request(details: {
    tool: string;
    capability: string;
    input: unknown;
    actor: string;
    conversationId?: string | null;
  }): ApprovalRequest {
    const conversationId = details.conversationId ?? null;

    // Models often retry a blocked call; reuse the request instead of stacking duplicates.
    const existing = this.list().find(
      (item) =>
        item.tool === details.tool &&
        item.actor === details.actor &&
        item.conversationId === conversationId &&
        isDeepStrictEqual(item.input, details.input)
    );
    if (existing) return existing;

    const createdAt = Date.now();
    const request: ApprovalRequest = {
      id: randomUUID(),
      tool: details.tool,
      capability: details.capability,
      // Copy it, so what runs is exactly what was shown for approval.
      input: structuredClone(details.input),
      actor: details.actor,
      conversationId,
      createdAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(createdAt + this.ttlMs).toISOString()
    };
    this.pending.set(request.id, request);
    return request;
  }

  list(): ApprovalRequest[] {
    const now = Date.now();
    for (const [id, item] of this.pending) {
      if (Date.parse(item.expiresAt) <= now) this.pending.delete(id);
    }
    return [...this.pending.values()];
  }

  /** Removes and returns a request, so each one can be acted on only once. */
  take(id: string): ApprovalRequest | undefined {
    const item = this.list().find((entry) => entry.id === id);
    if (item) this.pending.delete(id);
    return item;
  }
}
