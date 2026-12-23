import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

/**
 * One long-running PowerShell process that sees and drives the Windows desktop:
 * screenshots, OCR, the UI Automation tree, the mouse, and the keyboard as
 * hardware scan codes (which games read, unlike virtual keys). Compiling the
 * helper once keeps each action fast enough for game controls.
 */

const CSHARP = String.raw`
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class JarvisDesk {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  public static void Init() { SetProcessDPIAware(); }
  public static int[] Bounds() { return new int[] { GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79) }; }
  // Captures the whole desktop (every monitor), scaled down to maxWidth, as JPEG.
  public static double Capture(string path, int maxWidth, bool primary, out int x, out int y, out int w, out int h) {
    int[] b = Bounds(); x = b[0]; y = b[1]; w = b[2]; h = b[3];
    if (primary) { x = 0; y = 0; w = GetSystemMetrics(0); h = GetSystemMetrics(1); }
    using (var full = new Bitmap(w, h)) {
      using (var g = Graphics.FromImage(full)) g.CopyFromScreen(x, y, 0, 0, full.Size);
      double scale = w > maxWidth ? (double)maxWidth / w : 1.0;
      int sw = (int)Math.Round(w * scale), sh = (int)Math.Round(h * scale);
      using (var small = new Bitmap(sw, sh)) {
        using (var g = Graphics.FromImage(small)) { g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic; g.DrawImage(full, 0, 0, sw, sh); }
        var codec = Array.Find(ImageCodecInfo.GetImageEncoders(), c => c.MimeType == "image/jpeg");
        var args = new EncoderParameters(1); args.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
        small.Save(path, codec, args);
      }
      return scale;
    }
  }
  static void Mouse(uint flags, uint data) {
    var i = new INPUT[1]; i[0].type = 0; i[0].u.mi.flags = flags; i[0].u.mi.data = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Move(int x, int y) { SetCursorPos(x, y); }
  public static void Click(int x, int y, string button, int count) {
    SetCursorPos(x, y); System.Threading.Thread.Sleep(40);
    uint down = 2, up = 4; if (button == "right") { down = 8; up = 16; } else if (button == "middle") { down = 32; up = 64; }
    for (int n = 0; n < count; n++) { Mouse(down, 0); System.Threading.Thread.Sleep(30); Mouse(up, 0); System.Threading.Thread.Sleep(60); }
  }
  public static void Scroll(int notches) { Mouse(0x0800, (uint)(notches * 120)); }
  public static void MouseButton(string button, bool isDown) {
    uint f = button == "right" ? (isDown ? 8u : 16u) : button == "middle" ? (isDown ? 32u : 64u) : (isDown ? 2u : 4u);
    Mouse(f, 0);
  }
  // A key by hardware scan code; extended keys (arrows, right Alt...) carry 0xE0.
  public static void Key(ushort scan, bool extended, bool isDown) {
    var i = new INPUT[1]; i[0].type = 1; i[0].u.ki.scan = scan;
    i[0].u.ki.flags = 0x0008u | (extended ? 0x0001u : 0u) | (isDown ? 0u : 0x0002u);
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Type(string text) {
    foreach (char c in text) {
      var i = new INPUT[2];
      i[0].type = 1; i[0].u.ki.scan = c; i[0].u.ki.flags = 0x0004;
      i[1].type = 1; i[1].u.ki.scan = c; i[1].u.ki.flags = 0x0004 | 0x0002;
      SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
      System.Threading.Thread.Sleep(8);
    }
  }
  public static string Foreground(out uint pid) {
    var h = GetForegroundWindow(); var s = new StringBuilder(512); GetWindowText(h, s, 512);
    GetWindowThreadProcessId(h, out pid); return s.ToString();
  }
}
`;

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition $env:JARVIS_DESK_CS
[JarvisDesk]::Init()
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ("IAsyncOperation" + [char]96 + "1") })[0]
function Await-WinRt($op, $type) { $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait() | Out-Null; $t.Result }
$script:elements = @()
$interesting = @('Button','Edit','Hyperlink','MenuItem','ListItem','TabItem','CheckBox','ComboBox','RadioButton','TreeItem','Document','SplitButton','Text','DataItem')
function Get-Elements($max) {
  $root = $null
  $fgPid = [uint32]0
  $title = [JarvisDesk]::Foreground([ref]$fgPid)
  $fg = Get-Process -Id ([int]$fgPid) -ErrorAction SilentlyContinue
  if ($fg -and $fg.MainWindowHandle -ne 0) { $root = [System.Windows.Automation.AutomationElement]::FromHandle($fg.MainWindowHandle) }
  if (-not $root) { $root = [System.Windows.Automation.AutomationElement]::RootElement }
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $list = @(); $script:elements = @()
  foreach ($e in $all) {
    if ($list.Count -ge $max) { break }
    try {
      $c = $e.Current
      $type = $c.ControlType.ProgrammaticName -replace '^ControlType\.', ''
      if ($interesting -notcontains $type) { continue }
      if ($c.IsOffscreen) { continue }
      $r = $c.BoundingRectangle
      if ($r.Width -le 1 -or $r.Height -le 1 -or [double]::IsInfinity($r.Width)) { continue }
      $name = [string]$c.Name
      if ($type -eq 'Text' -and $name.Length -lt 2) { continue }
      $value = ''
      try { $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $value = [string]$vp.Current.Value } catch {}
      $script:elements += $e
      $list += @{ i = $script:elements.Count - 1; type = $type; name = $name.Substring(0, [Math]::Min(120, $name.Length)); value = $value.Substring(0, [Math]::Min(120, $value.Length)); x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2); w = [int]$r.Width; h = [int]$r.Height; enabled = [bool]$c.IsEnabled }
    } catch {}
  }
  return @{ window = $title; pid = [int]$fgPid; elements = $list }
}
function Invoke-Element($index, $text) {
  $e = $script:elements[$index]
  if (-not $e) { throw "No element $index; list the elements again" }
  if ($null -ne $text) {
    try { $e.SetFocus() } catch {}
    $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); $vp.SetValue($text); return @{ done = 'set' }
  }
  try { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return @{ done = 'invoke' } } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); return @{ done = 'select' } } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern).Toggle(); return @{ done = 'toggle' } } catch {}
  try { $e.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand(); return @{ done = 'expand' } } catch {}
  $r = $e.Current.BoundingRectangle; [JarvisDesk]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2), 'left', 1); return @{ done = 'click' }
}
function Read-Ocr($path) {
  [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null
  [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime] | Out-Null
  $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $engine) { throw 'Windows OCR has no language installed' }
  $result = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $lines = @()
  foreach ($line in $result.Lines) {
    $xs = @(); $ys = @(); $x2 = @(); $y2 = @()
    foreach ($w in $line.Words) { $r = $w.BoundingRect; $xs += $r.X; $ys += $r.Y; $x2 += $r.X + $r.Width; $y2 += $r.Y + $r.Height }
    $lines += @{ text = $line.Text; x = [int](($xs | Measure-Object -Minimum).Minimum); y = [int](($ys | Measure-Object -Minimum).Minimum); x2 = [int](($x2 | Measure-Object -Maximum).Maximum); y2 = [int](($y2 | Measure-Object -Maximum).Maximum) }
  }
  try { $stream.Dispose() } catch {}
  return @{ lines = $lines }
}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $id = 0
  try {
    $m = $line | ConvertFrom-Json
    $id = $m.id
    $out = switch ($m.cmd) {
      'ping' { @{ pong = $true } }
      'bounds' { $b = [JarvisDesk]::Bounds(); @{ x = $b[0]; y = $b[1]; width = $b[2]; height = $b[3] } }
      'capture' { [int]$x = 0; [int]$y = 0; [int]$w = 0; [int]$h = 0; $s = [JarvisDesk]::Capture([string]$m.path, [int]$m.maxWidth, [bool]$m.primary, [ref]$x, [ref]$y, [ref]$w, [ref]$h); @{ path = $m.path; scale = $s; x = $x; y = $y; width = $w; height = $h } }
      'click' { [JarvisDesk]::Click([int]$m.x, [int]$m.y, [string]$m.button, [int]$m.count); @{ done = $true } }
      'move' { [JarvisDesk]::Move([int]$m.x, [int]$m.y); @{ done = $true } }
      'button' { [JarvisDesk]::MouseButton([string]$m.button, [bool]$m.down); @{ done = $true } }
      'scroll' { [JarvisDesk]::Scroll([int]$m.notches); @{ done = $true } }
      'key' { [JarvisDesk]::Key([uint16]$m.scan, [bool]$m.extended, [bool]$m.down); @{ done = $true } }
      'type' { [JarvisDesk]::Type([string]$m.text); @{ done = $true } }
      'foreground' { $p = [uint32]0; $t = [JarvisDesk]::Foreground([ref]$p); $name = ''; $exe = ''; try { $proc = Get-Process -Id ([int]$p); $name = $proc.ProcessName; $exe = [string]$proc.Path } catch {}; @{ title = $t; pid = [int]$p; process = $name; path = $exe } }
      'elements' { Get-Elements ([int]$m.max) }
      'invoke' { Invoke-Element ([int]$m.index) $m.text }
      'ocr' { Read-Ocr ([string]$m.path) }
      default { throw "Unknown command $($m.cmd)" }
    }
    @{ id = $id; ok = $true; result = $out } | ConvertTo-Json -Compress -Depth 6
  } catch {
    @{ id = $id; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress -Depth 3
  }
}
`;

interface Pending {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export class WinDesktop {
  private child?: ChildProcessWithoutNullStreams;
  private starting?: Promise<void>;
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private queue: Promise<unknown> = Promise.resolve();

  get supported() {
    return process.platform === "win32";
  }

  private start(): Promise<void> {
    if (this.child) return Promise.resolve();
    if (this.starting) return this.starting;
    this.starting = new Promise<void>((resolve, reject) => {
      // The script runs from a file, so stdin carries only commands.
      const file = path.join(os.tmpdir(), `jarvis-desk-${createHash("sha256").update(SCRIPT + CSHARP).digest("hex").slice(0, 12)}.ps1`);
      if (!fs.existsSync(file)) fs.writeFileSync(file, "\ufeff" + SCRIPT, "utf8");
      const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file], {
        windowsHide: true,
        env: { ...process.env, JARVIS_DESK_CS: CSHARP }
      });
      const lines = createInterface({ input: child.stdout });
      lines.on("line", (line) => {
        const text = line.trim();
        if (!text.startsWith("{")) return;
        let message: { id: number; ok: boolean; result?: unknown; error?: string };
        try {
          message = JSON.parse(text);
        } catch {
          return;
        }
        const waiting = this.pending.get(message.id);
        if (!waiting) return;
        this.pending.delete(message.id);
        clearTimeout(waiting.timer);
        if (message.ok) waiting.resolve(message.result);
        else waiting.reject(new Error(message.error ?? "Desktop helper failed"));
      });
      let errors = "";
      child.stderr.on("data", (chunk) => {
        errors = (errors + chunk.toString()).slice(-2000);
      });
      child.on("exit", () => {
        this.child = undefined;
        this.starting = undefined;
        for (const [id, waiting] of this.pending) {
          clearTimeout(waiting.timer);
          waiting.reject(new Error(`Desktop helper stopped${errors ? `: ${errors.trim().split("\n").at(-1)}` : ""}`));
          this.pending.delete(id);
        }
      });
      this.child = child;
      // The first answer proves the C# compiled and the loop is running.
      this.send({ cmd: "ping" }, 30_000).then(() => resolve(), (error) => {
        child.kill();
        reject(error);
      });
    });
    return this.starting;
  }

  private send(message: Record<string, unknown>, timeout = 20_000): Promise<any> {
    const child = this.child;
    if (!child) return Promise.reject(new Error("Desktop helper is not running"));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Desktop helper timed out on ${message.cmd}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ ...message, id }) + "\n");
    });
  }

  /** Commands run one at a time, in order. */
  call<T = any>(cmd: string, args: Record<string, unknown> = {}, timeout?: number): Promise<T> {
    if (!this.supported) return Promise.reject(new Error("Desktop control needs Windows"));
    const run = async () => {
      await this.start();
      return this.send({ cmd, ...args }, timeout);
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result as Promise<T>;
  }

  stop() {
    this.child?.stdin.end();
    this.child?.kill();
    this.child = undefined;
  }
}

// ------------------------------------------------------------ keys

/** Scan code set 1 (US layout positions); [code, extended]. */
export const SCAN_CODES: Record<string, [number, boolean]> = {
  esc: [0x01, false], escape: [0x01, false], "1": [0x02, false], "2": [0x03, false], "3": [0x04, false], "4": [0x05, false],
  "5": [0x06, false], "6": [0x07, false], "7": [0x08, false], "8": [0x09, false], "9": [0x0a, false], "0": [0x0b, false],
  minus: [0x0c, false], "-": [0x0c, false], equals: [0x0d, false], "=": [0x0d, false], backspace: [0x0e, false], tab: [0x0f, false],
  q: [0x10, false], w: [0x11, false], e: [0x12, false], r: [0x13, false], t: [0x14, false], y: [0x15, false], u: [0x16, false],
  i: [0x17, false], o: [0x18, false], p: [0x19, false], "[": [0x1a, false], "]": [0x1b, false], enter: [0x1c, false], return: [0x1c, false],
  lctrl: [0x1d, false], ctrl: [0x1d, false], control: [0x1d, false], a: [0x1e, false], s: [0x1f, false], d: [0x20, false],
  f: [0x21, false], g: [0x22, false], h: [0x23, false], j: [0x24, false], k: [0x25, false], l: [0x26, false], ";": [0x27, false],
  "'": [0x28, false], "`": [0x29, false], lshift: [0x2a, false], shift: [0x2a, false], "\\": [0x2b, false], z: [0x2c, false],
  x: [0x2d, false], c: [0x2e, false], v: [0x2f, false], b: [0x30, false], n: [0x31, false], m: [0x32, false], ",": [0x33, false],
  ".": [0x34, false], "/": [0x35, false], rshift: [0x36, false], "numpad*": [0x37, false], lalt: [0x38, false], alt: [0x38, false],
  space: [0x39, false], capslock: [0x3a, false], f1: [0x3b, false], f2: [0x3c, false], f3: [0x3d, false], f4: [0x3e, false],
  f5: [0x3f, false], f6: [0x40, false], f7: [0x41, false], f8: [0x42, false], f9: [0x43, false], f10: [0x44, false],
  numlock: [0x45, false], scrolllock: [0x46, false], numpad7: [0x47, false], numpad8: [0x48, false], numpad9: [0x49, false],
  "numpad-": [0x4a, false], numpad4: [0x4b, false], numpad5: [0x4c, false], numpad6: [0x4d, false], "numpad+": [0x4e, false], numpadplus: [0x4e, false],
  numpad1: [0x4f, false], numpad2: [0x50, false], numpad3: [0x51, false], numpad0: [0x52, false], "numpad.": [0x53, false],
  f11: [0x57, false], f12: [0x58, false], numpadenter: [0x1c, true], rctrl: [0x1d, true], "numpad/": [0x35, true],
  ralt: [0x38, true], home: [0x47, true], up: [0x48, true], pageup: [0x49, true], pgup: [0x49, true], left: [0x4b, true],
  right: [0x4d, true], end: [0x4f, true], down: [0x50, true], pagedown: [0x51, true], pgdn: [0x51, true], insert: [0x52, true],
  ins: [0x52, true], delete: [0x53, true], del: [0x53, true], lwin: [0x5b, true], win: [0x5b, true], rwin: [0x5c, true], menu: [0x5d, true]
};

/** "lalt+n" -> its scan codes, modifiers first. Throws on unknown keys. */
export function parseChord(chord: string): Array<[number, boolean]> {
  // "numpad+" is a key, not a separator.
  const parts = chord.toLowerCase().replace(/\s+/g, "").replace(/numpad\+/g, "numpadplus").split("+").filter(Boolean);
  if (!parts.length) throw new Error("Empty key");
  return parts.map((part) => {
    const code = SCAN_CODES[part];
    if (!code) throw new Error(`Unknown key "${part}"`);
    return code;
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Presses a chord such as "lalt+n", held for holdMs (games need 50 ms or more to notice). */
export async function pressChord(desk: WinDesktop, chord: string, holdMs = 60) {
  const codes = parseChord(chord);
  for (const [scan, extended] of codes) {
    await desk.call("key", { scan, extended, down: true });
    await sleep(15);
  }
  await sleep(Math.max(20, Math.min(holdMs, 10_000)));
  for (const [scan, extended] of [...codes].reverse()) {
    await desk.call("key", { scan, extended, down: false });
    await sleep(10);
  }
}
