import type { AiToolDefinition } from "../ai/types.js";
import type { JarvisTool, PluginRegistry } from "../plugins/plugin-registry.js";
import { PermissionManager } from "../permissions/permission-manager.js";

export interface ToolExecution {
  tool: string;
  pluginId: string;
  ok: boolean;
  ms: number;
  error?: string;
}

interface RegisteredTool {
  tool: JarvisTool;
  pluginId: string;
}

export class ToolRouter {
  private readonly tools = new Map<string, RegisteredTool>();
  /** Called after every tool run, for logging. */
  onExecuted?: (execution: ToolExecution) => void;

  constructor(
    private readonly permissions: PermissionManager,
    private readonly plugins: PluginRegistry,
  ) {}

  register(tool: JarvisTool, pluginId: string): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }

    this.tools.set(tool.name, { tool, pluginId });
  }

  registerMany(tools: JarvisTool[], pluginId: string): void {
    for (const tool of tools) {
      this.register(tool, pluginId);
    }
  }

  private enabledEntries() {
    return [...this.tools.values()].filter(({ pluginId }) =>
      this.plugins.isEnabled(pluginId),
    );
  }

  list(): Array<
    Pick<JarvisTool, "name" | "description" | "capability" | "parameters"> & {
      pluginId: string;
    }
  > {
    return this.enabledEntries().map(
      ({ tool: { name, description, capability, parameters }, pluginId }) => ({
        name,
        description,
        capability,
        parameters,
        pluginId,
      }),
    );
  }

  aiDefinitions(deviceId?: string | null): AiToolDefinition[] {
    return this.enabledEntries()
      .filter(
        ({ tool, pluginId }) =>
          this.permissions.get(tool.capability, deviceId) !== "deny" &&
          (this.plugins.get(pluginId)?.configured?.(tool) ?? true),
      )
      .map(({ tool }) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters ?? {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      }));
  }

  async execute(
    name: string,
    input: unknown,
    options: { approved?: boolean; deviceId?: string | null } = {},
  ): Promise<unknown> {
    const registered = this.tools.get(name);

    if (!registered) {
      throw new Error(`Unknown tool: ${name}`);
    }

    if (!this.plugins.isEnabled(registered.pluginId)) {
      throw new Error(`Plugin disabled: ${registered.pluginId}`);
    }

    this.permissions.assertToolAllowed(
      name,
      registered.tool.capability,
      options.approved,
      options.deviceId,
    );
    const started = Date.now();
    try {
      const result = await registered.tool.execute(input);
      this.onExecuted?.({
        tool: name,
        pluginId: registered.pluginId,
        ok: true,
        ms: Date.now() - started,
      });
      return result;
    } catch (error) {
      this.onExecuted?.({
        tool: name,
        pluginId: registered.pluginId,
        ok: false,
        ms: Date.now() - started,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
}
