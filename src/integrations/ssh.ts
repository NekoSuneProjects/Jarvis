import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Client, type ConnectConfig, type SFTPWrapper } from "ssh2";

export interface SshHostConfig {
  host: string;
  port?: number;
  username: string;
  password?: string;
  privateKeyPath?: string;
  /** Use the SSH agent (Windows OpenSSH agent, Pageant or SSH_AUTH_SOCK). Default: when no password or key is set. */
  agent?: boolean | string;
  /** The server's key fingerprint, "SHA256:...", as `ssh-keygen -lf` shows it. Pins the host. */
  hostKey?: string;
  /** Run service control with sudo -n (needs passwordless sudo for systemctl). */
  sudo?: boolean;
}

export interface KnownHosts {
  get(alias: string): { fingerprint: string; host: string; port: number } | undefined;
  set(alias: string, host: string, port: number, fingerprint: string): void;
}

export type HostKeyPolicy = "tofu" | "strict" | "off";

export class HostKeyError extends Error {
  constructor(message: string, readonly fingerprint: string) {
    super(message);
    this.name = "HostKeyError";
  }
}

/** The OpenSSH-style fingerprint of a raw host key. */
export const fingerprint = (key: Buffer) => `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;

/** Quotes a value for a POSIX shell. */
export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

const SERVICE = /^[\w@.:-]{1,100}$/;
export const SERVICE_ACTIONS = ["status", "start", "stop", "restart", "reload", "enable", "disable"] as const;
export type ServiceAction = (typeof SERVICE_ACTIONS)[number];

export function serviceCommand(service: string, action: ServiceAction, sudo = false) {
  if (!SERVICE.test(service)) throw new Error("That is not a valid service name");
  const command = action === "status" ? `systemctl status --no-pager --lines=15 ${shellQuote(service)}` : `systemctl ${action} ${shellQuote(service)}`;
  return sudo && action !== "status" ? `sudo -n ${command}` : command;
}

export function logsCommand(options: { service?: string; file?: string; lines: number; grep?: string }) {
  const lines = Math.max(1, Math.min(Math.round(options.lines), 2000));
  let command: string;
  if (options.service) {
    if (!SERVICE.test(options.service)) throw new Error("That is not a valid service name");
    command = `journalctl -u ${shellQuote(options.service)} -n ${lines} --no-pager --output=short-iso`;
  } else if (options.file) {
    command = `tail -n ${lines} ${shellQuote(options.file)}`;
  } else {
    command = `journalctl -n ${lines} --no-pager --output=short-iso`;
  }
  return options.grep ? `${command} | grep -i -- ${shellQuote(options.grep)}` : command;
}

/** Where the SSH agent is: the Windows OpenSSH agent pipe, or SSH_AUTH_SOCK. */
export function defaultAgent(): string | undefined {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
  return process.platform === "win32" ? "\\\\.\\pipe\\openssh-ssh-agent" : undefined;
}

export class SshIntegration {
  constructor(
    private readonly hosts: Record<string, SshHostConfig>,
    /** Vault lookup by host alias; a vault value wins over a password in SSH_HOSTS_JSON. */
    private readonly secret: (alias: string, kind: "password" | "passphrase") => string = () => "",
    private readonly known?: KnownHosts,
    private readonly policy: HostKeyPolicy = "tofu"
  ) {}

  host(name: string): SshHostConfig {
    const host = this.hosts[name];
    if (!host) throw new Error(`Unknown SSH host: ${name}. Hosts: ${Object.keys(this.hosts).join(", ") || "none"}`);
    return host;
  }

  listHosts() {
    return Object.entries(this.hosts).map(([name, host]) => {
      const password = this.secret(name, "password") || host.password;
      return {
        name,
        host: host.host,
        port: host.port ?? 22,
        username: host.username,
        auth: host.privateKeyPath ? "key" : password ? "password" : "agent",
        passwordSource: this.secret(name, "password") ? "vault" : host.password ? "env" : "none",
        hostKey: host.hostKey ? "pinned" : this.known?.get(name) ? "known" : "not yet seen"
      };
    });
  }

  private async connectionConfig(name: string, check: { problem?: HostKeyError }): Promise<ConnectConfig> {
    const host = this.host(name);
    const password = this.secret(name, "password") || host.password;
    const passphrase = this.secret(name, "passphrase");
    const useAgent = host.agent ?? (!password && !host.privateKeyPath);
    const agent = typeof host.agent === "string" ? host.agent : useAgent ? defaultAgent() : undefined;
    const port = host.port ?? 22;
    return {
      host: host.host,
      port,
      username: host.username,
      readyTimeout: 15000,
      ...(password ? { password } : {}),
      ...(host.privateKeyPath ? { privateKey: await fs.readFile(host.privateKeyPath) } : {}),
      ...(passphrase ? { passphrase } : {}),
      ...(agent ? { agent } : {}),
      hostVerifier: (key: Buffer) => {
        check.problem = this.verifyHost(name, host, port, key);
        return !check.problem;
      }
    };
  }

  /** Undefined when the key is fine, else why it is refused. */
  private verifyHost(name: string, host: SshHostConfig, port: number, key: Buffer): HostKeyError | undefined {
    const seen = fingerprint(key);
    if (this.policy === "off") return undefined;
    const expected = host.hostKey ?? this.known?.get(name)?.fingerprint;
    if (expected) {
      if (expected === seen) return undefined;
      return new HostKeyError(
        `The host key of ${name} has CHANGED (expected ${expected}, got ${seen}). This can mean someone is intercepting the connection. ` +
          "If the server was reinstalled, check the new key on the server and use ssh.trust.",
        seen
      );
    }
    if (this.policy === "strict" || !this.known) {
      return new HostKeyError(
        `${name} has not been seen before. Its key is ${seen}. Check it on the server (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub), then use ssh.trust.`,
        seen
      );
    }
    // Trust on first use: remember it, and refuse any later change.
    this.known.set(name, host.host, port, seen);
    return undefined;
  }

  /** Connects, runs `use`, and always disconnects. */
  private async withClient<T>(name: string, use: (client: Client) => Promise<T>, timeoutMs = 30000): Promise<T> {
    const check: { problem?: HostKeyError } = {};
    const config = await this.connectionConfig(name, check);
    const client = new Client();
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.end();
        fn();
      };
      const timer = setTimeout(() => finish(() => reject(new Error(`SSH to ${name} timed out`))), timeoutMs);
      client.on("ready", () => {
        use(client).then(
          (value) => finish(() => resolve(value)),
          (error) => finish(() => reject(error))
        );
      });
      client.on("error", (error) => {
        const problem = check.problem;
        finish(() => reject(problem ?? (/All configured authentication methods failed/.test(error.message)
          ? new Error(`SSH sign-in to ${name} failed: check the password, key or agent`)
          : error)));
      });
      client.connect(config);
    });
  }

  /** Reads the host's key without signing in, to show it for checking. */
  async scanHostKey(name: string): Promise<string> {
    const host = this.host(name);
    return new Promise((resolve, reject) => {
      const client = new Client();
      let found = "";
      client.on("error", (error) => (found ? resolve(found) : reject(error)));
      client.on("close", () => (found ? resolve(found) : reject(new Error(`Could not reach ${name}`))));
      client.connect({
        host: host.host,
        port: host.port ?? 22,
        username: host.username,
        readyTimeout: 10000,
        hostVerifier: (key: Buffer) => {
          found = fingerprint(key);
          return false;
        }
      });
    });
  }

  trust(name: string, fingerprintValue: string) {
    const host = this.host(name);
    if (!this.known) throw new Error("Known hosts are not stored");
    if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fingerprintValue)) throw new Error("Give the fingerprint as SHA256:... (43 characters after the colon)");
    this.known.set(name, host.host, host.port ?? 22, fingerprintValue);
    return { ok: true, host: name, fingerprint: fingerprintValue };
  }

  async exec(name: string, command: string, timeoutMs = 30000, onData?: (stream: "stdout" | "stderr", text: string) => void) {
    return this.withClient(
      name,
      (client) =>
        new Promise<{ stdout: string; stderr: string; code: number | null }>((resolve, reject) => {
          client.exec(command, (error, stream) => {
            if (error) return reject(error);
            let stdout = "";
            let stderr = "";
            let exitCode: number | null = null;
            const keep = (current: string, chunk: string) => (current.length > 200_000 ? current : current + chunk);
            stream.on("data", (chunk: Buffer) => {
              stdout = keep(stdout, chunk.toString());
              onData?.("stdout", chunk.toString());
            });
            stream.stderr.on("data", (chunk: Buffer) => {
              stderr = keep(stderr, chunk.toString());
              onData?.("stderr", chunk.toString());
            });
            stream.on("exit", (code: number) => {
              exitCode = code;
            });
            stream.on("close", () => resolve({ stdout, stderr, code: exitCode }));
          });
        }),
      timeoutMs
    );
  }

  async test(name: string) {
    const result = await this.exec(name, "printf JARVIS_SSH_OK", 15000);
    return { ok: result.stdout.includes("JARVIS_SSH_OK") };
  }

  service(name: string, service: string, action: ServiceAction) {
    return this.exec(name, serviceCommand(service, action, this.host(name).sudo), 60000);
  }

  logs(name: string, options: { service?: string; file?: string; lines: number; grep?: string }) {
    return this.exec(name, logsCommand(options), 30000);
  }

  private sftp<T>(name: string, use: (sftp: SFTPWrapper) => Promise<T>, timeoutMs = 120000) {
    return this.withClient(
      name,
      (client) =>
        new Promise<T>((resolve, reject) => {
          client.sftp((error, sftp) => {
            if (error) return reject(error);
            use(sftp).then(resolve, reject);
          });
        }),
      timeoutMs
    );
  }

  list(name: string, remotePath = ".") {
    return this.sftp(
      name,
      (sftp) =>
        new Promise((resolve, reject) => {
          sftp.realpath(remotePath, (error, absolute) => {
            if (error) return reject(error);
            sftp.readdir(absolute, (listError, entries) => {
              if (listError) return reject(listError);
              resolve({
                path: absolute,
                entries: entries
                  .map((entry) => ({
                    name: entry.filename,
                    type: entry.longname.startsWith("d") ? "folder" : entry.longname.startsWith("l") ? "link" : "file",
                    size: entry.attrs.size,
                    modified: new Date(entry.attrs.mtime * 1000).toISOString()
                  }))
                  .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1))
              });
            });
          });
        })
    );
  }

  upload(name: string, localPath: string, remotePath: string) {
    return this.sftp(
      name,
      (sftp) =>
        new Promise((resolve, reject) => {
          sftp.fastPut(localPath, remotePath, (error) => (error ? reject(error) : resolve({ ok: true, remotePath })));
        })
    );
  }

  async download(name: string, remotePath: string, localPath: string) {
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    return this.sftp(
      name,
      (sftp) =>
        new Promise((resolve, reject) => {
          sftp.fastGet(remotePath, localPath, (error) => (error ? reject(error) : resolve({ ok: true, path: localPath })));
        })
    );
  }
}
