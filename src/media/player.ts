import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { EventBus } from "../events/event-bus.js";
import { readStreamInfo, type StreamInfo } from "./icy.js";
import { streamPath } from "./library.js";

export type RepeatMode = "off" | "one" | "all";
export type PlayerState = "stopped" | "playing" | "paused";

export interface MediaItem {
  kind: "radio" | "track" | "url";
  title: string;
  /** A file path or a stream URL. */
  source: string;
  artist?: string | null;
  album?: string | null;
  trackId?: string;
  stationId?: string;
  artUrl?: string | null;
  duration?: number | null;
}

export interface PlayOptions {
  startAt: number;
  volume: number;
}

/** Somewhere audio can play: this computer or a voice satellite. */
export interface MediaOutput {
  readonly id: string;
  readonly name: string;
  readonly kind: "local" | "satellite";
  /** `finished` is called once when the item ends by itself or fails, never after stop(). */
  play(
    item: MediaItem,
    options: PlayOptions,
    finished: (error?: string) => void,
  ): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Plays on the computer running the Core with mpv or ffplay. Pausing stops the
 * player and resuming starts it again at the saved position, so it needs no
 * control channel and works the same with both players.
 */
export class ProcessOutput implements MediaOutput {
  readonly id = "core";
  readonly name = "This computer";
  readonly kind = "local" as const;
  private child?: ChildProcess;
  private resolved?: string;

  constructor(private readonly player = "auto") {}

  private candidates(): string[] {
    if (this.resolved) return [this.resolved];
    return this.player === "auto" ? ["mpv", "ffplay"] : [this.player];
  }

  private args(bin: string, item: MediaItem, options: PlayOptions): string[] {
    const volume = String(Math.round(options.volume));
    if (path.basename(bin).toLowerCase().startsWith("ffplay")) {
      return [
        "-nodisp",
        "-autoexit",
        "-loglevel",
        "error",
        "-volume",
        volume,
        ...(options.startAt > 0 ? ["-ss", options.startAt.toFixed(1)] : []),
        "-i",
        item.source,
      ];
    }
    return [
      "--no-video",
      "--really-quiet",
      `--volume=${volume}`,
      ...(options.startAt > 0 ? [`--start=${options.startAt.toFixed(1)}`] : []),
      "--",
      item.source,
    ];
  }

  private start(bin: string, args: string[]): Promise<ChildProcess> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, {
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      });
      child.once("spawn", () => resolve(child));
      child.once("error", reject);
    });
  }

  async play(
    item: MediaItem,
    options: PlayOptions,
    finished: (error?: string) => void,
  ): Promise<void> {
    await this.stop();
    if (item.source.startsWith("-")) throw new Error("Invalid media source");
    let lastError: unknown;
    for (const bin of this.candidates()) {
      let child: ChildProcess;
      try {
        child = await this.start(bin, this.args(bin, item, options));
      } catch (error) {
        lastError = error;
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      this.resolved = bin;
      this.child = child;
      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        stderr = (stderr + chunk.toString()).slice(-500);
      });
      child.once("exit", (code) => {
        if (this.child !== child) return; // stopped on purpose
        this.child = undefined;
        finished(
          code === 0
            ? undefined
            : stderr.trim() || `Player exited with code ${code}`,
        );
      });
      return;
    }
    throw new Error(
      this.player === "auto"
        ? "No media player found. Install mpv or ffmpeg (ffplay), or set MEDIA_PLAYER."
        : `Could not start ${this.player}: ${lastError instanceof Error ? lastError.message : lastError}`,
    );
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = undefined;
    if (child && child.exitCode === null) child.kill();
  }
}

/** A voice satellite. It plays what it is sent and reports back when a track ends. */
export class SatelliteOutput implements MediaOutput {
  readonly kind = "satellite" as const;
  private finished?: (error?: string) => void;

  constructor(
    readonly id: string,
    private readonly events: EventBus,
  ) {}

  get name(): string {
    return this.id;
  }

  async play(
    item: MediaItem,
    options: PlayOptions,
    finished: (error?: string) => void,
  ): Promise<void> {
    this.finished = finished;
    this.events.publish("media.output", {
      device: this.id,
      action: "play",
      // Local files are streamed from the Core; the satellite adds its own address and token.
      url:
        item.kind === "track" && item.trackId
          ? streamPath(item.trackId)
          : item.source,
      title: item.title,
      artist: item.artist ?? null,
      startAt: options.startAt,
      volume: options.volume,
    });
  }

