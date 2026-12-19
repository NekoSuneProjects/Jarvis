import type { AssistantStore } from "./store.js";
import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { ToolRouter } from "../tools/tool-router.js";
import { ApprovalRequiredError } from "../permissions/permission-manager.js";
import type {
  ApprovalManager,
  ApprovalRequest,
} from "../permissions/approval-manager.js";

export type RoutineAction =
  | { type: "tool"; tool: string; input?: unknown }
  | { type: "delay"; ms: number }
  | { type: "event"; event: string; payload?: unknown }
  | {
      type: "branch";
      condition: RoutineCondition;
      then: RoutineAction[];
      else?: RoutineAction[];
    };

type RoutineRow = {
  id: number;
  name: string;
  enabled: number;
  trigger_json: string;
  actions_json: string;
  conditions_json: string;
};

type RoutineCondition = {
  source?:
    "device" | "network" | "weather" | "calendar" | "email" | "system" | "ai";
  tool?: string;
  input?: unknown;
  path?: string;
  equals?: unknown;
  notEquals?: unknown;
  contains?: string;
  exists?: boolean;
  after?: string;
  before?: string;
  all?: RoutineCondition[];
  any?: RoutineCondition[];
  not?: RoutineCondition;
};

export class RoutineEngine {
  private unsubscribe?: () => void;
  private interval?: NodeJS.Timeout;
  private readonly running = new Set<number>();
  private readonly lastTimeRun = new Map<number, string>();
  private readonly lastCompletedAt = new Map<number, number>();
  /** Routines paused on an approval, by routine id. */
  private readonly waiting = new Map<
    number,
    { approvalId: string; expiresAt: string }
  >();

  /** Running, or paused on an approval that has not expired. */
  private isBusy(id: number): boolean {
    if (this.running.has(id)) return true;
    const wait = this.waiting.get(id);
    if (!wait) return false;
    if (Date.parse(wait.expiresAt) > Date.now()) return true;
    this.waiting.delete(id);
    return false;
  }

  constructor(
    private readonly store: AssistantStore,
    private readonly tools: ToolRouter,
    private readonly events: EventBus,
    private readonly approvals?: ApprovalManager,
  ) {}

  start() {
    if (this.unsubscribe) return;
    this.unsubscribe = this.events.subscribe((event) => {
      void this.handleEvent(event);
    });
    this.interval = setInterval(() => void this.checkTimeTriggers(), 15000);
    void this.checkTimeTriggers();
  }

