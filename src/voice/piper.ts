import { createHash } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createWriteStream, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import JSZip from "jszip";
import { config } from "../config.js";
import { offlineCache } from "../utils/offline-cache.js";
import { speedFromRate } from "./custom-tts.js";
import type { TtsProvider, TtsRequest } from "./types.js";

const execFileAsync = promisify(execFile);

export const PIPER_VOICES_URL = "https://huggingface.co/rhasspy/piper-voices/resolve/main";
export const PIPER_RELEASE = "https://github.com/rhasspy/piper/releases/download/2023.11.14-2";
/** The voice Jarvis starts with: a British male voice. */
export const DEFAULT_PIPER_VOICE = "en_GB-alan-medium";

/** The Piper program for this computer; Raspberry Pi OS 64-bit uses linux_aarch64. */
export function piperArchive(platform = process.platform, arch = process.arch): string {
  if (platform === "win32" && arch === "x64") return "piper_windows_amd64.zip";
  if (platform === "linux" && arch === "x64") return "piper_linux_x86_64.tar.gz";
  if (platform === "linux" && arch === "arm64") return "piper_linux_aarch64.tar.gz";
  if (platform === "linux" && arch === "arm") return "piper_linux_armv7l.tar.gz";
  if (platform === "darwin" && arch === "arm64") return "piper_macos_aarch64.tar.gz";
  if (platform === "darwin" && arch === "x64") return "piper_macos_x64.tar.gz";
  throw new Error(`Piper has no ready-made program for ${platform} ${arch}`);
}

export interface PiperCatalogVoice {
  key: string;
  name: string;
  language: string;
  languageName: string;
  quality: string;
  speakers: number;
  sizeMB: number;
  files: Record<string, { size_bytes: number; md5_digest: string }>;
}

export function parseCatalog(json: Record<string, any>): PiperCatalogVoice[] {
  return Object.values(json).map((voice: any) => {
    const onnx = Object.entries(voice.files ?? {}).find(([file]) => file.endsWith(".onnx"));
    return {
      key: voice.key,
      name: voice.name,
      language: voice.language?.code ?? "",
      languageName: `${voice.language?.name_english ?? ""} (${voice.language?.country_english ?? ""})`,
      quality: voice.quality,
      speakers: voice.num_speakers ?? 1,
      sizeMB: onnx ? Math.round(((onnx[1] as any).size_bytes / 1e6) * 10) / 10 : 0,
      files: voice.files ?? {}
    };
  });
}

/** Downloads and keeps Piper voices and the Piper program under data/piper. */
/** The first voice model (.onnx with its .onnx.json) in a folder. */
function firstOnnx(dir: string): string | undefined {
  try {
    const file = readdirSync(dir).filter((name) => name.endsWith(".onnx")).sort().find((name) => existsSync(path.join(dir, `${name}.json`)));
    return file ? path.join(dir, file) : undefined;
  } catch {
    return undefined;
  }
}

export class PiperManager {
  readonly dir: string;

  constructor(
    dataDir: string,
    private readonly selected: { get(): string | null; set(model: string | null): void },
    /** The local voice satellite's folders: its Python environment has Piper, and its models a Piper voice. */
    private readonly satellite?: { home: string; modelsDir?: string }
  ) {
    this.dir = path.resolve(dataDir, "piper");
  }

  get voicesDir() {
    return path.join(this.dir, "voices");
  }

  /** The voice model in use: the chosen voice, else PIPER_MODEL. */
  model(): string {
    const chosen = this.selected.get();
    if (chosen) return path.isAbsolute(chosen) ? chosen : path.join(this.voicesDir, `${chosen}.onnx`);
    if (config.piper.model) return config.piper.model;
    // Nothing chosen: a downloaded voice, else the one the voice satellite set up, so Jarvis can speak out of the box.
    return firstOnnx(this.voicesDir) ?? this.satelliteVoice() ?? "";
  }

  private satelliteVoice(): string | undefined {
    if (!this.satellite) return undefined;
    const models = this.satellite.modelsDir ? path.resolve(this.satellite.modelsDir) : path.join(this.satellite.home, "models");
    let folders: string[] = [];
    try {
      folders = readdirSync(models).filter((name) => name.startsWith("vits-piper-")).sort();
    } catch {
      return undefined;
    }
    for (const folder of folders) {
      const found = firstOnnx(path.join(models, folder));
      if (found) return found;
    }
    return undefined;
  }

