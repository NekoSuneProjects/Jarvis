import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { JarvisDatabase } from "../storage/database.js";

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
  const { $schema: _, ...parameters } = zodToJsonSchema(input, { $refStrategy: "none" }) as Record<string, unknown>;
  return {
    ...rest,
    parameters,
    execute: async (raw) => execute(input.parse(raw ?? {}))
  };
}

export class PluginRegistry {
  private readonly plugins = new Map<string, JarvisPlugin>();

  constructor(private readonly database?:JarvisDatabase) {}

  register(plugin: JarvisPlugin): void {
    if (this.plugins.has(plugin.id)) {
      throw new Error(`Plugin already registered: ${plugin.id}`);
    }

    this.plugins.set(plugin.id, plugin);

    if(this.database){
      this.database.db.prepare(
        `INSERT INTO plugin_settings (plugin_id,enabled,updated_at)
         VALUES (?,1,?)
         ON CONFLICT(plugin_id) DO NOTHING`
      ).run(plugin.id,new Date().toISOString());
    }
  }

  get(id: string): JarvisPlugin | undefined {
    return this.plugins.get(id);
  }

  isEnabled(id:string):boolean {
    if(!this.plugins.has(id)) return false;
    if(!this.database) return true;
    const row=this.database.db.prepare(
      "SELECT enabled FROM plugin_settings WHERE plugin_id=?"
    ).get(id) as {enabled:number}|undefined;
    return row ? Boolean(row.enabled) : true;
  }

  setEnabled(id:string,enabled:boolean):void {
    if(!this.plugins.has(id)) throw new Error(`Unknown plugin: ${id}`);
    if(!this.database) return;
    this.database.db.prepare(
      `INSERT INTO plugin_settings (plugin_id,enabled,updated_at)
       VALUES (?,?,?)
       ON CONFLICT(plugin_id) DO UPDATE SET
         enabled=excluded.enabled,
         updated_at=excluded.updated_at`
    ).run(id,enabled?1:0,new Date().toISOString());
  }

  list(): JarvisPlugin[] {
    return [...this.plugins.values()];
  }

  listStatus(){
    return this.list().map((plugin)=>({
      ...plugin,
      enabled:this.isEnabled(plugin.id)
    }));
  }

  tools(): JarvisTool[] {
    return this.list()
      .filter((plugin)=>this.isEnabled(plugin.id))
      .flatMap((plugin) => plugin.tools);
  }
}