  async stop(): Promise<void> {
    this.finished = undefined;
    this.events.publish("media.output", { device: this.id, action: "stop" });
  }

  report(event: "ended" | "error", error?: string): void {
    const finished = this.finished;
    this.finished = undefined;
    finished?.(event === "error" ? error || "Playback failed" : undefined);
  }
}

export interface PlayerOptions {
  outputs?: MediaOutput[];
  defaultZones?: string[];
  readMetadata?: (url: string) => Promise<StreamInfo>;
  metadataIntervalMs?: number;
  random?: () => number;
}

const LOCAL_ALIASES = new Set([
  "here",
  "local",
  "this computer",
  "computer",
  "pc",
]);
const ALL_ALIASES = new Set(["all", "everywhere", "every room", "all rooms"]);

export class MediaPlayer {
  private readonly outputs = new Map<string, MediaOutput>();
  private readonly active = new Set<string>();
  private queue: MediaItem[] = [];
  private order: number[] = [];
  private position = -1;
  private generation = 0;
  private startedAt = 0;
  private offset = 0;
  private errors = 0;
  private leader?: string;
  private metadataTimer?: NodeJS.Timeout;
  private zoneIds: string[];

  state: PlayerState = "stopped";
  shuffle = false;
  repeat: RepeatMode = "off";
  volume = 70;
  streamTitle?: string;
  lastError?: string;

  constructor(
    private readonly events: EventBus,
    private readonly options: PlayerOptions = {},
  ) {
    for (const output of options.outputs ?? [])
      this.outputs.set(output.id, output);
    this.zoneIds = options.defaultZones?.length
      ? options.defaultZones
      : [...this.outputs.keys()].slice(0, 1);
  }

  // Outputs and zones

  addSatellite(name: string): SatelliteOutput {
    const id = name.trim();
    const existing = this.outputs.get(id);
    if (existing instanceof SatelliteOutput) return existing;
    const output = new SatelliteOutput(id, this.events);
    this.outputs.set(id, output);
    if (!this.zoneIds.length) this.zoneIds = [id];
    return output;
  }

  /** A satellite saying its track ended or failed. */
  report(name: string, event: "ended" | "error", error?: string): boolean {
    const output = this.find(name);
    if (!(output instanceof SatelliteOutput)) return false;
    output.report(event, error);
    return true;
  }

  listOutputs() {
    return [...this.outputs.values()].map((output) => ({
      id: output.id,
      name: output.name,
      kind: output.kind,
      selected: this.zoneIds.includes(output.id),
    }));
  }

  private find(name: string): MediaOutput | undefined {
    const wanted = name.trim().toLowerCase();
    if (LOCAL_ALIASES.has(wanted))
      return [...this.outputs.values()].find(
        (output) => output.kind === "local",
      );
    return [...this.outputs.values()].find(
      (output) =>
        output.id.toLowerCase() === wanted ||
        output.name.toLowerCase() === wanted,
    );
  }

  resolveZones(names?: string[]): string[] {
    if (!names?.length) {
      if (!this.zoneIds.length)
        throw new Error("There are no speakers to play on");
      return this.zoneIds;
    }
    if (names.some((name) => ALL_ALIASES.has(name.trim().toLowerCase())))
      return [...this.outputs.keys()];
    return [
      ...new Set(
        names.map((name) => {
          const output = this.find(name);
          if (!output) {
            const known =
              [...this.outputs.values()].map((item) => item.name).join(", ") ||
              "none";
            throw new Error(
              `Unknown speaker "${name}". Known speakers: ${known}`,
            );
          }
          return output.id;
        }),
      ),
    ];
  }

  async setZones(names: string[]): Promise<void> {
    const zones = this.resolveZones(names);
    const resumeAt = this.elapsed();
    this.zoneIds = zones;
    if (this.state === "playing") await this.startCurrent(resumeAt);
    else this.publish();
  }

  // Queue

  current(): MediaItem | undefined {
    return this.position >= 0
      ? this.queue[this.order[this.position]]
      : undefined;
  }