  /** The Piper program: PIPER_BIN if set to a path, else one installed here, else piper on the PATH. */
  async bin(): Promise<string> {
    if (config.piper.bin && config.piper.bin !== "piper") return config.piper.bin;
    const local = path.join(this.dir, "bin", "piper", process.platform === "win32" ? "piper.exe" : "piper");
    if (await exists(local)) return local;
    if (this.satellite) {
      const venv = path.join(this.satellite.home, "venv", process.platform === "win32" ? "Scripts" : "bin", process.platform === "win32" ? "piper.exe" : "piper");
      if (await exists(venv)) return venv;
    }
    return "piper";
  }

  async catalog(language?: string): Promise<Array<Omit<PiperCatalogVoice, "files"> & { installed: boolean }>> {
    const json = await offlineCache.wrap("piper:voices.json", async () => {
      const response = await fetch(`${PIPER_VOICES_URL}/voices.json`, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`Piper voice list HTTP ${response.status}`);
      return response.json();
    });
    const installed = new Set((await this.installed()).map((voice) => voice.key));
    const wanted = language?.replace("-", "_").toLowerCase();
    return parseCatalog(json as Record<string, any>)
      .filter((voice) => !wanted || voice.language.toLowerCase() === wanted || voice.language.toLowerCase().startsWith(`${wanted}_`))
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(({ files: _files, ...voice }) => ({ ...voice, installed: installed.has(voice.key) }));
  }

  async installed() {
    const files = await fs.readdir(this.voicesDir).catch(() => [] as string[]);
    const active = path.resolve(this.model() || "");
    return files
      .filter((file) => file.endsWith(".onnx"))
      .map((file) => {
        const key = file.slice(0, -5);
        return { key, path: path.join(this.voicesDir, file), active: path.resolve(this.voicesDir, file) === active };
      });
  }

  async download(key: string) {
    if (!/^[a-z]{2,3}_[A-Z]{2}-[\w-]+$/.test(key)) throw new Error("Give a voice key such as en_GB-alan-medium (see voice.piper.voices)");
    const json = (await offlineCache.wrap("piper:voices.json", async () => (await fetch(`${PIPER_VOICES_URL}/voices.json`)).json())) as Record<string, any>;
    const voice = parseCatalog(json).find((item) => item.key === key);
    if (!voice) throw new Error(`No Piper voice called ${key}`);
    await fs.mkdir(this.voicesDir, { recursive: true });
    for (const [file, info] of Object.entries(voice.files)) {
      if (!file.endsWith(".onnx") && !file.endsWith(".onnx.json")) continue;
      const target = path.join(this.voicesDir, path.basename(file));
      if (await exists(target)) continue;
      await downloadFile(`${PIPER_VOICES_URL}/${file}`, target, info.md5_digest);
    }
    return { ok: true, key, path: path.join(this.voicesDir, `${key}.onnx`) };
  }

  use(key: string | null) {
    this.selected.set(key);
    return { ok: true, model: this.model() || null };
  }

  async remove(key: string) {
    if (this.selected.get() === key) this.selected.set(null);
    for (const suffix of [".onnx", ".onnx.json"]) await fs.rm(path.join(this.voicesDir, `${key}${suffix}`), { force: true });
    return { ok: true };
  }

  /**
   * Jarvis speaks with Piper out of the box: the first start fetches the Piper program and a
   * voice (British "Alan", about 85 MB together) when neither is here yet. Returns what it fetched.
   */
  async ensureReady(voice = DEFAULT_PIPER_VOICE): Promise<string[]> {
    const fetched: string[] = [];
    if ((await this.bin()) === "piper" && !(await onPath("piper"))) {
      await this.installProgram();
      fetched.push("Piper program");
    }
    const model = this.model();
    if (!model || !(await exists(model))) {
      await this.download(voice);
      fetched.push(`voice ${voice}`);
    }
    return fetched;
  }

