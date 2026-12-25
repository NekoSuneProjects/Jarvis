import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Runs the voice satellite (wake word, speech recognition, speaker) on the
 * computer the Core runs on, so "Hey Jarvis" works without setting it up by hand.
 *
 * On first start it makes a Python virtual environment in the data folder,
 * installs services/voice_satellite/requirements.txt and lets the satellite
 * download its models. After that it starts the satellite and restarts it if it
 * stops, waiting longer after each quick failure.
 */

export type SatelliteState = "off" | "installing" | "starting" | "running" | "restarting" | "error";

export interface SatelliteStatus {
  state: SatelliteState;
  detail: string;
  pid: number | null;
  since: string | null;
  restarts: number;
  python: string | null;
  log: string[];
  wakeWords: string;
  microphone: string | null;
  microphoneName: string | null;
  /** The microphone's loudness over the last 2 seconds (0 to 1), to show whether it hears anything. */
  level: { rms: number; peak: number; at: string } | null;
}

export interface Microphone {
  index: number;
  name: string;
  isDefault: boolean;
}

export interface LocalSatelliteOptions {
  dataDir: string;
  /** services/voice_satellite */
  satelliteDir: string;
  coreUrl: string;
  /** A python 3.10+ command; empty finds one. */
  python?: string;
  /** Where the speech models go (about 350 MB); empty keeps them in the data folder. */
  modelsDir?: string;
  /** Extra satellite arguments, such as "--device 2 --wake-words 'hey jarvis,jarvis'". */
  extraArgs?: string;
  /** The chosen microphone: its name (found again by name, as numbers shift when devices change) and index, or null for the Windows default. */
  device?: () => { index: number; name?: string } | null;
  /** The speech recognition model (models.py ASR_MODELS); empty uses the satellite's default. */
  asr?: () => string | undefined;
  /** Where speech recognition runs: auto (an NVIDIA GPU when it works, else the CPU), cpu or cuda. */
  accel?: () => string | undefined;
  onEvent?: (type: string, payload: Record<string, unknown>) => void;
}

const LOG_LINES = 80;

