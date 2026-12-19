import { z } from "zod";
import { checkForUpdate, installUpdate } from "./external.js";
import {
  defineTool,
  type JarvisPlugin,
  type PluginRegistry,
} from "./plugin-registry.js";

export function createPluginManagerPlugin(
  registry: PluginRegistry,
): JarvisPlugin {
  const external = () =>
    registry.list().filter((plugin) => plugin.source === "external");

  return {
    id: "plugin-manager",
    name: "Plugin Manager",
    version: "0.1.0",
    description: "List plugins, check for plugin updates and install them.",
    tools: [
      defineTool({
        name: "plugins.list",
        description:
          "List installed plugins, whether they are enabled, and anything stopping them from running.",
        capability: "plugins.read",
        input: z.object({}),
        async execute() {
          return registry.listStatus().map((plugin) => ({
            id: plugin.id,
            name: plugin.name,
            version: plugin.version,
            source: plugin.source,
            enabled: plugin.enabled,
            available: plugin.available,
            problems: plugin.problems,
            restartRequired: plugin.restartRequired,
          }));
        },
      }),
      defineTool({
        name: "plugins.check_updates",
        description: "Check installed external plugins for newer versions.",
        capability: "plugins.read",
        input: z.object({}),
        async execute() {
          return Promise.all(
            external().map((plugin) => checkForUpdate(plugin)),
          );
        },
      }),
      defineTool({
        name: "plugins.update",
        description:
          "Download and install the latest version of an external plugin. Jarvis must restart to run it.",
        capability: "plugins.manage",
        input: z.object({ id: z.string().describe("Plugin id") }),
        async execute({ id }) {
          const plugin = registry.get(id);
          if (!plugin) throw new Error(`Unknown plugin: ${id}`);
          const update = await checkForUpdate(plugin);
          if (update.error) throw new Error(update.error);
          if (!update.available || !update.release) {
            return { id, updated: false, version: plugin.version };
          }
          const result = await installUpdate(plugin, update.release);
          registry.restartRequired.add(id);
          return { ...result, updated: true };
        },
      }),
    ],
  };
}
