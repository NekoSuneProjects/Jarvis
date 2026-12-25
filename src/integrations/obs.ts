// OBS Studio through its built-in WebSocket server (obs-websocket 5, OBS 28 and newer):
// Tools > WebSocket Server Settings. Scenes, streaming, recording, replay buffer and audio.
import { createHash, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { EventBus } from "../events/event-bus.js";
import type { IntegrationHealth, IntegrationState, JarvisIntegration } from "./types.js";

/** The reply to OBS's hello: base64(sha256(base64(sha256(password + salt)) + challenge)). */
export function obsAuth(password: string, salt: string, challenge: string): string {
  const secret = createHash("sha256").update(password + salt).digest("base64");
  return createHash("sha256").update(secret + challenge).digest("base64");
}

/**
 * The WebSocket password OBS on this computer uses, from its own settings, so a local OBS
 * works without typing it again. Empty when OBS is elsewhere, not installed or has no password.
 */
export function localObsPassword(url: string): string {
  if (!/^wss?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/?$/i.test(url.trim())) return "";
  const base = process.platform === "win32" ? process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming") : path.join(os.homedir(), ".config");
  try {
    const settings = JSON.parse(fsSync.readFileSync(path.join(base, "obs-studio", "plugin_config", "obs-websocket", "config.json"), "utf8"));
    return settings.auth_required && typeof settings.server_password === "string" ? settings.server_password : "";
  } catch {
    return "";
  }
}

type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

// Events forwarded to Jarvis, so the dashboard updates and Jarvis can react.
const FORWARDED = new Set([
  "CurrentProgramSceneChanged",
  "StreamStateChanged",
  "RecordStateChanged",
  "ReplayBufferStateChanged",
  "ReplayBufferSaved",
  "InputMuteStateChanged",
  "ExitStarted"
]);

export class ObsIntegration implements JarvisIntegration {
  readonly id = "obs";
  readonly name = "OBS Studio";
  readonly capabilities = ["obs.scenes", "obs.stream", "obs.record", "obs.audio"];
  state: IntegrationState = "disconnected";
  private socket?: WebSocket;
  private ready?: Promise<void>;
  private readonly pending = new Map<string, Pending>();
  private retry?: NodeJS.Timeout;
  private wanted = false;
  lastError = "";

  constructor(
    private readonly settings: () => { url: string; password: string },
    private readonly events: EventBus
  ) {}

  get configured() {
    return Boolean(this.settings().url);
  }

  async connect(): Promise<void> {
    this.wanted = true;
    await this.open().catch(() => undefined);
  }

  async disconnect(): Promise<void> {
    this.wanted = false;
    clearTimeout(this.retry);
    this.socket?.close();
    this.socket = undefined;
    this.ready = undefined;
    this.state = "disconnected";
  }

  async health(): Promise<IntegrationHealth> {
    try {
      const version = await this.call("GetVersion");
      return { ok: true, detail: `OBS ${version.obsVersion}, obs-websocket ${version.obsWebSocketVersion}` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Opens the connection (once), identifying with the password when OBS asks for one. */
  private open(): Promise<void> {
    if (this.ready) return this.ready;
    const { url, password } = this.settings();
    this.state = "connecting";
    this.ready = new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url, "obswebsocket.json", { handshakeTimeout: 5000 });
      this.socket = socket;
      const fail = (message: string) => {
        this.lastError = message;
        reject(new Error(message));
      };
      socket.on("message", (raw) => {
        let message: { op: number; d: Record<string, any> };
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const d = message.d ?? {};
        if (message.op === 0) {
          const auth = d.authentication as { challenge: string; salt: string } | undefined;
          if (auth && !password) return fail("OBS asks for a password: set it in the Stream panel's OBS settings");
          // 1+4+8+64 = general, scenes, inputs and outputs events.
          socket.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, eventSubscriptions: 1 | 4 | 8 | 64, ...(auth ? { authentication: obsAuth(password, auth.salt, auth.challenge) } : {}) } }));
        } else if (message.op === 2) {
          this.state = "connected";
          this.lastError = "";
          this.events.publish("obs.connected", {});
          resolve();
        } else if (message.op === 7) {
          const waiting = this.pending.get(String(d.requestId));
          if (!waiting) return;
          this.pending.delete(String(d.requestId));
          clearTimeout(waiting.timer);
          const status = d.requestStatus as { result: boolean; code: number; comment?: string };
          if (status?.result) waiting.resolve((d.responseData as Record<string, unknown>) ?? {});
          else waiting.reject(new Error(`OBS: ${status?.comment ?? `request failed (code ${status?.code})`}`));
        } else if (message.op === 5 && FORWARDED.has(String(d.eventType))) {
          this.events.publish(`obs.${d.eventType}`, d.eventData ?? {});
        }
      });
      socket.on("error", (error) => fail(/ECONNREFUSED/.test(error.message) ? "OBS is not running, or its WebSocket server is off (in OBS: Tools > WebSocket Server Settings)" : error.message));
      socket.on("close", (code, reason) => {
        if (code === 4009) fail("OBS rejected the password");
        else if (this.state !== "connected") fail(this.lastError || `OBS closed the connection (${code} ${reason})`);
        for (const [, waiting] of this.pending) {
          clearTimeout(waiting.timer);
          waiting.reject(new Error("OBS disconnected"));
        }
        this.pending.clear();
        if (this.socket === socket) {
          this.socket = undefined;
          this.ready = undefined;
          this.state = this.wanted ? "error" : "disconnected";
          if (this.wanted) {
            clearTimeout(this.retry);
            this.retry = setTimeout(() => void this.open().catch(() => undefined), 15_000);
            this.retry.unref?.();
          }
        }
      });
    });
    this.ready.catch(() => {
      this.ready = undefined;
    });
    return this.ready;
  }

  /** Sends one obs-websocket request and waits for its answer. */
  async call(requestType: string, requestData?: Record<string, unknown>): Promise<Record<string, any>> {
    if (!this.configured) throw new Error("OBS is not set up");
    await this.open();
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("OBS is not connected");
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`OBS did not answer ${requestType}`));
      }, 10_000);
      this.pending.set(requestId, { resolve, reject, timer });
      socket.send(JSON.stringify({ op: 6, d: { requestType, requestId, ...(requestData ? { requestData } : {}) } }));
    });
  }

  /** Streaming, recording, scene and performance in one look. */
  async status() {
    const [scenes, stream, record, stats, replay] = await Promise.all([
      this.call("GetSceneList"),
      this.call("GetStreamStatus"),
      this.call("GetRecordStatus"),
      this.call("GetStats"),
      this.call("GetReplayBufferStatus").catch(() => null)
    ]);
    return {
      scene: scenes.currentProgramSceneName as string,
      scenes: ((scenes.scenes as Array<{ sceneName: string; sceneIndex: number }>) ?? []).sort((a, b) => b.sceneIndex - a.sceneIndex).map((s) => s.sceneName),
      streaming: Boolean(stream.outputActive),
      streamTime: stream.outputTimecode as string | undefined,
      reconnecting: Boolean(stream.outputReconnecting),
      droppedFrames: stream.outputSkippedFrames as number | undefined,
      recording: Boolean(record.outputActive),
      recordPaused: Boolean(record.outputPaused),
      recordTime: record.outputTimecode as string | undefined,
      replayBuffer: replay ? Boolean(replay.outputActive) : null,
      fps: Math.round(Number(stats.activeFps ?? 0)),
      cpu: Math.round(Number(stats.cpuUsage ?? 0) * 10) / 10
    };
  }

  /** The scene whose name matches best ("brb" finds "BRB Screen"). */
  async findScene(name: string): Promise<string> {
    const { scenes } = await this.status();
    const wanted = name.trim().toLowerCase();
    const hit =
      scenes.find((s) => s.toLowerCase() === wanted) ??
      scenes.find((s) => s.toLowerCase().startsWith(wanted)) ??
      scenes.find((s) => s.toLowerCase().includes(wanted));
    if (!hit) throw new Error(`OBS has no scene like "${name}". Scenes: ${scenes.join(", ")}`);
    return hit;
  }

  /** The audio input whose name matches best; "mic" and "desktop" find the default devices. */
  async findInput(name: string): Promise<string> {
    const wanted = name.trim().toLowerCase();
    if (/^(mic|microphone)$/.test(wanted) || /^(desktop|desktop audio|pc audio)$/.test(wanted)) {
      const special = await this.call("GetSpecialInputs");
      const pick = wanted.startsWith("mic") ? special.mic1 : special.desktop1;
      if (pick) return String(pick);
    }
    const { inputs } = await this.call("GetInputList");
    const names = (inputs as Array<{ inputName: string }>).map((i) => i.inputName);
    const hit =
      names.find((n) => n.toLowerCase() === wanted) ??
      names.find((n) => n.toLowerCase().startsWith(wanted)) ??
      names.find((n) => n.toLowerCase().includes(wanted));
    if (!hit) throw new Error(`OBS has no source like "${name}"`);
    return hit;
  }
}