/** Splits an argument string, honouring single and double quotes. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) out.push(match[1] ?? match[2] ?? match[3]);
  return out;
}

function run(command: string, args: string[], options: { cwd?: string; onLine?: (line: string) => void } = {}): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd: options.cwd, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1" } });
    const lines = (chunk: Buffer) => chunk.toString().split(/\r?\n/).filter(Boolean).forEach((line) => options.onLine?.(line));
    child.stdout?.on("data", lines);
    child.stderr?.on("data", lines);
    child.on("error", () => resolve(-1));
    child.on("exit", (code) => resolve(code ?? -1));
  });
}

export class LocalSatellite {
  /** The satellite signs in with this; it changes every time the Core starts. */
  readonly token = randomBytes(24).toString("hex");
  private child?: ChildProcess;
  private stopping = false;
  private restartTimer?: NodeJS.Timeout;
  private quickFailures = 0;
  private status: SatelliteStatus = {
    state: "off",
    detail: "Not started",
    pid: null,
    since: null,
    restarts: 0,
    python: null,
    log: [],
    wakeWords: "hey jarvis, jarvis",
    microphone: null,
    microphoneName: null,
    level: null
  };

  constructor(private readonly options: LocalSatelliteOptions) {}

  private get home() {
    // Absolute: the satellite runs with its own folder as the working directory.
    return path.resolve(this.options.dataDir, "voice-satellite");
  }

  private get venvPython() {
    return process.platform === "win32" ? path.join(this.home, "venv", "Scripts", "python.exe") : path.join(this.home, "venv", "bin", "python");
  }

  private set(state: SatelliteState, detail: string) {
    this.status = { ...this.status, state, detail };
    this.options.onEvent?.("voice.satellite", { state, detail });
  }

  private log(line: string) {
    const clean = line.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 400);
    // Level readings come every 2 seconds: kept as the latest value, not in the log.
    if (clean.startsWith('{"type": "level"')) {
      try {
        const event = JSON.parse(clean);
        this.status.level = { rms: Number(event.rms) || 0, peak: Number(event.peak) || 0, at: new Date().toISOString() };
        this.options.onEvent?.("voice.satellite.level", this.status.level);
      } catch {
        // Ignore a broken line.
      }
      return;
    }
    this.status.log = [...this.status.log, clean].slice(-LOG_LINES);
    // The satellite logs one JSON object per event; pick out what the UI shows.
    try {
      const event = JSON.parse(clean);
      if (event.type === "satellite.ready") {
        if (event.device !== undefined && event.device !== null) this.status.microphone = String(event.device);
        this.status.microphoneName = event.deviceName ? String(event.deviceName) : null;
        if (event.wakeWords) this.status.wakeWords = Array.isArray(event.wakeWords) ? event.wakeWords.join(", ") : String(event.wakeWords);
        this.quickFailures = 0;
        this.set("running", `Listening for "${this.status.wakeWords}"`);
      }
      if (event.type === "wake") this.options.onEvent?.("voice.satellite.heard", { keyword: event.keyword });
    } catch {
      if (/download/i.test(clean) && this.status.state !== "running") this.set("starting", clean.slice(0, 160));
    }
  }

  /** The microphones the satellite can use (Windows MME devices, which accept any sample rate). */
  async microphones(): Promise<Microphone[]> {
    if (!(await fs.stat(this.venvPython).then(() => true, () => false))) throw new Error("The voice satellite is not installed yet");
    const script =
      "import json, sounddevice as sd\n" +
      "apis = sd.query_hostapis()\n" +
      "pick = 0 if apis and 'MME' in apis[0]['name'] else (sd.default.hostapi if hasattr(sd.default, 'hostapi') else 0)\n" +
      "default = sd.default.device[0]\n" +
      "out = [{'index': i, 'name': d['name'], 'isDefault': i == default} for i, d in enumerate(sd.query_devices()) if d['max_input_channels'] > 0 and d['hostapi'] == pick and 'Sound Mapper' not in d['name']]\n" +
      "print(json.dumps(out))";
    let output = "";
    const code = await run(this.venvPython, ["-c", script], { onLine: (line) => (output += line) });
    if (code !== 0) throw new Error(`Could not list microphones: ${output.slice(-300)}`);
    return JSON.parse(output.slice(output.indexOf("[")));
  }

  getStatus(): SatelliteStatus {
    return { ...this.status, log: [...this.status.log] };
  }

  /** A Python 3.10 or newer, from the option or the usual commands. */
  private async findPython(): Promise<string | undefined> {
    const candidates = this.options.python
      ? [this.options.python]
      : process.platform === "win32"
        ? ["py -3.12", "py -3.11", "py -3.10", "python", "python3"]
        : ["python3.12", "python3.11", "python3.10", "python3"];
    for (const candidate of candidates) {
      const [command, ...args] = candidate.split(" ");
      let output = "";
      const code = await run(command, [...args, "-c", "import sys;print('%d.%d' % sys.version_info[:2])"], { onLine: (l) => (output += l) });
      const [major, minor] = output.trim().split(".").map(Number);
      // sherpa-onnx and onnxruntime wheels exist for 3.10 to 3.12.
      if (code === 0 && major === 3 && minor >= 10 && minor <= 12) return candidate;
    }
    return undefined;
  }

  /** Makes the venv and installs the requirements, once per requirements.txt version. */
  private async install(): Promise<boolean> {
    const requirements = path.join(this.options.satelliteDir, "requirements.txt");
    const hash = createHash("sha256").update(await fs.readFile(requirements)).digest("hex").slice(0, 16);
    const marker = path.join(this.home, "installed.txt");
    const installed = await fs.readFile(marker, "utf8").catch(() => "");
    const venvExists = await fs.stat(this.venvPython).then(() => true, () => false);
    if (venvExists && installed.trim() === hash) return true;

    this.set("installing", "Setting up the voice satellite (first run, a few minutes)...");
    await fs.mkdir(this.home, { recursive: true });
    if (!venvExists) {
      const python = await this.findPython();
      if (!python) {
        this.set("error", "Python 3.10, 3.11 or 3.12 is needed for the voice satellite. Install it from python.org, or set VOICE_SATELLITE_PYTHON.");
        return false;
      }
      this.status.python = python;
      const [command, ...args] = python.split(" ");
      this.log(`Creating a virtual environment with ${python}`);
      if ((await run(command, [...args, "-m", "venv", path.join(this.home, "venv")], { onLine: (l) => this.log(l) })) !== 0) {
        this.set("error", "Could not create the Python virtual environment");
        return false;
      }
    }
    this.log("Installing satellite requirements");
    const pip = (args: string[]) => run(this.venvPython, ["-m", "pip", ...args], { onLine: (l) => this.log(l) });
    await pip(["install", "--upgrade", "pip", "--quiet"]);
    if ((await pip(["install", "-r", requirements, "--quiet"])) !== 0) {
      this.set("error", "Installing the satellite requirements failed; see the log");
      return false;
    }
    await fs.writeFile(marker, hash);
    return true;
  }

  /** The first NVIDIA GPU and its compute capability, from the driver; null without one. */
  private async nvidiaGpu(): Promise<{ name: string; compute: number } | null> {
    let output = "";
    const code = await run("nvidia-smi", ["--query-gpu=name,compute_cap", "--format=csv,noheader"], { onLine: (l) => (output += `${l}\n`) }).catch(() => 1);
    const line = output.split("\n").find((l) => l.includes(","));
    if (code !== 0 || !line) return null;
    const at = line.lastIndexOf(",");
    const compute = Number(line.slice(at + 1).trim());
    return Number.isFinite(compute) ? { name: line.slice(0, at).trim(), compute } : null;
  }

  /**
   * With an NVIDIA GPU, installs faster-whisper so the Whisper models run on it, once per GPU stack.
   * Cards from compute 7.0 get the current CUDA 12 build; older ones (compute 3.5 to 6.x, such as a
   * GTX 980 Ti) get CTranslate2 3.24 with CUDA 11.8, the last build with kernels for them.
   * Any failure leaves speech recognition on the CPU.
   */
  private async installGpu(): Promise<void> {
    const accel = (this.options.accel?.() ?? "auto").toLowerCase();
    if (accel === "cpu" || !["win32", "linux"].includes(process.platform) || process.arch !== "x64") return;
    const gpu = await this.nvidiaGpu();
    if (!gpu || gpu.compute < 3.5) return;
    const stack = gpu.compute >= 7 ? "cuda12" : "cuda11";
    const marker = path.join(this.home, "gpu-installed.txt");
    const done = (await fs.readFile(marker, "utf8").catch(() => "")).trim();
    if (done === stack || done === `failed ${stack}`) return;

    this.set("installing", `Setting up speech recognition on the ${gpu.name} (first run, about 1.5 GB)...`);
    this.log(`Found ${gpu.name} (compute ${gpu.compute}); installing faster-whisper for the GPU (${stack})`);
    const pip = (args: string[]) => run(this.venvPython, ["-m", "pip", ...args], { onLine: (l) => this.log(l) });
    const ok =
      stack === "cuda12"
        ? (await pip(["install", "--quiet", "faster-whisper>=1.1", "nvidia-cublas-cu12", "nvidia-cudnn-cu12>=9,<10"])) === 0
        : // faster-whisper 0.10 pins an av that no longer builds, and audio is passed in directly, so its dependencies go in by hand.
          (await pip(["install", "--quiet", "--no-deps", "ctranslate2==3.24.0", "faster-whisper==0.10.1"])) === 0 &&
          (await pip(["install", "--quiet", "huggingface_hub", "tokenizers", "av", "setuptools<81", "nvidia-cublas-cu11", "nvidia-cudnn-cu11>=8,<9"])) === 0;
    if (!ok) this.log("The GPU speech engine could not be installed; speech recognition stays on the CPU");
    await fs.writeFile(marker, ok ? stack : `failed ${stack}`);
  }

  async start(): Promise<SatelliteStatus> {
    if (this.child) return this.getStatus();
    this.stopping = false;
    clearTimeout(this.restartTimer);
    if (!(await this.install())) return this.getStatus();
    await this.installGpu().catch((error: unknown) => this.log(`GPU setup skipped: ${error instanceof Error ? error.message : error}`));
    if (this.stopping) return this.getStatus();

    this.set("starting", "Starting (the first start downloads the speech models)...");
    const args = [
      path.join(this.options.satelliteDir, "satellite.py"),
      "--core-url", this.options.coreUrl,
      "--name", os.hostname(),
      "--models-dir", this.options.modelsDir ? path.resolve(this.options.modelsDir) : path.join(this.home, "models"),
      "--download-models",
      ...splitArgs(this.options.extraArgs ?? "")
    ];
    const asr = this.options.asr?.();
    if (asr && !args.includes("--asr")) args.push("--asr", asr);
    if (!args.includes("--provider")) args.push("--provider", this.options.accel?.() ?? "auto");
    // A microphone chosen in the app wins over the Windows default (and over --device in the extra arguments).
    const chosen = this.options.device?.();
    let device: number | undefined = chosen?.index;
    if (chosen?.name) {
      const now = await this.microphones().catch(() => [] as Microphone[]);
      const match = now.find((m) => m.name === chosen.name);
      if (match) device = match.index;
      else if (now.length) device = undefined; // Unplugged: the Windows default, rather than whatever took its number.
    }
    if (device !== null && device !== undefined) {
      const at = args.indexOf("--device");
      if (at >= 0) args.splice(at, 2);
      args.push("--device", String(device));
    }
    const child = spawn(this.venvPython, args, {
      cwd: this.options.satelliteDir,
      windowsHide: true,
      env: { ...process.env, PYTHONUNBUFFERED: "1", JARVIS_API_TOKEN: this.token, JARVIS_CORE_URL: this.options.coreUrl }
    });
    this.child = child;
    const startedAt = Date.now();
    this.status = { ...this.status, pid: child.pid ?? null, since: new Date().toISOString() };
    const lines = (chunk: Buffer) => chunk.toString().split(/\r?\n/).filter(Boolean).forEach((line) => this.log(line));
    child.stdout?.on("data", lines);
    child.stderr?.on("data", lines);
    child.on("exit", (code) => {
      if (this.child !== child) return;
      this.child = undefined;
      this.status.pid = null;
      if (this.stopping) {
        this.set("off", "Stopped");
        return;
      }
      // Retrying cannot help a full disk, and each try would download again.
      const full = this.status.log.slice(-15).find((l) => /Not enough disk space|No space left on device/i.test(l));
      if (full) {
        this.set("error", /Not enough/.test(full) ? full : "The disk is full. Free some space or set VOICE_SATELLITE_MODELS_DIR to another drive, then press Start.");
        return;
      }
      const quick = Date.now() - startedAt < 60_000;
      this.quickFailures = quick ? this.quickFailures + 1 : 0;
      if (this.quickFailures >= 5) {
        const last = this.status.log.slice(-3).join(" | ");
        this.set("error", `The satellite keeps stopping (exit ${code}). ${last}`);
        return;
      }
      const wait = Math.min(60, 2 ** this.quickFailures * 2);
      this.status.restarts += 1;
      this.set("restarting", `Stopped (exit ${code}); restarting in ${wait} s`);
      this.restartTimer = setTimeout(() => void this.start(), wait * 1000);
    });
    child.on("error", (error) => {
      this.log(`Could not start: ${error.message}`);
      // No exit event follows a failed spawn.
      if (this.child === child && child.pid === undefined) {
        this.child = undefined;
        this.set("error", `Could not start the satellite: ${error.message}`);
      }
    });
    return this.getStatus();
  }

  stop(): SatelliteStatus {
    this.stopping = true;
    clearTimeout(this.restartTimer);
    const child = this.child;
    if (child?.pid && process.platform === "win32") {
      // The venv's python.exe is a launcher that starts the real interpreter: end both.
      spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true }).on("error", () => child.kill());
    } else {
      child?.kill();
    }
    if (!child) this.set("off", "Stopped");
    return this.getStatus();
  }

  async restart(): Promise<SatelliteStatus> {
    const child = this.child;
    this.stop();
    if (child) await new Promise((resolve) => child.once("exit", resolve));
    this.quickFailures = 0;
    return this.start();
  }
}
