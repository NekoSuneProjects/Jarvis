import { execFile } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Spotify through Spicetify: the "Jarvis for Spotify" extension
 * (extensions/spicetify-jarvis) runs inside the Spotify app and connects here
 * over a WebSocket. Jarvis sends it requests (search, play, queue, controls) and
 * it uses Spotify's own sign-in, so no Spotify developer app or OAuth is needed.
 *
 * The extension proves itself with a pairing token from the vault, and only
 * connections from this PC are accepted.
 */

export type SpotifyKind = "track" | "album" | "artist" | "playlist" | "my-playlist";

export interface SpotifyState {
  playing: boolean;
  track: string | null;
  artists: string[];
  album: string | null;
  uri: string | null;
  durationMs?: number | null;
  positionMs?: number | null;
  volume?: number | null;
  shuffle?: boolean | null;
  repeat?: number | null;
  liked?: boolean | null;
}

interface Socket {
  readyState: number;
  OPEN: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "message", listener: (data: Buffer | string) => void): void;
  on(event: "close", listener: () => void): void;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(here, "..", "..", "extensions", "spicetify-jarvis");

const sameSecret = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function run(file: string, args: string[], timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
      error ? reject(new Error(String(stderr || stdout || error.message).trim().slice(-600))) : resolve(String(stdout))
    )
  );
}

export class SpicetifyBridge {
  private socket?: Socket;
  private pending = new Map<string, { resolve: (value: any) => void; timer: NodeJS.Timeout }>();
  state: SpotifyState | null = null;
  version: string | null = null;
  connectedAt: number | null = null;

  constructor(
    private readonly vault: { get(name: string): string | undefined; set(name: string, value: string): void },
    private readonly events: { publish(type: string, data: unknown): void },
    private readonly coreUrl: string
  ) {}

  /** The pairing code the extension needs (made once, kept in the vault). */
  token(): string {
    let token = this.vault.get("spicetify.token");
    if (!token) {
      token = randomBytes(15).toString("base64url");
      this.vault.set("spicetify.token", token);
    }
    return token;
  }

  newToken(): string {
    const token = randomBytes(15).toString("base64url");
    this.vault.set("spicetify.token", token);
    this.socket?.close(4001, "pairing code changed");
    return token;
  }

  get connected() {
    return Boolean(this.socket && this.socket.readyState === this.socket.OPEN);
  }

  /** A new connection from the extension. Returns false (and closes it) if it is not allowed. */
  attach(socket: Socket, token: string, ip: string): boolean {
    const local = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
    if (!local) {
      socket.close(4003, "only from this PC");
      return false;
    }
    if (!token || !sameSecret(token, this.token())) {
      socket.close(4001, "wrong pairing code");
      return false;
    }
    if (this.socket && this.socket !== socket) this.socket.close(4000, "replaced");
    this.socket = socket;
    this.connectedAt = Date.now();
    socket.on("message", (raw) => {
      let message: any;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (message.state) this.state = message.state;
      if (message.type === "hello") {
        this.version = String(message.version ?? "");
        this.events.publish("spotify.connected", { version: this.version });
      }
      if (message.type === "state") this.events.publish("spotify.state", this.state);
      if (message.type === "result" && this.pending.has(message.id)) {
        const waiting = this.pending.get(message.id)!;
        clearTimeout(waiting.timer);
        this.pending.delete(message.id);
        waiting.resolve(message);
      }
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.connectedAt = null;
      this.events.publish("spotify.disconnected", {});
      for (const [id, waiting] of this.pending) {
        clearTimeout(waiting.timer);
        waiting.resolve({ ok: false, error: "Spotify disconnected" });
        this.pending.delete(id);
      }
    });
    return true;
  }

  /** Sends a request to the extension and waits for its answer. */
  async call(action: "state" | "search" | "play" | "control" | "diagnose", payload: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<any> {
    if (!this.connected) {
      throw new Error("Spotify is not connected to Jarvis. Open Spotify; if it still does not connect, install the Jarvis extension on the Media Centre page (needs Spicetify).");
    }
    const id = randomUUID();
    const answer = new Promise<any>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: "Spotify did not answer in time" });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
    });
    this.socket!.send(JSON.stringify({ id, type: "command", action, ...payload }));
    const result = await answer;
    if (!result.ok) throw new Error(result.error ?? "Spotify could not do that");
    return result;
  }

  status() {
    return { connected: this.connected, version: this.version, since: this.connectedAt ? new Date(this.connectedAt).toISOString() : null, state: this.state };
  }

  // ---------------------------------------------------------------- installing

  /** Where spicetify.exe is: on PATH, or where its installer puts it. */
  async spicetifyExe(): Promise<string | null> {
    const candidates = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "spicetify", "spicetify.exe"),
      process.env.USERPROFILE && path.join(process.env.USERPROFILE, "spicetify-cli", "spicetify.exe"),
      process.env.USERPROFILE && path.join(process.env.USERPROFILE, "scoop", "shims", "spicetify.exe")
    ].filter(Boolean) as string[];
    for (const candidate of candidates) if (await fs.access(candidate).then(() => true, () => false)) return candidate;
    try {
      const out = await run("where.exe", ["spicetify"], 5000);
      return out.split(/\r?\n/)[0]?.trim() || null;
    } catch {
      return null;
    }
  }

  /** The built extension: dist/jarvis.js, built from source first if needed. */
  private async builtExtension(): Promise<string> {
    const dist = path.join(EXTENSION_DIR, "dist", "jarvis.js");
    const source = path.join(EXTENSION_DIR, "src", "jarvis.ts");
    const [built, src] = await Promise.all([fs.stat(dist).catch(() => null), fs.stat(source).catch(() => null)]);
    if (!built || (src && src.mtimeMs > built.mtimeMs)) await run(process.execPath, [path.join(EXTENSION_DIR, "build.mjs")], 60_000);
    return fs.readFile(dist, "utf8");
  }

  /** Copies the extension into Spicetify with the pairing code filled in, turns it on and re-applies Spicetify. */
  async install(): Promise<{ file: string; applied: string }> {
    const exe = await this.spicetifyExe();
    if (!exe) throw new Error("Spicetify is not installed. Install it first (spicetify.app: in PowerShell run iwr -useb https://raw.githubusercontent.com/spicetify/cli/main/install.ps1 | iex), then try again.");
    const userdata = (await run(exe, ["path", "userdata"], 15_000)).trim().split(/\r?\n/).pop()!.trim();
    const folder = path.join(userdata, "Extensions");
    await fs.mkdir(folder, { recursive: true });
    const url = this.coreUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/api/v1/spicetify/ws";
    const code = (await this.builtExtension()).replace('"__JARVIS_URL__"', JSON.stringify(url)).replace('"__JARVIS_TOKEN__"', JSON.stringify(this.token()));
    const file = path.join(folder, "jarvis.js");
    await fs.writeFile(file, code, "utf8");
    const listed = await run(exe, ["config", "extensions"], 15_000).catch(() => "");
    if (!/(^|\|)jarvis\.js(\||\s|$)/m.test(listed)) await run(exe, ["config", "extensions", "jarvis.js"], 15_000);
    // Applying restarts Spotify with the extension in it.
    const applied = await run(exe, ["apply"], 180_000);
    return { file, applied: applied.trim().split(/\r?\n/).slice(-3).join(" ") };
  }
}
