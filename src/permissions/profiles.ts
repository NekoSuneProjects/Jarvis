import type { PermissionDecision, PermissionRule } from "./permission-manager.js";

/** Capabilities that only look at things. */
export const isReadOnly = (capability: string) =>
  /\.(read|subscribe|search)$/.test(capability) || ["web.search", "utility.read", "assistant.local"].includes(capability);

/** Never loosened by a profile: they can destroy data or take over the machine. */
const ALWAYS_GUARDED: Record<string, PermissionDecision> = { "files.delete": "deny", "system.admin": "deny" };

/** Fine to allow when the user wants fewer questions. */
const RELAXED_ALLOW = new Set([
  "smart-home.control",
  "media.control",
  "browser.interact",
  "computer.open_app",
  "files.read",
  "notifications.send",
  "network.wol",
  "docker.control",
  "memory.write",
  "calendar.write",
  "streaming.control"
]);

/** What a guest (a visitor, a child) may still do. */
const GUEST_ALLOW = new Set(["media.read", "media.control", "weather.read", "web.search", "utility.read", "assistant.local", "news.read", "smart-home.read"]);

export interface PermissionProfile {
  name: string;
  description: string;
  builtIn: boolean;
  /** The decision for each capability; capabilities not listed keep their default. */
  decide(capability: string, defaultDecision: PermissionDecision): PermissionDecision;
}

export const BUILT_IN_PROFILES: PermissionProfile[] = [
  {
    name: "balanced",
    description: "The defaults: reading is allowed, most actions ask first, deleting files and admin are denied.",
    builtIn: true,
    decide: (_capability, fallback) => fallback
  },
  {
    name: "strict",
    description: "Everything that changes anything asks first, even media and notifications.",
    builtIn: true,
    decide: (capability, fallback) => ALWAYS_GUARDED[capability] ?? (isReadOnly(capability) ? fallback : fallback === "deny" ? "deny" : "ask")
  },
  {
    name: "relaxed",
    description: "Fewer questions: smart home, media, browsing, opening apps and reading files are allowed. Shell, secrets and payments still ask.",
    builtIn: true,
    decide: (capability, fallback) => ALWAYS_GUARDED[capability] ?? (RELAXED_ALLOW.has(capability) ? "allow" : fallback)
  },
  {
    name: "guest",
    description: "For visitors and children: media, weather, search and simple questions only. Everything else is denied.",
    builtIn: true,
    decide: (capability) => (GUEST_ALLOW.has(capability) ? "allow" : "deny")
  }
];

/** The rules a profile gives for every known capability. */
export function profileRules(profile: PermissionProfile, defaults: PermissionRule[], known: string[]): PermissionRule[] {
  const fallback = new Map(defaults.map((rule) => [rule.capability, rule.decision]));
  return [...new Set([...defaults.map((rule) => rule.capability), ...known])]
    .sort()
    .map((capability) => ({ capability, decision: profile.decide(capability, fallback.get(capability) ?? "ask") }));
}

/** A saved set of rules as a profile. */
export function customProfile(name: string, description: string, rules: PermissionRule[]): PermissionProfile {
  const map = new Map(rules.map((rule) => [rule.capability, rule.decision]));
  return { name, description, builtIn: false, decide: (capability, fallback) => map.get(capability) ?? fallback };
}
