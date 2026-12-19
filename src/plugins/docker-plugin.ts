import { z } from "zod";
import { config } from "../config.js";
import { runProcess } from "../utils/process.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const REMOTE_SCHEMES = ["ssh://", "tcp://", "unix://", "npipe://"];

/**
 * Turns a host choice into docker CLI flags: a name from DOCKER_HOSTS_JSON,
 * a docker context ("context:name"), or a daemon URL such as ssh://user@nas.
 */
export function dockerTarget(
  host: string | undefined,
  aliases: Record<string, string>,
): string[] {
  if (!host || host === "local") return [];
  if (host.startsWith("context:")) {
    const name = host.slice(8);
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name))
      throw new Error(`Invalid docker context: ${name}`);
    return ["--context", name];
  }
  const url = aliases[host] ?? host;
  if (!REMOTE_SCHEMES.some((scheme) => url.startsWith(scheme))) {
    const known = Object.keys(aliases).join(", ") || "none configured";
    throw new Error(
      `Unknown Docker host "${host}". Use a name from DOCKER_HOSTS_JSON (${known}), context:<name>, or an ssh:// or tcp:// URL.`,
    );
  }
  return ["-H", url];
}

function jsonLines(out: string) {
  return out
    ? out
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
}

const host = z
  .string()
  .optional()
  .describe(
    "Docker host: a configured name, context:<name>, or ssh://user@server. Leave out for this computer.",
  );
const name = z.string().min(1).regex(/^[^-]/, "Must not start with '-'");

export function createDockerPlugin(
  aliases: Record<string, string> = config.dockerHosts,
): JarvisPlugin {
  async function docker(
    target: string | undefined,
    args: string[],
    timeoutMs = 30000,
  ) {
    const result = await runProcess(
      "docker",
      [...dockerTarget(target, aliases), ...args],
      { timeoutMs },
    );
    if (result.code !== 0)
      throw new Error(
        result.stderr.trim() || `docker exited with ${result.code}`,
      );
    return result.stdout.trim();
  }

  const compose = (value: { file: string; project?: string }) => {
    const args = ["compose", "-f", value.file];
    if (value.project) args.push("-p", value.project);
    return args;
  };

  return {
    id: "docker",
    name: "Docker",
    version: "0.3.0",
    description:
      "Docker containers, images and Compose stacks, locally or on remote Docker hosts.",
    tools: [
      defineTool({
        name: "docker.hosts",
        description: "List the Docker hosts and contexts Jarvis can manage.",
        capability: "docker.read",
        input: z.object({}),
        async execute() {
          let contexts: unknown[] = [];
          try {
            contexts = jsonLines(
              await docker(undefined, [
                "context",
                "ls",
                "--format",
                "{{json .}}",
              ]),
            );
          } catch {
            // docker not installed locally
          }
          return {
            configured: Object.entries(aliases).map(([alias, url]) => ({
              name: alias,
              url,
            })),
            contexts,
          };
        },
      }),
      defineTool({
        name: "docker.ps",
        description: "List Docker containers and their status.",
        capability: "docker.read",
        input: z.object({ host }),
        async execute(value) {
          return jsonLines(
            await docker(value.host, ["ps", "-a", "--format", "{{json .}}"]),
          );
        },
      }),
      defineTool({
        name: "docker.logs",
        description: "Read recent logs from a Docker container.",
        capability: "docker.read",
        input: z.object({
          container: name,
          tail: z.number().int().min(1).max(5000).default(100),
          host,
        }),
        async execute(value) {
          return {
            logs: await docker(value.host, [
              "logs",
              "--tail",
              String(value.tail),
              value.container,
            ]),
          };
        },
      }),
      defineTool({
        name: "docker.inspect",
        description: "Inspect a Docker container or image.",
        capability: "docker.read",
        input: z.object({ target: name, host }),
        async execute(value) {
          return JSON.parse(
            await docker(value.host, ["inspect", value.target]),
          );
        },
      }),
      defineTool({
        name: "docker.stats",
        description: "Read one-shot Docker container resource statistics.",
        capability: "docker.read",
        input: z.object({ host }),
        async execute(value) {
          return jsonLines(
            await docker(value.host, [
              "stats",
              "--no-stream",
              "--format",
              "{{json .}}",
            ]),
          );
        },
      }),
      defineTool({
        name: "docker.images",
        description: "List local Docker images.",
        capability: "docker.read",
        input: z.object({ host }),
        async execute(value) {
          return jsonLines(
            await docker(value.host, ["images", "--format", "{{json .}}"]),
          );
        },
      }),
      defineTool({
        name: "docker.pull",
        description: "Pull a Docker image.",
        capability: "docker.control",
        input: z.object({ image: name, host }),
        async execute(value) {
          return {
            output: await docker(value.host, ["pull", value.image], 300000),
          };
        },
      }),
      ...(["start", "stop", "restart"] as const).map((action) =>
        defineTool({
          name: `docker.${action}`,
          description: `${action[0].toUpperCase()}${action.slice(1)} a Docker container.`,
          capability: "docker.control",
          input: z.object({ container: name, host }),
          async execute(value) {
            return {
              output: await docker(value.host, [action, value.container]),
            };
          },
        }),
      ),
      defineTool({
        name: "docker.rm",
        description:
          "Remove a Docker container. force also removes a running one.",
        capability: "docker.control",
        input: z.object({
          container: name,
          force: z.boolean().default(false),
          volumes: z
            .boolean()
            .default(false)
            .describe("Also remove its anonymous volumes"),
          host,
        }),
        async execute(value) {
          const args = ["rm"];
          if (value.force) args.push("--force");
          if (value.volumes) args.push("--volumes");
          return {
            output: await docker(value.host, [...args, value.container]),
          };
        },
      }),
      defineTool({
        name: "docker.rmi",
        description: "Remove a Docker image.",
        capability: "docker.control",
        input: z.object({
          image: name,
          force: z.boolean().default(false),
          host,
        }),
        async execute(value) {
          return {
            output: await docker(value.host, [
              "rmi",
              ...(value.force ? ["--force"] : []),
              value.image,
            ]),
          };
        },
      }),
      defineTool({
        name: "docker.compose.ls",
        description: "List Docker Compose stacks (projects) and their status.",
        capability: "docker.read",
        input: z.object({
          all: z.boolean().default(true).describe("Include stopped stacks"),
          host,
        }),
        async execute(value) {
          const out = await docker(value.host, [
            "compose",
            "ls",
            ...(value.all ? ["--all"] : []),
            "--format",
            "json",
          ]);
          return out ? JSON.parse(out) : [];
        },
      }),
      defineTool({
        name: "docker.compose.ps",
        description: "List services in a Docker Compose project.",
        capability: "docker.read",
        input: z.object({
          file: z.string().min(1),
          project: z.string().optional(),
          host,
        }),
        async execute(value) {
          const out = await docker(value.host, [
            ...compose(value),
            "ps",
            "--format",
            "json",
          ]);
          try {
            return JSON.parse(out);
          } catch {
            return jsonLines(out);
          }
        },
      }),
      ...(["up", "down", "restart", "pull"] as const).map((action) =>
        defineTool({
          name: `docker.compose.${action}`,
          description: `Run docker compose ${action} for a Compose project.`,
          capability: "docker.control",
          input: z.object({
            file: z.string().min(1),
            project: z.string().optional(),
            detach: z.boolean().default(true),
            host,
          }),
          async execute(value) {
            const args = [...compose(value), action];
            if (action === "up" && value.detach) args.push("-d");
            return { output: await docker(value.host, args, 300000) };
          },
        }),
      ),
    ],
  };
}