  /** Downloads the Piper program for this computer into data/piper/bin. */
  async installProgram() {
    const archive = piperArchive();
    const binDir = path.join(this.dir, "bin");
    await fs.mkdir(binDir, { recursive: true });
    const download = path.join(binDir, archive);
    await downloadFile(`${PIPER_RELEASE}/${archive}`, download);
    try {
      if (archive.endsWith(".zip")) {
        const zip = await JSZip.loadAsync(await fs.readFile(download));
        for (const entry of Object.values(zip.files)) {
          const target = path.resolve(binDir, entry.name);
          if (!target.startsWith(binDir + path.sep)) continue;
          if (entry.dir) await fs.mkdir(target, { recursive: true });
          else {
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, await entry.async("nodebuffer"));
          }
        }
      } else {
        await execFileAsync("tar", ["-xzf", download, "-C", binDir]);
        await fs.chmod(path.join(binDir, "piper", "piper"), 0o755).catch(() => {});
      }
    } finally {
      await fs.rm(download, { force: true });
    }
    return { ok: true, program: await this.bin() };
  }
}

/**
 * Newer Piper voice files list some sounds as several letters ("aɪ"), which the 2023 Piper
 * program rejects ("is not a single codepoint"). Writes model.onnx.legacy.json without those
 * entries (they are not needed for speech) and returns its path, or null when the file is fine.
 */
export async function legacyConfig(model: string): Promise<string | null> {
  const source = `${model}.json`;
  const target = `${model}.legacy.json`;
  try {
    const [from, to] = await Promise.all([fs.stat(source), fs.stat(target).catch(() => null)]);
    if (to && to.mtimeMs >= from.mtimeMs) return target;
    const json = JSON.parse(await fs.readFile(source, "utf8"));
    const map = json.phoneme_id_map as Record<string, number[]> | undefined;
    if (!map || Object.keys(map).every((key) => Array.from(key).length === 1)) return null;
    json.phoneme_id_map = Object.fromEntries(Object.entries(map).filter(([key]) => Array.from(key).length === 1));
    await fs.writeFile(target, JSON.stringify(json));
    return target;
  } catch {
    return null;
  }
}

/** Whether a program runs from the PATH. */
async function onPath(program: string) {
  return execFileAsync(program, ["--help"], { timeout: 10_000, windowsHide: true }).then(() => true, () => false);
}

async function exists(file: string) {
  return fs.access(file).then(() => true, () => false);
}

/** Downloads to a .part file, checks the MD5 when given, then moves it into place. */
export async function downloadFile(url: string, target: string, md5?: string) {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status} for ${url}`);
  const part = `${target}.part`;
  const hash = createHash("md5");
  const body = Readable.fromWeb(response.body as any);
  body.on("data", (chunk) => hash.update(chunk));
  await pipeline(body, createWriteStream(part));
  if (md5 && hash.digest("hex") !== md5) {
    await fs.rm(part, { force: true });
    throw new Error(`The download of ${path.basename(target)} was corrupt; try again`);
  }
  await fs.rename(part, target);
}

export class PiperTtsProvider implements TtsProvider {
  readonly id = "piper";

  constructor(private readonly manager?: PiperManager) {}

  private model() {
    return this.manager?.model() ?? config.piper.model;
  }

  async available(): Promise<boolean> {
    const model = this.model();
    if (!model) return false;
    return exists(model);
  }

  async synthesize(request: TtsRequest): Promise<{ outputPath: string }> {
    if (!(await this.available())) throw new Error("No Piper voice is set up. Download one with voice.piper.download, or set PIPER_MODEL.");
    await fs.mkdir(path.dirname(path.resolve(request.outputPath)), { recursive: true });
    const bin = (await this.manager?.bin()) ?? config.piper.bin;
    // Piper's length scale is the inverse of speed: 0.8 is faster.
    const lengthScale = (1 / speedFromRate(request.rate)).toFixed(2);
    const args = ["--model", this.model(), "--output_file", request.outputPath, "--length_scale", lengthScale];
    // The Piper program Jarvis downloads (2023) cannot read newer voice files; give it a copy it can.
    if (this.manager && path.resolve(bin).startsWith(path.resolve(this.manager.dir) + path.sep)) {
      const compatible = await legacyConfig(this.model());
      if (compatible) args.push("--config", compatible);
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(bin, args, { shell: false, windowsHide: true });
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
      child.on("error", (error: NodeJS.ErrnoException) =>
        reject(error.code === "ENOENT" ? new Error("The Piper program was not found. Install it with voice.piper.install, or set PIPER_BIN.") : error)
      );
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.slice(-500) || `Piper exited with ${code}`))));
      child.stdin.end(request.text);
    });
    return { outputPath: request.outputPath };
  }
}