  elapsed(): number {
    return this.state === "playing"
      ? this.offset + (Date.now() - this.startedAt) / 1000
      : this.offset;
  }

  private shuffled(indices: number[]): number[] {
    const random = this.options.random ?? Math.random;
    const out = [...indices];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  private reorder(keep: number): void {
    const all = this.queue.map((_, index) => index);
    if (this.shuffle) {
      this.order = [
        keep,
        ...this.shuffled(all.filter((index) => index !== keep)),
      ];
      this.position = 0;
    } else {
      this.order = all;
      this.position = keep;
    }
  }

  async play(
    items: MediaItem[],
    options: { zones?: string[]; startIndex?: number; shuffle?: boolean } = {},
  ): Promise<void> {
    if (!items.length) throw new Error("Nothing to play");
    const zones = options.zones?.length
      ? this.resolveZones(options.zones)
      : undefined;
    await this.stopOutputs();
    if (zones) this.zoneIds = zones;
    if (options.shuffle !== undefined) this.shuffle = options.shuffle;
    this.queue = [...items];
    const start = Math.min(
      Math.max(options.startIndex ?? (this.shuffle ? -1 : 0), -1),
      items.length - 1,
    );
    this.reorder(
      start < 0
        ? Math.floor((this.options.random ?? Math.random)() * items.length)
        : start,
    );
    this.errors = 0;
    await this.startCurrent(0);
  }

  async enqueue(
    items: MediaItem[],
    options: { next?: boolean } = {},
  ): Promise<void> {
    if (!items.length) return;
    if (!this.current()) return this.play(items);
    const first = this.queue.length;
    this.queue.push(...items);
    const added = items.map((_, index) => first + index);
    if (options.next) this.order.splice(this.position + 1, 0, ...added);
    else this.order.push(...(this.shuffle ? this.shuffled(added) : added));
    this.publish();
  }

  clearUpcoming(): void {
    const current = this.current();
    this.queue = current ? [current] : [];
    this.order = current ? [0] : [];
    this.position = current ? 0 : -1;
    this.publish();
  }

  setShuffle(on: boolean): void {
    this.shuffle = on;
    if (this.current()) this.reorder(this.order[this.position]);
    this.publish();
  }

  setRepeat(mode: RepeatMode): void {
    this.repeat = mode;
    this.publish();
  }

  async setVolume(volume: number): Promise<void> {
    this.volume = Math.min(100, Math.max(0, Math.round(volume)));
    if (this.state === "playing") await this.startCurrent(this.elapsed());
    else this.publish();
  }

  // Transport

  async pause(): Promise<void> {
    if (this.state !== "playing") return;
    this.offset = this.elapsed();
    await this.stopOutputs();
    this.state = "paused";
    this.publish();
  }

  async resume(): Promise<void> {
    if (this.state === "playing") return;
    if (!this.current()) throw new Error("Nothing is queued");
    await this.startCurrent(this.state === "paused" ? this.offset : 0);
  }

  async stop(): Promise<void> {
    await this.stopOutputs();
    this.state = "stopped";
    this.offset = 0;
    this.publish();
  }

  async next(): Promise<void> {
    if (!this.current()) throw new Error("Nothing is queued");
    if (this.position + 1 >= this.order.length && this.repeat !== "all")
      throw new Error("This is the last item in the queue");
    await this.advance(false);
  }

  async previous(): Promise<void> {
    if (!this.current()) throw new Error("Nothing is queued");
    if (this.elapsed() > 5 || (this.position === 0 && this.repeat !== "all")) {
      await this.startCurrent(0);
      return;
    }
    this.position =
      this.position > 0 ? this.position - 1 : this.order.length - 1;
    await this.startCurrent(0);
  }

  async jump(index: number): Promise<void> {
    if (index < 0 || index >= this.order.length)
      throw new Error(
        `Queue position must be between 1 and ${this.order.length}`,
      );
    this.position = index;
    await this.startCurrent(0);
  }

  private async advance(auto: boolean): Promise<void> {
    if (auto && this.repeat === "one") return this.startCurrent(0);
    if (this.position + 1 < this.order.length) {
      this.position++;
      return this.startCurrent(0);
    }
    if (this.repeat === "all" && this.order.length) {
      if (this.shuffle) this.order = this.shuffled(this.order);
      this.position = 0;
      return this.startCurrent(0);
    }
    await this.stop();
  }

  private async stopOutputs(): Promise<void> {
    this.generation++;
    this.stopMetadata();
    const active = [...this.active];
    this.active.clear();
    await Promise.all(
      active.map((id) =>
        this.outputs
          .get(id)
          ?.stop()
          .catch(() => {}),
      ),
    );
  }

  private async startCurrent(startAt: number): Promise<void> {
    const item = this.current();
    if (!item) throw new Error("Nothing is queued");
    await this.stopOutputs();
    const generation = this.generation;
    const zones = this.resolveZones();
    const seek = item.kind === "radio" ? 0 : Math.max(0, startAt);
    const failures: string[] = [];
    this.leader = undefined;

    for (const id of zones) {
      const output = this.outputs.get(id);
      if (!output) continue;
      try {
        await output.play(
          item,
          { startAt: seek, volume: this.volume },
          (error) => this.finished(generation, id, error),
        );
        this.active.add(id);
        this.leader ??= id;
      } catch (error) {
        failures.push(
          `${output.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (!this.active.size) {
      this.state = "stopped";
      this.lastError = failures.join("; ") || "No speaker could play";
      this.publish();
      throw new Error(this.lastError);
    }
    this.lastError = failures.length ? failures.join("; ") : undefined;
    this.state = "playing";
    this.startedAt = Date.now();
    this.offset = seek;
    this.streamTitle = undefined;
    if (item.kind === "radio") this.startMetadata(item, generation);
    this.publish();
  }

  private finished(generation: number, outputId: string, error?: string): void {
    if (generation !== this.generation || this.state !== "playing") return;
    if (outputId !== this.leader) return; // in multi-room the first speaker sets the pace
    if (error) {
      this.lastError = error;
      this.errors++;
      this.events.publish("media.error", { error, item: this.current() });
      if (
        this.errors >= Math.max(1, this.queue.length) ||
        this.current()?.kind === "radio"
      ) {
        void this.stop();
        return;
      }
    } else {
      this.errors = 0;
    }
    this.advance(true).catch((failure) => {
      this.events.publish("media.error", {
        error: failure instanceof Error ? failure.message : String(failure),
      });
    });
  }

  // Radio "now playing"

  private startMetadata(item: MediaItem, generation: number): void {
    const read =
      this.options.readMetadata ?? ((url: string) => readStreamInfo(url));
    const poll = async () => {
      try {
        const info = await read(item.source);
        if (generation !== this.generation) return;
        if (info.title !== this.streamTitle) {
          this.streamTitle = info.title;
          this.publish();
        }
      } catch {
        // Not every station sends titles.
      }
    };
    void poll();
    this.metadataTimer = setInterval(
      poll,
      this.options.metadataIntervalMs ?? 20000,
    );
    this.metadataTimer.unref?.();
  }

  private stopMetadata(): void {
    if (this.metadataTimer) clearInterval(this.metadataTimer);
    this.metadataTimer = undefined;
  }

  // Status

  status() {
    const current = this.current();
    return {
      state: this.state,
      current: current
        ? {
            ...current,
            source: current.kind === "track" ? undefined : current.source,
            position: this.position + 1,
          }
        : null,
      nowPlaying: current
        ? (this.streamTitle ??
          [current.artist, current.title].filter(Boolean).join(" - "))
        : null,
      elapsedSeconds: Math.round(this.elapsed()),
      shuffle: this.shuffle,
      repeat: this.repeat,
      volume: this.volume,
      zones: this.zoneIds,
      queueLength: this.order.length,
      upNext: this.order
        .slice(this.position + 1, this.position + 21)
        .map((index, offset) => ({
          position: this.position + 2 + offset,
          title: this.queue[index].title,
          artist: this.queue[index].artist ?? null,
        })),
      lastError: this.lastError ?? null,
    };
  }

  queueItems(limit = 200) {
    return this.order.slice(0, limit).map((index, position) => ({
      position: position + 1,
      current: position === this.position,
      kind: this.queue[index].kind,
      title: this.queue[index].title,
      artist: this.queue[index].artist ?? null,
      album: this.queue[index].album ?? null,
    }));
  }

  private publish(): void {
    this.events.publish("media.state", this.status());
  }

  async close(): Promise<void> {
    await this.stopOutputs();
    this.state = "stopped";
  }
}