  stop() {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.interval) clearInterval(this.interval);
    this.interval = undefined;
  }

  private rows(): RoutineRow[] {
    return this.store.listRoutines() as RoutineRow[];
  }

  private getPath(value: any, path?: string): unknown {
    if (!path) return value;
    return path.split(".").reduce((current: any, key) => current?.[key], value);
  }

  private async conditionPass(
    condition: RoutineCondition,
    context: unknown,
  ): Promise<boolean> {
    if (condition.all) {
      const values = await Promise.all(
        condition.all.map((item) => this.conditionPass(item, context)),
      );
      if (!values.every(Boolean)) return false;
    }
    if (condition.any) {
      const values = await Promise.all(
        condition.any.map((item) => this.conditionPass(item, context)),
      );
      if (!values.some(Boolean)) return false;
    }
    if (condition.not && (await this.conditionPass(condition.not, context)))
      return false;

    let resolvedContext = context;
    if (condition.tool) {
      resolvedContext = await this.tools.execute(
        condition.tool,
        condition.input ?? {},
      );
    } else if (condition.source) {
      const sourceTools: Record<string, string> = {
        device: "devices.list",
        network: "system.monitor.network",
        weather: "weather.current",
        calendar: "calendar.events",
        email: "gmail.search",
        system: "system.monitor.summary",
        ai: "web.search.summarize",
      };
      const tool = sourceTools[condition.source];
      resolvedContext = await this.tools.execute(tool, condition.input ?? {});
    }

    const value = this.getPath(resolvedContext, condition.path);
    if ("equals" in condition && value !== condition.equals) return false;
    if ("notEquals" in condition && value === condition.notEquals) return false;
    if (
      condition.contains !== undefined &&
      !String(value ?? "").includes(condition.contains)
    )
      return false;
    if (
      condition.exists !== undefined &&
      (value !== undefined && value !== null) !== condition.exists
    )
      return false;

    if (condition.after || condition.before) {
      const hhmm = new Date().toTimeString().slice(0, 5);
      if (condition.after && hhmm < condition.after) return false;
      if (condition.before && hhmm > condition.before) return false;
    }
    return true;
  }

  private async conditionsPass(
    row: RoutineRow,
    context: unknown,
  ): Promise<boolean> {
    const conditions = JSON.parse(
      row.conditions_json || "[]",
    ) as RoutineCondition[];
    for (const condition of conditions) {
      if (!(await this.conditionPass(condition, context))) return false;
    }
    return true;
  }

  private mqttMatch(pattern: string, topic: string): boolean {
    const p = pattern.split("/");
    const t = topic.split("/");
    for (let i = 0; i < p.length; i++) {
      if (p[i] === "#") return true;
      if (t[i] === undefined) return false;
      if (p[i] !== "+" && p[i] !== t[i]) return false;
    }
    return p.length === t.length;
  }

  private async handleEvent(event: JarvisEvent) {
    if (event.type.startsWith("routine.")) return;

    for (const row of this.rows()) {
      if (!row.enabled || this.isBusy(row.id)) continue;
      const trigger = JSON.parse(row.trigger_json || "{}") as any;
      let matches = false;

      if (trigger.type === "event") {
        matches = trigger.event === event.type;
      } else if (trigger.type === "mqtt" && event.type === "mqtt.message") {
        const topic = String((event.payload as any)?.topic ?? "");
        matches = this.mqttMatch(String(trigger.topic ?? ""), topic);
      } else if (
        trigger.type === "device" &&
        event.type.startsWith("device.")
      ) {
        matches = !trigger.event || trigger.event === event.type;
      } else if (
        trigger.type === "presence" &&
        event.type.startsWith("presence.")
      ) {
        matches = !trigger.event || trigger.event === event.type;
      } else if (
        trigger.type === "voice" &&
        event.type === "voice.transcript"
      ) {
        const text = String((event.payload as any)?.text ?? "").toLowerCase();
        const phrase = String(trigger.phrase ?? "").toLowerCase();
        matches =
          Boolean(phrase) &&
          (trigger.match === "exact"
            ? text.trim() === phrase.trim()
            : text.includes(phrase));
      }

      const cooldownMs = Math.max(0, Number(trigger.cooldownMs ?? 0));
      const lastCompleted = this.lastCompletedAt.get(row.id) ?? 0;
      if (matches && cooldownMs > 0 && Date.now() - lastCompleted < cooldownMs)
        continue;
      if (matches && (await this.conditionsPass(row, event))) {
        void this.run(row.id, { event });
      }
    }
  }

  private async checkTimeTriggers() {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}:${hhmm}`;

    for (const row of this.rows()) {
      if (!row.enabled || this.isBusy(row.id)) continue;
      const trigger = JSON.parse(row.trigger_json || "{}") as any;
      if (trigger.type !== "time" || trigger.at !== hhmm) continue;
      if (Array.isArray(trigger.days) && !trigger.days.includes(now.getDay()))
        continue;
      if (this.lastTimeRun.get(row.id) === dateKey) continue;
      this.lastTimeRun.set(row.id, dateKey);
      if (await this.conditionsPass(row, { time: now.toISOString() })) {
        void this.run(row.id, { time: now.toISOString() });
      }
    }
  }

  async triggerWebhook(key: string, payload: unknown) {
    const matches = this.rows().filter((row) => {
      if (!row.enabled) return false;
      const trigger = JSON.parse(row.trigger_json || "{}") as any;
      return trigger.type === "webhook" && trigger.key === key;
    });

    const results = [];
    for (const row of matches) {
      if (await this.conditionsPass(row, { payload })) {
        results.push(await this.run(row.id, { webhook: key, payload }));
      }
    }
    return results;
  }

  async run(id: number, context: unknown = {}) {
    const row = this.store.getRoutine(id) as RoutineRow | undefined;
    if (!row) throw new Error("Routine not found");
    if (!row.enabled) throw new Error("Routine is disabled");
    if (this.isBusy(id)) throw new Error("Routine is already running");
    if (!(await this.conditionsPass(row, context))) {
      return {
        id: row.id,
        name: row.name,
        skipped: true,
        reason: "conditions",
      };
    }

    this.events.publish("routine.started", { id: row.id, name: row.name });
    return this.execute(row, 0, context, []);
  }

  /**
   * Runs a routine's actions from `start`. A tool that needs approval pauses the routine:
   * an approval request is raised and the routine continues once it is approved.
   */
  private async execute(
    row: RoutineRow,
    start: number,
    context: unknown,
    results: unknown[],
  ) {
    this.running.add(row.id);

    try {
      const actions = JSON.parse(row.actions_json) as RoutineAction[];

      // Actions inside a branch run as one step: a tool there that needs approval fails
      // the routine instead of pausing it, because a routine resumes at a top-level step.
      const runNested = async (items: RoutineAction[]): Promise<unknown[]> => {
        const output: unknown[] = [];
        for (const action of items) output.push(await runOne(action));
        return output;
      };
      const runOne = async (action: RoutineAction): Promise<unknown> => {
        if (action.type === "delay") {
          const ms = Math.max(0, Math.min(action.ms, 60 * 60 * 1000));
          await new Promise((resolve) => setTimeout(resolve, ms));
          return { type: "delay", ms };
        }
        if (action.type === "tool")
          return this.tools.execute(action.tool, action.input);
        if (action.type === "event") {
          this.events.publish(action.event, action.payload ?? {});
          return { type: "event", event: action.event };
        }
        const branch = (await this.conditionPass(action.condition, context))
          ? action.then
          : (action.else ?? []);
        return { type: "branch", results: await runNested(branch) };
      };

      for (let step = start; step < actions.length; step++) {
        const action = actions[step];
        if (action.type !== "tool") {
          results.push(await runOne(action));
          continue;
        }
        try {
          results.push(await this.tools.execute(action.tool, action.input));
        } catch (error) {
          if (!(error instanceof ApprovalRequiredError) || !this.approvals)
            throw error;
          const approval = this.approvals.request({
            tool: action.tool,
            capability: error.capability,
            input: action.input ?? {},
            actor: `routine:${row.id}`,
            resume: { kind: "routine", routineId: row.id, step, context },
          });
          this.waiting.set(row.id, {
            approvalId: approval.id,
            expiresAt: approval.expiresAt,
          });
          this.events.publish("approval.requested", approval);
          this.events.publish("routine.waiting", {
            id: row.id,
            name: row.name,
            step,
            tool: action.tool,
            approvalId: approval.id,
          });
          return {
            id: row.id,
            name: row.name,
            waiting: true,
            approval,
            results,
          };
        }
      }

      this.events.publish("routine.completed", { id: row.id, name: row.name });
      this.lastCompletedAt.set(row.id, Date.now());
      this.store.audit("routine", `routine.run:${row.name}`, { id: row.id });
      return { id: row.id, name: row.name, results };
    } catch (error) {
      this.events.publish("routine.failed", {
        id: row.id,
        name: row.name,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      this.running.delete(row.id);
    }
  }

  /**
   * Continues a paused routine once its approval is decided. `outcome` is the result of
   * the approved tool call, or why it did not run.
   */
  async resumeAfterApproval(
    approval: ApprovalRequest,
    outcome: { ok: true; result: unknown } | { ok: false; error: string },
  ) {
    const resume = approval.resume;
    if (!resume || resume.kind !== "routine") return undefined;
    if (this.waiting.get(resume.routineId)?.approvalId === approval.id) {
      this.waiting.delete(resume.routineId);
    }

    const row = this.store.getRoutine(resume.routineId) as
      RoutineRow | undefined;
    if (!row) return undefined;
    const stop = (error: string) => {
      this.events.publish("routine.failed", {
        id: row.id,
        name: row.name,
        error,
      });
      return { id: row.id, name: row.name, error };
    };

    if (!outcome.ok)
      return stop(
        outcome.error === "denied"
          ? `${approval.tool} was denied`
          : outcome.error,
      );
    if (!row.enabled)
      return stop("Routine was disabled while waiting for approval");
    if (this.running.has(row.id)) return stop("Routine is already running");

    try {
      return await this.execute(row, resume.step + 1, resume.context, [
        outcome.result,
      ]);
    } catch (error) {
      return {
        id: row.id,
        name: row.name,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
