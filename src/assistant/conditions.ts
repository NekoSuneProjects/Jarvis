import { z } from "zod";

/**
 * IF/THEN conditions for routines. A list of conditions must all pass. Each condition
 * either combines others (all / any / not) or reads one value and compares it.
 *
 * Values come from:
 * - the routine's context (the triggering event, webhook payload, earlier results): `path`
 * - a read-only tool, such as system.info or weather.current: `tool`, `input`, `path`
 * - a Home Assistant entity: `entity`, optional `attribute`
 * - the last message on an MQTT topic: `mqtt`, optional `path` into its JSON
 * - the network: `network: "online" | "offline"`
 * - the time of day and weekday: `time`
 * - the AI, asked a yes/no question: `ai`
 */
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { time: TimeWindow }
  | { network: "online" | "offline" }
  | { ai: string }
  | (Comparison & { tool: string; input?: unknown; path?: string })
  | (Comparison & { entity: string; attribute?: string })
  | (Comparison & { mqtt: string; path?: string })
  | (Comparison & { path?: string });

export interface TimeWindow {
  /** HH:MM, inclusive. */
  after?: string;
  /** HH:MM, exclusive. A window may cross midnight, such as after 22:00 before 07:00. */
  before?: string;
  /** 0 is Sunday. */
  days?: number[];
}

export interface Comparison {
  equals?: unknown;
  notEquals?: unknown;
  contains?: string;
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
  in?: unknown[];
  matches?: string;
  exists?: boolean;
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM, such as 07:30");

const comparison = {
  equals: z.unknown().optional(),
  notEquals: z.unknown().optional(),
  contains: z.string().optional(),
  gt: z.number().optional(),
  gte: z.number().optional(),
  lt: z.number().optional(),
  lte: z.number().optional(),
  in: z.array(z.unknown()).optional(),
  matches: z.string().optional(),
  exists: z.boolean().optional()
};

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema) }).strict(),
    z.object({ any: z.array(conditionSchema) }).strict(),
    z.object({ not: conditionSchema }).strict(),
    z.object({
      time: z.object({ after: hhmm.optional(), before: hhmm.optional(), days: z.array(z.number().int().min(0).max(6)).optional() }).strict()
    }).strict(),
    z.object({ network: z.enum(["online", "offline"]) }).strict(),
    z.object({ ai: z.string().min(1) }).strict(),
    z.object({ tool: z.string().min(1), input: z.unknown().optional(), path: z.string().optional(), ...comparison }).strict(),
    z.object({ entity: z.string().min(1), attribute: z.string().optional(), ...comparison }).strict(),
    z.object({ mqtt: z.string().min(1), path: z.string().optional(), ...comparison }).strict(),
    z.object({ path: z.string().optional(), ...comparison }).strict()
  ])
) as z.ZodType<Condition>;

export interface ConditionSources {
  /** Runs a tool; permissions apply, so a tool that needs approval makes the condition fail. */
  tool(name: string, input: unknown): Promise<unknown>;
  network(): "online" | "offline" | "unknown";
  /** The last payload seen on an MQTT topic. */
  mqtt(topic: string): string | undefined;
  /** Asks the AI a yes/no question about the context. Missing when no AI is set up. */
  ask?(question: string, context: unknown): Promise<boolean>;
  now?(): Date;
}

export function getPath(value: unknown, path?: string): unknown {
  if (!path) return value;
  return path.split(".").reduce<any>((current, key) => current?.[key], value);
}

const minutes = (text: string) => {
  const [hours, mins] = text.split(":").map(Number);
  return hours * 60 + mins;
};

export function inTimeWindow(window: TimeWindow, date: Date): boolean {
  if (window.days && !window.days.includes(date.getDay())) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  const after = window.after === undefined ? undefined : minutes(window.after);
  const before = window.before === undefined ? undefined : minutes(window.before);
  if (after !== undefined && before !== undefined) {
    return after <= before ? now >= after && now < before : now >= after || now < before;
  }
  if (after !== undefined) return now >= after;
  if (before !== undefined) return now < before;
  return true;
}

const number = (value: unknown) => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export function compare(value: unknown, test: Comparison): boolean {
  if (test.exists !== undefined && (value !== undefined && value !== null) !== test.exists) return false;
  if ("equals" in test && test.equals !== undefined && !looseEqual(value, test.equals)) return false;
  if ("notEquals" in test && test.notEquals !== undefined && looseEqual(value, test.notEquals)) return false;
  if (test.contains !== undefined && !String(value ?? "").toLowerCase().includes(test.contains.toLowerCase())) return false;
  if (test.in && !test.in.some((item) => looseEqual(value, item))) return false;
  if (test.matches !== undefined) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(test.matches, "i");
    } catch {
      return false;
    }
    if (!pattern.test(String(value ?? ""))) return false;
  }
  const bounds: Array<[number | undefined, (a: number, b: number) => boolean]> = [
    [test.gt, (a, b) => a > b],
    [test.gte, (a, b) => a >= b],
    [test.lt, (a, b) => a < b],
    [test.lte, (a, b) => a <= b]
  ];
  for (const [bound, check] of bounds) {
    if (bound === undefined) continue;
    const actual = number(value);
    if (actual === undefined || !check(actual, bound)) return false;
  }
  return true;
}

/** Home Assistant and MQTT give strings, so "21" equals 21 and "on" equals true. */
function looseEqual(value: unknown, expected: unknown): boolean {
  if (value === expected) return true;
  if (typeof expected === "number") return number(value) === expected;
  if (typeof expected === "boolean") {
    const text = String(value).toLowerCase();
    return expected ? ["true", "on", "yes", "1", "home", "open"].includes(text) : ["false", "off", "no", "0", "not_home", "closed"].includes(text);
  }
  if (typeof expected === "string" && typeof value !== "object") return String(value) === expected;
  return JSON.stringify(value) === JSON.stringify(expected);
}

function parseMaybeJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function evaluate(condition: Condition, context: unknown, sources: ConditionSources): Promise<boolean> {
  if ("all" in condition) {
    for (const item of condition.all) if (!(await evaluate(item, context, sources))) return false;
    return true;
  }
  if ("any" in condition) {
    for (const item of condition.any) if (await evaluate(item, context, sources)) return true;
    return false;
  }
  if ("not" in condition) return !(await evaluate(condition.not, context, sources));
  if ("time" in condition) return inTimeWindow(condition.time, sources.now?.() ?? new Date());
  if ("network" in condition) return sources.network() === condition.network;
  if ("ai" in condition) {
    if (!sources.ask) return false;
    return sources.ask(condition.ai, context);
  }
  if ("tool" in condition) {
    let result: unknown;
    try {
      result = await sources.tool(condition.tool, condition.input ?? {});
    } catch {
      return false;
    }
    return compare(getPath(result, condition.path), condition);
  }
  if ("entity" in condition) {
    let state: unknown;
    try {
      state = await sources.tool("home_assistant.state", { entityId: condition.entity });
    } catch {
      return false;
    }
    const value = condition.attribute ? getPath(state, `attributes.${condition.attribute}`) : getPath(state, "state");
    return compare(value, condition);
  }
  if ("mqtt" in condition) {
    const payload = sources.mqtt(condition.mqtt);
    return compare(getPath(condition.path ? parseMaybeJson(payload) : payload, condition.path), condition);
  }
  return compare(getPath(context, condition.path), condition);
}

export async function allPass(conditions: Condition[], context: unknown, sources: ConditionSources): Promise<boolean> {
  return evaluate({ all: conditions }, context, sources);
}
