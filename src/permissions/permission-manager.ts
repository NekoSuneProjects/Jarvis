import type { JarvisDatabase } from "../storage/database.js";

export type PermissionDecision = "allow" | "ask" | "deny";

export interface PermissionRule {
  capability: string;
  decision: PermissionDecision;
}

/** Thrown when a capability is set to "ask" and nobody has approved the call yet. */
export class ApprovalRequiredError extends Error {
  constructor(readonly capability: string) {
    super(`Permission requires approval: ${capability}`);
    this.name = "ApprovalRequiredError";
  }
}

const DEFAULT_RULES: PermissionRule[] = [
  { capability: "assistant.chat", decision: "allow" },
  { capability: "assistant.local", decision: "allow" },
  { capability: "smart-home.read", decision: "allow" },
  { capability: "smart-home.control", decision: "ask" },
  { capability: "mqtt.subscribe", decision: "allow" },
  { capability: "mqtt.publish", decision: "ask" },
  { capability: "web.search", decision: "allow" },
  { capability: "weather.read", decision: "allow" },
  { capability: "media.read", decision: "allow" },
  { capability: "media.control", decision: "allow" },
  { capability: "docker.read", decision: "allow" },
  { capability: "docker.control", decision: "ask" },
  { capability: "network.wol", decision: "ask" },
  { capability: "computer.clipboard", decision: "ask" },
  { capability: "computer.screenshot", decision: "ask" },
  { capability: "computer.input", decision: "ask" },
  { capability: "computer.window", decision: "ask" },
  { capability: "system.power", decision: "ask" },
  { capability: "browser.navigate", decision: "allow" },
  { capability: "browser.read", decision: "allow" },
  { capability: "browser.interact", decision: "ask" },
  { capability: "communication.read", decision: "allow" },
  { capability: "communication.send", decision: "ask" },
  { capability: "calendar.read", decision: "allow" },
  { capability: "calendar.write", decision: "ask" },
  { capability: "drive.read", decision: "allow" },
  { capability: "drive.write", decision: "ask" },
  { capability: "development.read", decision: "allow" },
  { capability: "development.write", decision: "ask" },
  { capability: "memory.read", decision: "allow" },
  { capability: "memory.write", decision: "ask" },
  { capability: "devices.read", decision: "allow" },
  { capability: "devices.manage", decision: "ask" },
  { capability: "notifications.read", decision: "allow" },
  { capability: "notifications.send", decision: "allow" },
  { capability: "utility.read", decision: "allow" },
  { capability: "secrets.manage", decision: "ask" },
  { capability: "android.read", decision: "allow" },
  { capability: "android.control", decision: "ask" },
  { capability: "system.read", decision: "allow" },
  { capability: "computer.open_app", decision: "ask" },
  { capability: "computer.keyboard", decision: "ask" },
  { capability: "computer.mouse", decision: "ask" },
  { capability: "files.read", decision: "ask" },
  { capability: "files.write", decision: "ask" },
  { capability: "files.delete", decision: "deny" },
  { capability: "system.shell", decision: "ask" },
  { capability: "system.admin", decision: "deny" }
];

export class PermissionManager {
  private readonly rules = new Map<string, PermissionDecision>();

  constructor(
    private readonly database?: JarvisDatabase,
    rules: PermissionRule[] = DEFAULT_RULES
  ) {
    const saved = (this.database?.db
      .prepare("SELECT capability,decision FROM permission_settings")
      .all() ?? []) as PermissionRule[];

    for (const rule of [...rules, ...saved]) {
      this.rules.set(rule.capability, rule.decision);
    }
  }

  get(capability: string): PermissionDecision {
    return this.rules.get(capability) ?? "ask";
  }

  set(capability: string, decision: PermissionDecision): void {
    this.rules.set(capability, decision);
    this.database?.db
      .prepare(
        `INSERT INTO permission_settings (capability,decision,updated_at)
         VALUES (?,?,?)
         ON CONFLICT(capability) DO UPDATE SET
           decision=excluded.decision,
           updated_at=excluded.updated_at`
      )
      .run(capability, decision, new Date().toISOString());
  }

  list(): PermissionRule[] {
    return [...this.rules.entries()].map(([capability, decision]) => ({
      capability,
      decision
    }));
  }

  /** `approved` satisfies an "ask" rule for one call. It never overrides "deny". */
  assertAllowed(capability: string, approved = false): void {
    const decision = this.get(capability);
    if (decision === "deny") throw new Error(`Permission denied: ${capability}`);
    if (decision === "ask" && !approved) throw new ApprovalRequiredError(capability);
  }
}
