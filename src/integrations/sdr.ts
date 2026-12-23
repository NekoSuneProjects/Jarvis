import { spawn, type ChildProcess } from "node:child_process";
import { normaliseAtcFrequency } from "./world-intel.js";

/**
 * Listens to airband (VHF AM) ATC with a local RTL-SDR or HackRF One and plays it
 * through the speakers.
 *
 * RTL-SDR uses rtl_fm (rtl-sdr tools). HackRF uses rx_fm from rx_tools, through
 * SoapySDR, tuned off-centre so the HackRF's DC spike is not on the channel.
 * Audio goes to ffplay (FFmpeg) or, failing that, play (SoX).
 */

export type SdrDevice = "rtlsdr" | "hackrf";

export interface SdrStatus {
  listening: boolean;
  device: SdrDevice | null;
  frequencyMhz: number | null;
  label: string | null;
  since: string | null;
  tools: Record<string, boolean>;
}

const AUDIO_RATE = 16000;

async function onPath(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = spawn(process.platform === "win32" ? "where" : "which", [command], { stdio: "ignore", windowsHide: true });
    probe.on("error", () => resolve(false));
    probe.on("exit", (code) => resolve(code === 0));
  });
}

/** The receiver command for a channel. Exported for tests. */
export function receiverCommand(
  device: SdrDevice,
  frequencyMhz: number,
  options: { squelch?: number; gain?: number; ppm?: number; spacingKhz?: 25 | 8.33 } = {}
): { command: string; args: string[] } {
  // A narrower filter for 8.33 kHz channels keeps the neighbours out.
  const sampleRate = options.spacingKhz === 8.33 ? 8000 : 12000;
  const common = [
    "-M", "am",
    "-s", String(sampleRate),
    "-r", String(AUDIO_RATE),
    "-l", String(options.squelch ?? 0),
    ...(options.gain === undefined ? [] : ["-g", String(options.gain)]),
    ...(options.ppm ? ["-p", String(options.ppm)] : [])
  ];
  if (device === "rtlsdr") {
    return { command: "rtl_fm", args: ["-f", `${frequencyMhz}M`, ...common, "-"] };
  }
  // rx_fm's -F 9 is a better low-pass; -E offset tunes off the DC spike.
  return { command: "rx_fm", args: ["-d", "driver=hackrf", "-f", `${frequencyMhz}M`, "-E", "offset", ...common, "-F", "9", "-"] };
}

export function playerCommand(player: "ffplay" | "play"): { command: string; args: string[] } {
  return player === "ffplay"
    ? { command: "ffplay", args: ["-nodisp", "-loglevel", "quiet", "-f", "s16le", "-ar", String(AUDIO_RATE), "-ch_layout", "mono", "-i", "-"] }
    : { command: "play", args: ["-q", "-t", "raw", "-r", String(AUDIO_RATE), "-e", "signed", "-b", "16", "-c", "1", "-"] };
}

export class AtcReceiver {
  private receiver?: ChildProcess;
  private player?: ChildProcess;
  private state: Omit<SdrStatus, "tools"> = { listening: false, device: null, frequencyMhz: null, label: null, since: null };

  async tools(): Promise<Record<string, boolean>> {
    const names = ["rtl_fm", "rx_fm", "ffplay", "play"];
    const found = await Promise.all(names.map(onPath));
    return Object.fromEntries(names.map((name, i) => [name, found[i]]));
  }

  async status(): Promise<SdrStatus> {
    return { ...this.state, tools: await this.tools() };
  }

  async listen(input: {
    frequency: number | string;
    device?: SdrDevice;
    squelch?: number;
    gain?: number;
    ppm?: number;
    label?: string;
  }): Promise<SdrStatus> {
    const frequencyMhz = normaliseAtcFrequency(input.frequency);
    const tools = await this.tools();
    const device: SdrDevice = input.device ?? (tools.rtl_fm ? "rtlsdr" : "hackrf");
    const receiverTool = device === "rtlsdr" ? "rtl_fm" : "rx_fm";
    if (!tools[receiverTool]) {
      throw new Error(
        device === "rtlsdr"
          ? "rtl_fm was not found. Install the rtl-sdr tools (and the Zadig WinUSB driver on Windows)."
          : "rx_fm was not found. Install SoapySDR, the HackRF Soapy module and rx_tools."
      );
    }
    const player = tools.ffplay ? "ffplay" : tools.play ? "play" : undefined;
    if (!player) throw new Error("No audio player found: install FFmpeg (ffplay) or SoX (play).");

    this.stop();
    // A digit after the first two decimals means an 8.33 kHz channel (such as 132.355).
    const decimals = String(frequencyMhz).split(".")[1] ?? "";
    const spacingKhz = decimals.length === 3 && !["00", "25", "50", "75"].includes(decimals.slice(1)) ? 8.33 : 25;
    const rx = receiverCommand(device, frequencyMhz, { squelch: input.squelch ?? 20, gain: input.gain, ppm: input.ppm, spacingKhz });
    const out = playerCommand(player);
    const receiver = spawn(rx.command, rx.args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const audio = spawn(out.command, out.args, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    receiver.stdout!.pipe(audio.stdin!);
    audio.stdin!.on("error", () => undefined);
    const ended = () => {
      if (this.receiver === receiver) this.stop();
    };
    receiver.on("exit", ended);
    receiver.on("error", ended);
    audio.on("exit", ended);
    audio.on("error", ended);
    this.receiver = receiver;
    this.player = audio;
    this.state = { listening: true, device, frequencyMhz, label: input.label ?? null, since: new Date().toISOString() };
    return { ...this.state, tools };
  }

  stop(): boolean {
    const was = this.state.listening;
    const receiver = this.receiver;
    const player = this.player;
    this.receiver = undefined;
    this.player = undefined;
    receiver?.kill();
    player?.kill();
    this.state = { listening: false, device: null, frequencyMhz: null, label: null, since: null };
    return was;
  }
}
