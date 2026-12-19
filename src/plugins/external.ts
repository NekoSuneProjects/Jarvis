import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import { z } from "zod";
import {
  compareVersions,
  pluginManifestSchema,
  type PluginManifest,
} from "./manifest.js";
import type { JarvisPlugin, JarvisTool } from "./plugin-registry.js";

export const MANIFEST_FILE = "jarvis-plugin.json";

export interface PluginLoadError {
  directory: string;
  error: string;
}

/** Folders the loader skips: hidden ones, which hold update downloads and backups. */
const skipped = (name: string) => name.startsWith(".");

function inside(root: string, target: string) {
  const relative = path.relative(root, target);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

async function readManifest(
  directory: string,
): Promise<PluginManifest | undefined> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(directory, MANIFEST_FILE), "utf8");
  } catch {
    return undefined;
  }
  return pluginManifestSchema.parse(JSON.parse(raw));
}

function checkTool(tool: unknown, pluginId: string): JarvisTool {
  const value = tool as Partial<JarvisTool>;
  if (
    !value ||
    typeof value.name !== "string" ||
    typeof value.capability !== "string" ||
    typeof value.execute !== "function"
  ) {
    throw new Error(
      `Plugin ${pluginId} has a tool without a name, capability or execute function`,
    );
  }
  return value as JarvisTool;
}

/**
 * Loads every plugin folder in `root` that has a jarvis-plugin.json. Its "main" module
 * exports `createPlugin(context)`, or a default export that is the plugin or a function
 * returning it. Plugins run with Jarvis's own rights, so install only ones you trust.
 */
export async function loadExternalPlugins(
  root: string,
  context: unknown,
): Promise<{ plugins: JarvisPlugin[]; errors: PluginLoadError[] }> {
  const plugins: JarvisPlugin[] = [];
  const errors: PluginLoadError[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return { plugins, errors };
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || skipped(entry.name)) continue;
    const directory = path.resolve(root, entry.name);
    try {
      const manifest = await readManifest(directory);
      if (!manifest) continue;

      const main = path.resolve(directory, manifest.main);
      if (!inside(directory, main))
        throw new Error(`"main" must be inside the plugin folder`);

      const module = (await import(
        `${pathToFileURL(main).href}?v=${encodeURIComponent(manifest.version)}`
      )) as {
        createPlugin?: (context: unknown) => unknown;
        default?: unknown;
      };
      const factory = module.createPlugin ?? module.default;
      const created = (
        typeof factory === "function" ? await factory(context) : factory
      ) as Partial<JarvisPlugin>;
      if (
        !created ||
        typeof created !== "object" ||
        !Array.isArray(created.tools)
      ) {
        throw new Error(
          "The module does not export a plugin with a tools array",
        );
      }
      if (created.id && created.id !== manifest.id) {
        throw new Error(
          `The module's plugin id ${created.id} does not match the manifest's ${manifest.id}`,
        );
      }

      plugins.push({
        ...created,
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description ?? created.description,
        tools: created.tools.map((tool) => checkTool(tool, manifest.id)),
        dependencies: manifest.dependencies,
        manifest,
        source: "external",
        directory,
      });
    } catch (error) {
      errors.push({
        directory,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { plugins, errors };
}

const releaseSchema = z.object({
  version: z.string(),
  url: z.string().url(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  notes: z.string().optional(),
});

export type PluginRelease = z.infer<typeof releaseSchema>;

export interface PluginUpdateInfo {
  id: string;
  current: string;
  latest?: string;
  available: boolean;
  release?: PluginRelease;
  error?: string;
}

export async function checkForUpdate(
  plugin: JarvisPlugin,
): Promise<PluginUpdateInfo> {
  const updateUrl = plugin.manifest?.updateUrl;
  const base = { id: plugin.id, current: plugin.version, available: false };
  if (plugin.source !== "external" || !updateUrl) return base;

  try {
    const response = await fetch(updateUrl, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const release = releaseSchema.parse(await response.json());
    return {
      ...base,
      latest: release.version,
      available: compareVersions(release.version, plugin.version) > 0,
      release,
    };
  } catch (error) {
    return {
      ...base,
      error: `Update check failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** Writes a zip's files into `target`, refusing paths that would land outside it. */
async function extract(zip: JSZip, prefix: string, target: string) {
  for (const file of Object.values(zip.files)) {
    if (file.dir || !file.name.startsWith(prefix)) continue;
    const destination = path.resolve(target, file.name.slice(prefix.length));
    if (!inside(target, destination))
      throw new Error(`Unsafe path in update: ${file.name}`);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, await file.async("nodebuffer"));
  }
}

/**
 * Downloads a release, checks its sha256 and manifest, and swaps it in for the plugin's
 * folder. The old folder is kept as a hidden backup. Jarvis must restart to run it.
 */
export async function installUpdate(
  plugin: JarvisPlugin,
  release: PluginRelease,
) {
  if (plugin.source !== "external" || !plugin.directory) {
    throw new Error(`${plugin.id} is built in; it updates with Jarvis`);
  }

  const response = await fetch(release.url, {
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok)
    throw new Error(`Download failed (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest.toLowerCase() !== release.sha256.toLowerCase()) {
    throw new Error("Download does not match its sha256; nothing was changed");
  }

  const zip = await JSZip.loadAsync(bytes);
  const manifestEntry = Object.keys(zip.files)
    .filter(
      (name) =>
        name === MANIFEST_FILE || /^[^/]+\/jarvis-plugin\.json$/.test(name),
    )
    .sort((a, b) => a.length - b.length)[0];
  if (!manifestEntry) throw new Error(`The update has no ${MANIFEST_FILE}`);
  const manifest = pluginManifestSchema.parse(
    JSON.parse(await zip.files[manifestEntry].async("string")),
  );
  if (manifest.id !== plugin.id)
    throw new Error(`The update is for ${manifest.id}, not ${plugin.id}`);
  if (manifest.version !== release.version) {
    throw new Error(
      `The update says ${manifest.version}, but the release is ${release.version}`,
    );
  }

  const root = path.dirname(plugin.directory);
  const stamp = Date.now();
  const staging = path.join(root, `.${plugin.id}.update-${stamp}`);
  const backup = path.join(root, `.${plugin.id}.backup-${stamp}`);

  try {
    await extract(zip, manifestEntry.slice(0, -MANIFEST_FILE.length), staging);
    await fs.rename(plugin.directory, backup);
    try {
      await fs.rename(staging, plugin.directory);
    } catch (error) {
      await fs.rename(backup, plugin.directory);
      throw error;
    }
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }

  // Keep only the newest backup of this plugin.
  for (const name of await fs.readdir(root)) {
    if (
      name.startsWith(`.${plugin.id}.backup-`) &&
      path.join(root, name) !== backup
    ) {
      await fs.rm(path.join(root, name), { recursive: true, force: true });
    }
  }

  return {
    id: plugin.id,
    from: plugin.version,
    to: manifest.version,
    backup,
    restartRequired: true,
  };
}
