import fs from "node:fs";
import { z } from "zod";

/** Jarvis Core's own version, checked against each plugin's "jarvis" range. */
export const CORE_VERSION: string = (() => {
  try {
    const raw = fs.readFileSync(
      new URL("../../package.json", import.meta.url),
      "utf8",
    );
    return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export const pluginManifestSchema = z
  .object({
    id: z
      .string()
      .regex(
        /^[a-z0-9][a-z0-9._-]*$/,
        "lowercase letters, digits, dot, dash or underscore",
      ),
    name: z.string().min(1),
    version: z.string().regex(VERSION, "a version like 1.2.3"),
    description: z.string().optional(),
    author: z.string().optional(),
    homepage: z.string().url().optional(),
    /** Jarvis Core versions the plugin works with, e.g. ">=0.1.0 <1.0.0". */
    jarvis: z.string().default("*"),
    /** Module that exports the plugin, relative to the plugin folder. */
    main: z.string().default("index.js"),
    /** Capabilities the plugin's tools use. */
    capabilities: z.array(z.string()).default([]),
    /** Default decisions for capabilities Jarvis does not already have a rule for. */
    permissions: z
      .record(z.string(), z.enum(["allow", "ask", "deny"]))
      .default({}),
    /** Other plugins this one needs: plugin id to a version range. */
    dependencies: z.record(z.string(), z.string()).default({}),
    /** Settings the plugin reads; secret ones belong in the vault. */
    settings: z
      .array(
        z.object({
          key: z.string().min(1),
          description: z.string().optional(),
          secret: z.boolean().default(false),
          required: z.boolean().default(false),
        }),
      )
      .default([]),
    /** URL of a JSON file describing the latest release: {version, url, sha256}. */
    updateUrl: z.string().url().optional(),
  })
  .strict();

export type PluginManifest = z.infer<typeof pluginManifestSchema>;

export const pluginManifestJsonSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $ref: "#/definitions/JarvisPluginManifest",
  definitions: {
    JarvisPluginManifest: z.toJSONSchema(pluginManifestSchema, {
      target: "draft-7",
      io: "input",
    }),
  },
};

type Version = [number, number, number];

export function parseVersion(value: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(value.trim());
  return match
    ? [Number(match[1]), Number(match[2]), Number(match[3])]
    : undefined;
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a) ?? [0, 0, 0];
  const right = parseVersion(b) ?? [0, 0, 0];
  for (let index = 0; index < 3; index++) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

function satisfiesOne(version: Version, comparator: string): boolean {
  if (comparator === "*" || comparator === "x" || comparator === "")
    return true;
  const match = /^(\^|~|>=|<=|>|<|=)?\s*v?(\d+\.\d+\.\d+)/.exec(comparator);
  if (!match) throw new Error(`Unsupported version range: ${comparator}`);
  const operator = match[1] ?? "=";
  const target = parseVersion(match[2])!;
  const order = compareVersions(version.join("."), target.join("."));

  switch (operator) {
    case "=":
      return order === 0;
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
    case "~":
      return order >= 0 && version[0] === target[0] && version[1] === target[1];
    default:
      // ^1.2.3 allows 1.x; ^0.2.3 allows 0.2.x, as npm does.
      if (order < 0) return false;
      if (target[0] > 0) return version[0] === target[0];
      if (target[1] > 0) return version[0] === 0 && version[1] === target[1];
      return version[0] === 0 && version[1] === 0 && version[2] === target[2];
  }
}

/**
 * Checks a version against a range: "*", "1.2.3", ">=1.0.0", "^1.2.0", "~1.2.0",
 * comparators separated by spaces (all must match) and alternatives joined with "||".
 */
export function satisfies(version: string, range: string): boolean {
  const parsed = parseVersion(version);
  if (!parsed) return false;
  return range.split("||").some((alternative) =>
    alternative
      .trim()
      .replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1")
      .split(/\s+/)
      .every((comparator) => satisfiesOne(parsed, comparator)),
  );
}
