import { spawn, type ChildProcess } from "node:child_process";
import readline from "node:readline";

// A notification-area icon drawn by PowerShell with Windows Forms. Clicks are
// written to stdout as single words. The icon removes itself when the Core exits.
const TRAY_SCRIPT = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = New-Object System.Windows.Forms.NotifyIcon
if ($env:JARVIS_TRAY_ICON -and (Test-Path -LiteralPath $env:JARVIS_TRAY_ICON)) {
  $icon.Icon = New-Object System.Drawing.Icon($env:JARVIS_TRAY_ICON)
} else {
  $icon.Icon = [System.Drawing.SystemIcons]::Application
}
$title = $env:JARVIS_TRAY_TITLE
if ($title.Length -gt 63) { $title = $title.Substring(0, 63) }
$icon.Text = $title
$menu = New-Object System.Windows.Forms.ContextMenuStrip
function Add-Command([string]$label, [string]$word) {
  $item = $menu.Items.Add($label)
  $item.add_Click({ [Console]::Out.WriteLine($word); [Console]::Out.Flush() }.GetNewClosure())
}
$status = $menu.Items.Add($title)
$status.Enabled = $false
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
if ($env:JARVIS_TRAY_CAN_OPEN -eq '1') { Add-Command 'Open Jarvis' 'open' }
Add-Command 'Restart Jarvis' 'restart'
$quit = $menu.Items.Add('Quit Jarvis')
$quit.add_Click({
  [Console]::Out.WriteLine('quit'); [Console]::Out.Flush()
  $icon.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})
$icon.ContextMenuStrip = $menu
$icon.add_DoubleClick({ [Console]::Out.WriteLine('open'); [Console]::Out.Flush() })
$icon.Visible = $true
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.add_Tick({
  if (-not (Get-Process -Id ([int]$env:JARVIS_PARENT_PID) -ErrorAction SilentlyContinue)) {
    $icon.Visible = $false
    [System.Windows.Forms.Application]::Exit()
  }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
$icon.Dispose()
`;

export interface TrayOptions {
  title: string;
  iconPath?: string;
  onOpen?: () => void;
  onRestart: () => void;
  onQuit: () => void;
}

export interface Tray {
  stop(): void;
}

export function startTray(options: TrayOptions): Tray {
  if (process.platform !== "win32")
    throw new Error("The tray icon needs Windows");
  const child: ChildProcess = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Sta",
      "-WindowStyle",
      "Hidden",
      "-Command",
      TRAY_SCRIPT,
    ],
    {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        JARVIS_TRAY_TITLE: options.title,
        JARVIS_TRAY_ICON: options.iconPath ?? "",
        JARVIS_TRAY_CAN_OPEN: options.onOpen ? "1" : "0",
        JARVIS_PARENT_PID: String(process.pid),
      },
    },
  );
  child.on("error", (error) =>
    console.warn(`Tray icon failed: ${error.message}`),
  );
  child.stderr?.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.warn(`Tray icon: ${text}`);
  });
  readline.createInterface({ input: child.stdout! }).on("line", (line) => {
    const word = line.trim();
    if (word === "open") options.onOpen?.();
    else if (word === "restart") options.onRestart();
    else if (word === "quit") options.onQuit();
  });
  return {
    stop() {
      if (child.exitCode === null) child.kill();
    },
  };
}
