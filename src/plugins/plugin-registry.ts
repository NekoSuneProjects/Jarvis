import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { JarvisDatabase } from "../storage/database.js";
import {
  CORE_VERSION,
  pluginManifestSchema,
  satisfies,
  type PluginManifest,
} from "./manifest.js";

export interface JarvisTool {
  name: string;
  description: string;
  capability: string;
  parameters?: Record<string, unknown>;
  execute(input: unknown): Promise<unknown>;
}

export interface JarvisPlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  tools: JarvisTool[];
  /** Return false for tools whose service is not set up, so the AI is not offered them. */
  configured?(tool: JarvisTool): boolean;
  /** Other plugins this one needs: plugin id to a version range such as "^1.0.0". */
  dependencies?: Record<string, string>;
  /** Set for plugins loaded from a folder with a jarvis-plugin.json. */
  manifest?: PluginManifest;
  source?: "built-in" | "external";
  /** The plugin's folder, for external plugins. */
  directory?: string;
}

/**
 * Defines a tool from one zod schema. The schema validates the input and is also
 * what the AI sees, so the two cannot drift apart.
 */
export function defineTool<S extends z.ZodTypeAny>(definition: {
  name: string;
  description: string;
  capability: string;
  input: S;
  execute(value: z.output<S>): Promise<unknown>;
}): JarvisTool {
  const { input, execute, ...rest } = definition;
  const { $schema: _, ...parameters } = zodToJsonSchema(input, {
    $refStrategy: "none",
  }) as Record<string, unknown>;
  return {
    ...rest,
    parameters,
    execute: async (raw) => execute(input.parse(raw ?? {})),
  };
}

/** A plugin's manifest: its own, or one built from the plugin object for built-in plugins. */
export function manifestFor(plugin: JarvisPlugin): PluginManifest {
  if (plugin.manifest) return plugin.manifest;
  return pluginManifestSchema.parse({
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    ...(plugin.description ? { description: plugin.description } : {}),
    main: "built-in",
    capabilities: [
      ...new Set(plugin.tools.map((tool) => tool.capability)),
    ].sort(),
    dependencies: plugin.dependencies ?? {},
  });
}

export class PluginRegistry {
  private readonly plugins = new Map<string, JarvisPlugin>();
  /** Plugins updated on disk since start; the running copy is the old one. */
  readonly restartRequired = new Set<string>();

  constructor(private readonly database?: JarvisDatabase) {}

  register(plugin: JarvisPlugin): void {
    if (this.plugins.has(plugin.id)) {
      throw new Error(`Plugin already registered: ${plugin.id}`);
    }

    const manifest = manifestFor(plugin);
    if (!satisfies(CORE_VERSION, manifest.jarvis)) {
      throw new Error(
        `Plugin ${plugin.id} needs Jarvis ${manifest.jarvis}, but this is ${CORE_VERSION}`,
      );
    }

    this.plugins.set(plugin.id, {
      ...plugin,
      source: plugin.source ?? "built-in",
      dependencies: plugin.dependencies ?? manifest.dependencies,
    });

    if (this.database) {
      this.database.db
        .prepare(
          `INSERT INTO plugin_settings (plugin_id,enabled,updated_at)
         VALUES (?,1,?)
         ON CONFLICT(plugin_id) DO NOTHING`,
        )
        .run(plugin.id, new Date().toISOString());
    }
  }

  get(id: string): JarvisPlugin | undefined {
    return this.plugins.get(id);
  }

  /** Whether the plugin is switched on, ignoring its dependencies. */
  isSwitchedOn(id: string): boolean {
    if (!this.plugins.has(id)) return false;
    if (!this.database) return true;
    const row = this.database.db
      .prepare("SELECT enabled FROM plugin_settings WHERE plugin_id=?")
      .get(id) as { enabled: number } | undefined;
    return row ? Boolean(row.enabled) : true;
  }

  /** Why the plugin cannot run because of its dependencies; empty when it can. */
  problems(id: string, visiting = new Set<string>()): string[] {
    const plugin = this.plugins.get(id);
    if (!plugin) return [`${id} is not installed`];
    if (visiting.has(id)) return [`${id} is part of a dependency cycle`];
    visiting.add(id);

    const problems: string[] = [];
    for (const [dependencyId, range] of Object.entries(
      plugin.dependencies ?? {},
    )) {
      const dependency = this.plugins.get(dependencyId);
      if (!dependency) {
        problems.push(`needs plugin ${dependencyId} ${range}`);
      } else if (!satisfies(dependency.version, range)) {
        problems.push(
          `needs ${dependencyId} ${range}, found ${dependency.version}`,
        );
      } else if (!this.isSwitchedOn(dependencyId)) {
        problems.push(`needs ${dependencyId}, which is disabled`);
      } else if (this.problems(dependencyId, new Set(visiting)).length) {
        problems.push(`needs ${dependencyId}, which cannot run`);
      }
    }
    return problems;
  }

  /** Switched on and every dependency available. */
  isEnabled(id: string): boolean {
    return this.isSwitchedOn(id) && this.problems(id).length === 0;
  }

  /** Plugins that list this one as a dependency. */
  dependents(id: string): string[] {
    return this.list()
      .filter((plugin) => Object.hasOwn(plugin.dependencies ?? {}, id))
      .map((plugin) => plugin.id);
  }

  /** Returns the plugins that stop working when this one is disabled. */
  setEnabled(id: string, enabled: boolean): { affected: string[] } {
    if (!this.plugins.has(id)) throw new Error(`Unknown plugin: ${id}`);
    if (enabled) {
      const problems = this.problems(id);
      if (problems.length) {
        throw new Error(`Cannot enable ${id}: ${problems.join("; ")}`);
      }
    }
    const before = enabled
      ? []
      : this.dependents(id).filter((other) => this.isEnabled(other));
    if (this.database) {
      this.database.db
        .prepare(
          `INSERT INTO plugin_settings (plugin_id,enabled,updated_at)
         VALUES (?,?,?)
         ON CONFLICT(plugin_id) DO UPDATE SET
           enabled=excluded.enabled,
           updated_at=excluded.updated_at`,
        )
        .run(id, enabled ? 1 : 0, new Date().toISOString());
    }
    return { affected: before.filter((other) => !this.isEnabled(other)) };
  }

  list(): JarvisPlugin[] {
    return [...this.plugins.values()];
  }

  listStatus() {
    return this.list().map((plugin) => ({
      ...plugin,
      enabled: this.isSwitchedOn(plugin.id),
      available: this.isEnabled(plugin.id),
      problems: this.problems(plugin.id),
      dependents: this.dependents(plugin.id),
      restartRequired: this.restartRequired.has(plugin.id),
      manifest: manifestFor(plugin),
    }));
  }

  tools(): JarvisTool[] {
    return this.list()
      .filter((plugin) => this.isEnabled(plugin.id))
      .flatMap((plugin) => plugin.tools);
  }
}
