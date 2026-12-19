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
  { capability: "system.admin", decision: "deny" },
  { capability: "plugins.read", decision: "allow" },
  { capability: "plugins.manage", decision: "ask" },
  { capability: "news.read", decision: "allow" },
  { capability: "news.settings", decision: "allow" },
  { capability: "weather.settings", decision: "allow" },
  { capability: "network.read", decision: "allow" },
  { capability: "network.control", decision: "ask" },
  { capability: "system.audio", decision: "allow" },
  { capability: "system.services", decision: "ask" },
  { capability: "system.tasks", decision: "ask" },
  { capability: "system.startup", decision: "ask" },
  { capability: "ai.read", decision: "allow" },
  { capability: "ai.generate", decision: "ask" },
  { capability: "ai.gateway", decision: "ask" },
];

const STRICTNESS: Record<PermissionDecision, number> = {
  allow: 0,
  ask: 1,
  deny: 2,
};

export const PERMISSION_DECISIONS: readonly PermissionDecision[] = [
  "allow",
  "ask",
  "deny",
];

export class PermissionManager {
  private readonly rules = new Map<string, PermissionDecision>();
  /**
   * Rules for one device. They only take effect when stricter than the global rule, so
   * a client that names a device can never gain a permission by doing so.
   */
  private readonly deviceRules = new Map<
    string,
    Map<string, PermissionDecision>
  >();
  /** Rules for single tools; they replace the capability rule for that tool. */
  private readonly toolRules = new Map<string, PermissionDecision>();
  private readonly oneTimeApprovals = new Set<string>();
  private emergencyStopped = false;

  constructor(
    private readonly database?: JarvisDatabase,
    rules: PermissionRule[] = DEFAULT_RULES,
  ) {
    const saved = (this.database?.db
      .prepare("SELECT capability,decision FROM permission_settings")
      .all() ?? []) as PermissionRule[];

    for (const rule of [...rules, ...saved]) {
      this.rules.set(rule.capability, rule.decision);
    }

    const deviceSaved = (this.database?.db
      .prepare("SELECT device_id,capability,decision FROM device_permissions")
      .all() ?? []) as Array<{
      device_id: string;
      capability: string;
      decision: PermissionDecision;
    }>;
    for (const row of deviceSaved) {
      this.deviceMap(row.device_id).set(row.capability, row.decision);
    }
  }

  private deviceMap(deviceId: string) {
    let map = this.deviceRules.get(deviceId);
    if (!map) {
      map = new Map();
      this.deviceRules.set(deviceId, map);
    }
    return map;
  }

  /** The decision for a capability; for a device, its own rule when that is stricter. */
  get(capability: string, deviceId?: string | null): PermissionDecision {
    const global = this.rules.get(capability) ?? "ask";
    const own = deviceId
      ? this.deviceRules.get(deviceId)?.get(capability)
      : undefined;
    return own && STRICTNESS[own] > STRICTNESS[global] ? own : global;
  }

  set(capability: string, decision: PermissionDecision): void {
    this.rules.set(capability, decision);
    this.database?.db
      .prepare(
        `INSERT INTO permission_settings (capability,decision,updated_at)
         VALUES (?,?,?)
         ON CONFLICT(capability) DO UPDATE SET
           decision=excluded.decision,
           updated_at=excluded.updated_at`,
      )
      .run(capability, decision, new Date().toISOString());
  }

  /** A starting rule for a capability nothing has set yet, such as one a plugin brings. */
  setDefault(capability: string, decision: PermissionDecision): void {
    if (!this.rules.has(capability)) this.rules.set(capability, decision);
  }

  /** Sets or, with null, removes a device's rule for a capability. */
  setForDevice(
    deviceId: string,
    capability: string,
    decision: PermissionDecision | null,
  ): void {
    if (decision === null) {
      this.deviceRules.get(deviceId)?.delete(capability);
      this.database?.db
        .prepare(
          "DELETE FROM device_permissions WHERE device_id=? AND capability=?",
        )
        .run(deviceId, capability);
      return;
    }
    this.deviceMap(deviceId).set(capability, decision);
    this.database?.db
      .prepare(
        `INSERT INTO device_permissions (device_id,capability,decision,updated_at)
         VALUES (?,?,?,?)
         ON CONFLICT(device_id,capability) DO UPDATE SET
           decision=excluded.decision,
           updated_at=excluded.updated_at`,
      )
      .run(deviceId, capability, decision, new Date().toISOString());
  }

  listForDevice(deviceId: string) {
    return [
      ...(this.deviceRules.get(deviceId) ??
        new Map<string, PermissionDecision>()),
    ].map(([capability, decision]) => ({
      capability,
      decision,
      effective: this.get(capability, deviceId),
    }));
  }

  list(): PermissionRule[] {
    return [...this.rules.entries()].map(([capability, decision]) => ({
      capability,
      decision,
    }));
  }

  listToolRules() {
    return [...this.toolRules.entries()].map(([tool, decision]) => ({
      tool,
      decision,
    }));
  }

  setTool(tool: string, decision: PermissionDecision) {
    this.toolRules.set(tool, decision);
  }

  approveOnce(tool: string) {
    this.oneTimeApprovals.add(tool);
  }

  setEmergencyStop(enabled: boolean) {
    this.emergencyStopped = enabled;
  }

  get emergencyStop() {
    return this.emergencyStopped;
  }

  /**
   * The check for running a tool: the emergency stop, a one-time approval, the tool's own
   * rule if it has one, else its capability rule. A stricter device rule still applies.
   */
  assertToolAllowed(
    tool: string,
    capability: string,
    approved = false,
    deviceId?: string | null,
  ): void {
    const safeDuringEmergency =
      capability === "assistant.chat" ||
      capability === "assistant.local" ||
      capability.endsWith(".read") ||
      capability === "web.search";
    if (this.emergencyStopped && !safeDuringEmergency) {
      throw new Error(`Emergency stop active: ${tool}`);
    }

    if (this.oneTimeApprovals.delete(tool)) return;

    const toolRule = this.toolRules.get(tool);
    let decision = this.get(capability, deviceId);
    if (toolRule) {
      const device = deviceId
        ? this.deviceRules.get(deviceId)?.get(capability)
        : undefined;
      decision =
        device && STRICTNESS[device] > STRICTNESS[toolRule] ? device : toolRule;
    }
    if (decision === "deny") throw new Error(`Permission denied: ${tool}`);
    if (decision === "ask" && !approved)
      throw new ApprovalRequiredError(capability);
  }

  /** `approved` satisfies an "ask" rule for one call. It never overrides "deny". */
  assertAllowed(
    capability: string,
    approved = false,
    deviceId?: string | null,
  ): void {
    const decision = this.get(capability, deviceId);
    if (decision === "deny")
      throw new Error(`Permission denied: ${capability}`);
    if (decision === "ask" && !approved)
      throw new ApprovalRequiredError(capability);
  }
}
