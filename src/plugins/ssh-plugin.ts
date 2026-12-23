import path from "node:path";
import { z } from "zod";
import { config } from "../config.js";
import type { EventBus } from "../events/event-bus.js";
import { SERVICE_ACTIONS, SshIntegration, type KnownHosts, type SshHostConfig } from "../integrations/ssh.js";
import { deviceSecretName, type Credentials } from "../security/credentials.js";
import type { JarvisDatabase } from "../storage/database.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

function loadHosts(): Record<string, SshHostConfig> {
  try {
    const parsed = JSON.parse(config.sshHostsJson);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Host keys seen before, so a changed key (a possible interception) is refused. */
export function databaseKnownHosts(database: JarvisDatabase): KnownHosts & { list(): unknown[]; forget(alias: string): boolean } {
  const db = database.db;
  return {
    get(alias) {
      return db.prepare("SELECT host,port,fingerprint FROM ssh_known_hosts WHERE alias=?").get(alias) as
        | { host: string; port: number; fingerprint: string }
        | undefined;
    },
    set(alias, host, port, fingerprint) {
      db.prepare(
        "INSERT INTO ssh_known_hosts (alias,host,port,fingerprint,added_at) VALUES (?,?,?,?,?) ON CONFLICT(alias) DO UPDATE SET host=excluded.host,port=excluded.port,fingerprint=excluded.fingerprint,added_at=excluded.added_at"
      ).run(alias, host, port, fingerprint, new Date().toISOString());
    },
    list() {
      return db.prepare("SELECT alias,host,port,fingerprint,added_at AS addedAt FROM ssh_known_hosts ORDER BY alias").all();
    },
    forget(alias) {
      return db.prepare("DELETE FROM ssh_known_hosts WHERE alias=?").run(alias).changes > 0;
    }
  };
}

export function createSshPlugin(credentials?: Credentials, options: { database?: JarvisDatabase; events?: EventBus; hosts?: Record<string, SshHostConfig> } = {}): JarvisPlugin {
  const hosts = options.hosts ?? loadHosts();
  const secret = (alias: string, kind: "password" | "passphrase") =>
    credentials?.named(deviceSecretName(kind === "password" ? "SSH_PASSWORD" : "SSH_PASSPHRASE", alias)) ?? "";
  for (const [alias, host] of Object.entries(hosts)) {
    if (host.password && !secret(alias, "password")) {
      console.warn(
        `SSH host ${alias} has its password in SSH_HOSTS_JSON. Store it in the vault as ${deviceSecretName("SSH_PASSWORD", alias)} and remove it from .env.`
      );
    }
  }
  const known = options.database ? databaseKnownHosts(options.database) : undefined;
  const ssh = new SshIntegration(hosts, secret, known, config.sshHostKeyPolicy);
  const host = z.string().min(1).describe("A host alias from ssh.hosts");

  return {
    id: "ssh",
    name: "SSH",
    version: "0.2.0",
    description: "Run approved commands, control services, read logs and move files on configured SSH hosts.",
    configured: () => ssh.listHosts().length > 0,
    tools: [
      defineTool({
        name: "ssh.hosts",
        description: "List configured SSH host aliases without revealing credentials.",
        capability: "development.read",
        input: z.object({}),
        async execute() {
          return ssh.listHosts();
        }
      }),
      defineTool({
        name: "ssh.test",
        description: "Test SSH connectivity to a configured host.",
        capability: "development.read",
        input: z.object({ host }),
        async execute(value) {
          return ssh.test(value.host);
        }
      }),
      defineTool({
        name: "ssh.exec",
        description: "Run a shell command on an SSH host. With stream, output is also sent live as ssh.output events.",
        capability: "system.shell",
        input: z.object({
          host,
          command: z.string().min(1).max(10000),
          timeoutMs: z.number().int().min(1000).max(600000).default(30000),
          stream: z.boolean().default(false)
        }),
        async execute(value) {
          const onData = value.stream && options.events
            ? (stream: "stdout" | "stderr", text: string) => options.events!.publish("ssh.output", { host: value.host, stream, text })
            : undefined;
          const result = await ssh.exec(value.host, value.command, value.timeoutMs, onData);
          if (value.stream) options.events?.publish("ssh.finished", { host: value.host, code: result.code });
          return result;
        }
      }),
      defineTool({
        name: "ssh.service",
        description: "Check, start, stop, restart, reload, enable or disable a systemd service on an SSH host.",
        capability: "system.shell",
        input: z.object({ host, service: z.string().min(1), action: z.enum(SERVICE_ACTIONS) }),
        async execute(value) {
          return ssh.service(value.host, value.service, value.action);
        }
      }),
      defineTool({
        name: "ssh.logs",
        description: "Read recent logs on an SSH host: a systemd service's journal, a log file, or the whole journal.",
        capability: "development.read",
        input: z.object({
          host,
          service: z.string().optional(),
          file: z.string().optional().describe("Such as /var/log/nginx/error.log"),
          lines: z.number().int().min(1).max(2000).default(100),
          grep: z.string().optional().describe("Only lines containing this")
        }),
        async execute(value) {
          return ssh.logs(value.host, value);
        }
      }),
      defineTool({
        name: "ssh.files",
        description: "List a folder on an SSH host over SFTP.",
        capability: "development.read",
        input: z.object({ host, path: z.string().default(".") }),
        async execute(value) {
          return ssh.list(value.host, value.path);
        }
      }),
      defineTool({
        name: "ssh.upload",
        description: "Copy a workspace file to an SSH host over SFTP.",
        capability: "files.write",
        input: z.object({ host, file: z.string().min(1), remotePath: z.string().min(1) }),
        async execute(value) {
          return ssh.upload(value.host, workspacePath(value.file), value.remotePath);
        }
      }),
      defineTool({
        name: "ssh.download",
        description: "Copy a file from an SSH host into the workspace (downloads folder by default).",
        capability: "files.write",
        input: z.object({ host, remotePath: z.string().min(1), file: z.string().optional() }),
        async execute(value) {
          const local = workspacePath(value.file ?? path.posix.join("downloads", path.posix.basename(value.remotePath)));
          return ssh.download(value.host, value.remotePath, local);
        }
      }),
      defineTool({
        name: "ssh.host_key",
        description: "Show an SSH host's key fingerprint, and the one Jarvis has stored, to check it.",
        capability: "development.read",
        input: z.object({ host }),
        async execute(value) {
          return { host: value.host, current: await ssh.scanHostKey(value.host), stored: known?.get(value.host)?.fingerprint ?? null };
        }
      }),
      defineTool({
        name: "ssh.trust",
        description: "Trust an SSH host key after the user has checked the fingerprint on the server.",
        capability: "secrets.manage",
        input: z.object({ host, fingerprint: z.string().min(1) }),
        async execute(value) {
          return ssh.trust(value.host, value.fingerprint);
        }
      }),
      defineTool({
        name: "ssh.known_hosts",
        description: "List the SSH host keys Jarvis has stored.",
        capability: "development.read",
        input: z.object({}),
        async execute() {
          return known?.list() ?? [];
        }
      })
    ]
  };
}
