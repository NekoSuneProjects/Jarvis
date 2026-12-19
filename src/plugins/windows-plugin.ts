import { z } from "zod";
import { runProcess } from "../utils/process.js";
import {
  audioSessions,
  getVolume,
  setAppAudio,
  setVolume,
} from "../windows/audio.js";
import { powershell, powershellJson } from "../windows/powershell.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const RUN_KEY = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE = "NekoSune Jarvis";
const TASK_FOLDER = "\\Jarvis\\";

const quotePs = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** The command Windows runs at sign-in: a hidden PowerShell that starts the Core in its own folder. */
export function startupCommand(
  cwd: string,
  execPath: string,
  args: string[],
): string {
  const run = [execPath, ...args].map(quotePs).join(" ");
  return `powershell.exe -NoProfile -WindowStyle Hidden -Command "Set-Location -LiteralPath ${quotePs(cwd)}; & ${run}"`;
}

// netsh output

export function parseNetworks(text: string) {
  return text
    .split(/^SSID \d+ : /m)
    .slice(1)
    .map((block) => {
      const [ssid = ""] = block.split(/\r?\n/);
      const signals = [...block.matchAll(/Signal\s*:\s*(\d+)%/g)].map((match) =>
        Number(match[1]),
      );
      return {
        ssid: ssid.trim() || "(hidden network)",
        authentication:
          block.match(/Authentication\s*:\s*(.+)/)?.[1]?.trim() ?? null,
        signal: signals.length ? Math.max(...signals) : null,
        channel: block.match(/Channel\s*:\s*(\d+)/)?.[1]
          ? Number(block.match(/Channel\s*:\s*(\d+)/)![1])
          : null,
        accessPoints: signals.length,
      };
    })
    .sort((a, b) => (b.signal ?? 0) - (a.signal ?? 0));
}

export function parseKeyValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:]+?)\s+:\s(.*)$/);
    if (match) out[match[1].trim().toLowerCase()] ??= match[2].trim();
  }
  return out;
}

async function netsh(args: string[]) {
  const result = await runProcess("netsh", ["wlan", ...args], {
    timeoutMs: 20000,
  });
  if (result.code !== 0)
    throw new Error((result.stdout + result.stderr).trim() || "netsh failed");
  return result.stdout;
}

// Windows radios (Bluetooth / Wi-Fi) through the WinRT Radio API.
const RADIO_SCRIPT =
  String.raw`
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` +
  "`" +
  String.raw`1' })[0]
function Await($operation, [Type]$type) { $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation)); $task.Wait(-1) | Out-Null; $task.Result }
[Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioAccessStatus, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
[Windows.Devices.Radios.RadioState, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
Await ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$matching = @($radios | Where-Object { $_.Kind.ToString() -eq $env:JARVIS_RADIO })
if (-not $matching.Count) { throw "No $($env:JARVIS_RADIO) radio found" }
foreach ($radio in $matching) {
  if ($env:JARVIS_RADIO_STATE) {
    $result = Await ($radio.SetStateAsync([Windows.Devices.Radios.RadioState]$env:JARVIS_RADIO_STATE)) ([Windows.Devices.Radios.RadioAccessStatus])
    if ($result.ToString() -ne 'Allowed') { throw "Windows refused to change the radio: $result" }
  }
}
@($radios | Where-Object { $_.Kind.ToString() -eq $env:JARVIS_RADIO } | ForEach-Object { [pscustomobject]@{ name = $_.Name; kind = $_.Kind.ToString(); state = $_.State.ToString() } }) | ConvertTo-Json -Compress
`;

async function radio(kind: "Bluetooth" | "WiFi", on?: boolean) {
  const out = await powershell(RADIO_SCRIPT, {
    env: {
      JARVIS_RADIO: kind,
      JARVIS_RADIO_STATE: on === undefined ? "" : on ? "On" : "Off",
    },
  });
  const parsed = out ? JSON.parse(out) : [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

// Window placement through user32. DPI-aware so coordinates are real pixels.
const WINDOW_CS = String.raw`
using System;
using System.Runtime.InteropServices;
public struct JarvisRect { public int Left; public int Top; public int Right; public int Bottom; }
public static class JarvisWindow {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out JarvisRect rect);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
`;
const WINDOW_PRELUDE = String.raw`
Add-Type -TypeDefinition $env:JARVIS_WINDOW_CS
Add-Type -AssemblyName System.Windows.Forms
[void][JarvisWindow]::SetProcessDPIAware()
function Find-JarvisWindow {
  $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like ('*' + [WildcardPattern]::Escape($env:JARVIS_WINDOW_TITLE) + '*') } | Select-Object -First 1
  if (-not $p) { throw "No window title contains '$($env:JARVIS_WINDOW_TITLE)'" }
  $p
}
`;

export function createWindowsPlugin(): JarvisPlugin {
  const onWindows = process.platform === "win32";
  return {
    id: "windows-system",
    name: "Windows",
    version: "0.1.0",
    description:
      "Windows volume and per-app audio, services, Task Scheduler, Wi-Fi, Bluetooth, window layout and start at sign-in.",
    configured: () => onWindows,
    tools: [
      // Audio
      defineTool({
        name: "windows.volume",
        description: "Read or set the Windows speaker volume (0-100) and mute.",
        capability: "system.audio",
        input: z.object({
          volume: z.number().min(0).max(100).optional(),
          change: z
            .number()
            .min(-100)
            .max(100)
            .optional()
            .describe("Raise or lower by this much"),
          muted: z.boolean().optional(),
        }),
        async execute(value) {
          if (
            value.volume === undefined &&
            value.change === undefined &&
            value.muted === undefined
          )
            return getVolume();
          const volume =
            value.change !== undefined
              ? (await getVolume()).volume + value.change
              : value.volume;
          return setVolume({ volume, muted: value.muted });
        },
      }),
      defineTool({
        name: "windows.audio.apps",
        description:
          "List apps playing or able to play sound, with their own volume and mute (Windows volume mixer).",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          return audioSessions();
        },
      }),
      defineTool({
        name: "windows.audio.app",
        description:
          "Set one app's volume or mute in the Windows volume mixer, such as Spotify or Discord.",
        capability: "system.audio",
        input: z.object({
          app: z
            .string()
            .min(1)
            .describe("Process name such as spotify, or a pid"),
          volume: z.number().min(0).max(100).optional(),
          muted: z.boolean().optional(),
        }),
        async execute(value) {
          if (value.volume === undefined && value.muted === undefined)
            throw new Error("Give a volume or muted");
          return setAppAudio(value.app, value);
        },
      }),

      // Services
      defineTool({
        name: "windows.services.list",
        description: "List Windows services and whether they are running.",
        capability: "system.read",
        input: z.object({
          query: z.string().optional(),
          status: z.enum(["running", "stopped", "all"]).default("all"),
          limit: z.number().int().min(1).max(500).default(100),
        }),
        async execute(value) {
          const rows = await powershellJson<{
            name: string;
            displayName: string;
            status: string;
            startType: string;
          }>(
            "Get-Service | Select-Object @{n='name';e={$_.Name}}, @{n='displayName';e={$_.DisplayName}}, @{n='status';e={$_.Status.ToString()}}, @{n='startType';e={$_.StartType.ToString()}}",
          );
          const query = value.query?.toLowerCase();
          return rows
            .filter(
              (row) =>
                !query ||
                row.name.toLowerCase().includes(query) ||
                row.displayName.toLowerCase().includes(query),
            )
            .filter(
              (row) =>
                value.status === "all" ||
                row.status.toLowerCase() === value.status,
            )
            .slice(0, value.limit);
        },
      }),
      defineTool({
        name: "windows.service.control",
        description:
          "Start, stop or restart a Windows service. Usually needs Jarvis to run as administrator.",
        capability: "system.services",
        input: z.object({
          name: z.string().min(1),
          action: z.enum(["start", "stop", "restart"]),
        }),
        async execute(value) {
          const verb = {
            start: "Start-Service",
            stop: "Stop-Service",
            restart: "Restart-Service",
          }[value.action];
          const [row] = await powershellJson<{ name: string; status: string }>(
            `${verb} -Name $env:JARVIS_SERVICE; Get-Service -Name $env:JARVIS_SERVICE | Select-Object @{n='name';e={$_.Name}}, @{n='status';e={$_.Status.ToString()}}`,
            { env: { JARVIS_SERVICE: value.name }, timeoutMs: 60000 },
          );
          return row;
        },
      }),

      // Task Scheduler
      defineTool({
        name: "windows.tasks",
        description:
          "List Windows Task Scheduler tasks with their state and last/next run. System tasks are hidden unless asked.",
        capability: "system.read",
        input: z.object({
          query: z.string().optional(),
          includeSystem: z.boolean().default(false),
          limit: z.number().int().min(1).max(200).default(50),
        }),
        async execute(value) {
          return powershellJson(
            String.raw`
            $tasks = Get-ScheduledTask | Where-Object { ($env:JARVIS_SYSTEM -eq '1' -or $_.TaskPath -notlike '\Microsoft\*') -and (-not $env:JARVIS_QUERY -or $_.TaskName -like ('*' + $env:JARVIS_QUERY + '*')) } | Select-Object -First ([int]$env:JARVIS_LIMIT)
            $tasks | ForEach-Object {
              $task = $_
              $info = $task | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
              [pscustomobject]@{ name = $task.TaskName; path = $task.TaskPath; state = $task.State.ToString(); lastRun = if ($info -and $info.LastRunTime.Year -gt 2000) { $info.LastRunTime.ToString('o') } else { $null }; nextRun = if ($info -and $info.NextRunTime) { $info.NextRunTime.ToString('o') } else { $null }; lastResult = if ($info) { $info.LastTaskResult } else { $null }; description = $task.Description }
            }`,
            {
              env: {
                JARVIS_SYSTEM: value.includeSystem ? "1" : "0",
                JARVIS_QUERY: value.query ?? "",
                JARVIS_LIMIT: String(value.limit),
              },
              timeoutMs: 60000,
            },
          );
        },
      }),
      defineTool({
        name: "windows.task.control",
        description: "Run, stop, enable or disable a Windows scheduled task.",
        capability: "system.tasks",
        input: z.object({
          name: z.string().min(1),
          path: z
            .string()
            .optional()
            .describe("Task folder such as \\Jarvis\\"),
          action: z.enum(["run", "stop", "enable", "disable"]),
        }),
        async execute(value) {
          const verb = {
            run: "Start-ScheduledTask",
            stop: "Stop-ScheduledTask",
            enable: "Enable-ScheduledTask",
            disable: "Disable-ScheduledTask",
          }[value.action];
          await powershell(
            `$task = Get-ScheduledTask -TaskName $env:JARVIS_TASK ${value.path ? "-TaskPath $env:JARVIS_TASK_PATH" : ""} | Select-Object -First 1; if (-not $task) { throw "No scheduled task named $env:JARVIS_TASK" }; $task | ${verb} | Out-Null`,
            {
              env: {
                JARVIS_TASK: value.name,
                JARVIS_TASK_PATH: value.path ?? "",
              },
            },
          );
          return { ok: true, task: value.name, action: value.action };
        },
      }),
      defineTool({
        name: "windows.task.create",
        description:
          "Create a scheduled task (in the \\Jarvis\\ folder) that runs a program once, daily, weekly or at sign-in.",
        capability: "system.tasks",
        input: z.object({
          name: z
            .string()
            .min(1)
            .regex(
              /^[^\\/:*?"<>|]+$/,
              'Task names cannot contain \\ / : * ? " < > |',
            ),
          program: z
            .string()
            .min(1)
            .describe("Program to run, such as notepad.exe or a full path"),
          arguments: z.string().optional(),
          schedule: z.enum(["once", "daily", "weekly", "logon"]),
          at: z
            .string()
            .optional()
            .describe(
              "Time such as 07:30, or a date and time for once, such as 2026-12-24T09:00",
            ),
          days: z
            .array(
              z.enum([
                "Monday",
                "Tuesday",
                "Wednesday",
                "Thursday",
                "Friday",
                "Saturday",
                "Sunday",
              ]),
            )
            .optional(),
        }),
        async execute(value) {
          if (value.schedule !== "logon" && !value.at)
            throw new Error(`A ${value.schedule} task needs a time`);
          if (value.schedule === "weekly" && !value.days?.length)
            throw new Error("A weekly task needs days");
          const trigger = {
            once: "New-ScheduledTaskTrigger -Once -At ([datetime]$env:JARVIS_AT)",
            daily:
              "New-ScheduledTaskTrigger -Daily -At ([datetime]$env:JARVIS_AT)",
            weekly:
              "New-ScheduledTaskTrigger -Weekly -DaysOfWeek ($env:JARVIS_DAYS -split ',') -At ([datetime]$env:JARVIS_AT)",
            logon:
              "New-ScheduledTaskTrigger -AtLogOn -User ($env:USERDOMAIN + '\\' + $env:USERNAME)",
          }[value.schedule];
          const [task] = await powershellJson(
            `$action = if ($env:JARVIS_ARGS) { New-ScheduledTaskAction -Execute $env:JARVIS_PROGRAM -Argument $env:JARVIS_ARGS } else { New-ScheduledTaskAction -Execute $env:JARVIS_PROGRAM };
             $trigger = ${trigger};
             Register-ScheduledTask -TaskName $env:JARVIS_TASK -TaskPath '${TASK_FOLDER}' -Action $action -Trigger $trigger -Description 'Created by NekoSune Jarvis' -Force |
               Select-Object @{n='name';e={$_.TaskName}}, @{n='path';e={$_.TaskPath}}, @{n='state';e={$_.State.ToString()}}`,
            {
              env: {
                JARVIS_TASK: value.name,
                JARVIS_PROGRAM: value.program,
                JARVIS_ARGS: value.arguments ?? "",
                JARVIS_AT: value.at ?? "",
                JARVIS_DAYS: (value.days ?? []).join(","),
              },
            },
          );
          return task;
        },
      }),
      defineTool({
        name: "windows.task.delete",
        description:
          "Delete a scheduled task that Jarvis created (tasks in the \\Jarvis\\ folder only).",
        capability: "system.tasks",
        input: z.object({ name: z.string().min(1) }),
        async execute(value) {
          await powershell(
            `Unregister-ScheduledTask -TaskName $env:JARVIS_TASK -TaskPath '${TASK_FOLDER}' -Confirm:$false`,
            { env: { JARVIS_TASK: value.name } },
          );
          return { ok: true };
        },
      }),

      // Wi-Fi and Bluetooth
      defineTool({
        name: "windows.wifi",
        description:
          "Wi-Fi status: the current connection, nearby networks and saved profiles.",
        capability: "system.read",
        input: z.object({
          scan: z.boolean().default(true).describe("Include nearby networks"),
        }),
        async execute(value) {
          const [interfaces, profiles, networks] = await Promise.all([
            netsh(["show", "interfaces"]),
            netsh(["show", "profiles"]),
            value.scan
              ? netsh(["show", "networks", "mode=bssid"])
              : Promise.resolve(""),
          ]);
          const current = parseKeyValues(interfaces);
          return {
            connection: {
              state: current.state ?? null,
              ssid: current.ssid ?? null,
              signal: current.signal ?? null,
              radio: current["radio type"] ?? null,
              receiveRateMbps: current["receive rate (mbps)"] ?? null,
            },
            profiles: [
              ...profiles.matchAll(/All User Profile\s*:\s*(.+)/g),
            ].map((match) => match[1].trim()),
            networks: parseNetworks(networks),
          };
        },
      }),
      defineTool({
        name: "windows.wifi.connect",
        description: "Connect to a saved Wi-Fi network, or disconnect Wi-Fi.",
        capability: "network.control",
        input: z.object({
          profile: z
            .string()
            .optional()
            .describe("Saved network name; leave out to disconnect"),
        }),
        async execute(value) {
          const output = value.profile
            ? await netsh(["connect", `name=${value.profile}`])
            : await netsh(["disconnect"]);
          return { ok: true, output: output.trim() };
        },
      }),
      defineTool({
        name: "windows.radio",
        description: "Read or switch the Bluetooth or Wi-Fi radio on or off.",
        capability: "network.control",
        input: z.object({
          radio: z.enum(["bluetooth", "wifi"]),
          on: z.boolean().optional(),
        }),
        async execute(value) {
          return radio(
            value.radio === "bluetooth" ? "Bluetooth" : "WiFi",
            value.on,
          );
        },
      }),
      defineTool({
        name: "windows.bluetooth.devices",
        description:
          "List paired Bluetooth devices and their Windows status (OK means ready to use).",
        capability: "system.read",
        input: z.object({}),
        async execute() {
          const rows = await powershellJson<{
            name: string;
            status: string;
            id: string;
          }>(
            "Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -and $_.InstanceId -like 'BTH*\\DEV_*' -and $_.InstanceId -notlike 'BTHLEDEVICE*' } | Select-Object @{n='name';e={$_.FriendlyName}}, @{n='status';e={$_.Status}}, @{n='id';e={$_.InstanceId}}",
          );
          return rows.map((row) => ({ name: row.name, status: row.status }));
        },
      }),

      // Window layout
      defineTool({
        name: "windows.window.layout",
        description:
          "List open windows with their position, size, monitor and whether they are minimized or maximized.",
        capability: "computer.window",
        input: z.object({}),
        async execute() {
          return powershellJson(
            `${WINDOW_PRELUDE}
            Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object {
              $rect = New-Object JarvisRect; [void][JarvisWindow]::GetWindowRect($_.MainWindowHandle, [ref]$rect)
              $screens = [System.Windows.Forms.Screen]::AllScreens
              $screen = [System.Windows.Forms.Screen]::FromHandle($_.MainWindowHandle)
              [pscustomobject]@{ title = $_.MainWindowTitle; process = $_.ProcessName; pid = $_.Id; x = $rect.Left; y = $rect.Top; width = $rect.Right - $rect.Left; height = $rect.Bottom - $rect.Top;
                state = if ([JarvisWindow]::IsIconic($_.MainWindowHandle)) { 'minimized' } elseif ([JarvisWindow]::IsZoomed($_.MainWindowHandle)) { 'maximized' } else { 'normal' };
                monitor = [array]::IndexOf($screens, $screen) + 1 }
            }`,
            { env: { JARVIS_WINDOW_CS: WINDOW_CS } },
          );
        },
      }),
      defineTool({
        name: "windows.window.snap",
        description:
          "Arrange a window: left or right half, top or bottom half, a corner, centre, or maximize, optionally on another monitor.",
        capability: "computer.window",
        input: z.object({
          title: z.string().min(1),
          position: z.enum([
            "left",
            "right",
            "top",
            "bottom",
            "top-left",
            "top-right",
            "bottom-left",
            "bottom-right",
            "center",
            "maximize",
          ]),
          monitor: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe("Monitor number, starting at 1"),
        }),
        async execute(value) {
          await powershell(
            String.raw`${WINDOW_PRELUDE}
            $p = Find-JarvisWindow; $h = $p.MainWindowHandle
            $screens = [System.Windows.Forms.Screen]::AllScreens
            if ($env:JARVIS_MONITOR) { $i = [int]$env:JARVIS_MONITOR - 1; if ($i -ge $screens.Count) { throw "There are only $($screens.Count) monitors" }; $screen = $screens[$i] } else { $screen = [System.Windows.Forms.Screen]::FromHandle($h) }
            $a = $screen.WorkingArea; $w = [int]($a.Width / 2); $ht = [int]($a.Height / 2)
            [void][JarvisWindow]::ShowWindowAsync($h, 9); Start-Sleep -Milliseconds 100
            switch ($env:JARVIS_POSITION) {
              'left' { $r = @($a.Left, $a.Top, $w, $a.Height) }
              'right' { $r = @(($a.Left + $w), $a.Top, ($a.Width - $w), $a.Height) }
              'top' { $r = @($a.Left, $a.Top, $a.Width, $ht) }
              'bottom' { $r = @($a.Left, ($a.Top + $ht), $a.Width, ($a.Height - $ht)) }
              'top-left' { $r = @($a.Left, $a.Top, $w, $ht) }
              'top-right' { $r = @(($a.Left + $w), $a.Top, ($a.Width - $w), $ht) }
              'bottom-left' { $r = @($a.Left, ($a.Top + $ht), $w, ($a.Height - $ht)) }
              'bottom-right' { $r = @(($a.Left + $w), ($a.Top + $ht), ($a.Width - $w), ($a.Height - $ht)) }
              'center' { $cw = [int]($a.Width * 0.6); $ch = [int]($a.Height * 0.7); $r = @(($a.Left + [int](($a.Width - $cw) / 2)), ($a.Top + [int](($a.Height - $ch) / 2)), $cw, $ch) }
              'maximize' { $r = @($a.Left, $a.Top, [int]($a.Width * 0.8), [int]($a.Height * 0.8)) }
            }
            [void][JarvisWindow]::MoveWindow($h, $r[0], $r[1], $r[2], $r[3], $true)
            if ($env:JARVIS_POSITION -eq 'maximize') { [void][JarvisWindow]::ShowWindowAsync($h, 3) }
            [void][JarvisWindow]::SetForegroundWindow($h)`,
            {
              env: {
                JARVIS_WINDOW_CS: WINDOW_CS,
                JARVIS_WINDOW_TITLE: value.title,
                JARVIS_POSITION: value.position,
                JARVIS_MONITOR: value.monitor ? String(value.monitor) : "",
              },
            },
          );
          return { ok: true, position: value.position };
        },
      }),
      defineTool({
        name: "windows.window.move",
        description: "Move and/or resize a window to exact pixel coordinates.",
        capability: "computer.window",
        input: z.object({
          title: z.string().min(1),
          x: z.number().int().optional(),
          y: z.number().int().optional(),
          width: z.number().int().min(100).optional(),
          height: z.number().int().min(100).optional(),
        }),
        async execute(value) {
          await powershell(
            `${WINDOW_PRELUDE}
            $p = Find-JarvisWindow; $h = $p.MainWindowHandle
            [void][JarvisWindow]::ShowWindowAsync($h, 9); Start-Sleep -Milliseconds 100
            $rect = New-Object JarvisRect; [void][JarvisWindow]::GetWindowRect($h, [ref]$rect)
            $x = if ($env:JARVIS_X) { [int]$env:JARVIS_X } else { $rect.Left }
            $y = if ($env:JARVIS_Y) { [int]$env:JARVIS_Y } else { $rect.Top }
            $w = if ($env:JARVIS_W) { [int]$env:JARVIS_W } else { $rect.Right - $rect.Left }
            $ht = if ($env:JARVIS_H) { [int]$env:JARVIS_H } else { $rect.Bottom - $rect.Top }
            [void][JarvisWindow]::MoveWindow($h, $x, $y, $w, $ht, $true)`,
            {
              env: {
                JARVIS_WINDOW_CS: WINDOW_CS,
                JARVIS_WINDOW_TITLE: value.title,
                JARVIS_X: value.x?.toString() ?? "",
                JARVIS_Y: value.y?.toString() ?? "",
                JARVIS_W: value.width?.toString() ?? "",
                JARVIS_H: value.height?.toString() ?? "",
              },
            },
          );
          return { ok: true };
        },
      }),

      // Start with Windows
      defineTool({
        name: "windows.startup",
        description:
          "Read, turn on or turn off starting Jarvis automatically when you sign in to Windows.",
        capability: "system.startup",
        input: z.object({ enabled: z.boolean().optional() }),
        async execute(value) {
          if (value.enabled === true) {
            const command = startupCommand(process.cwd(), process.execPath, [
              ...process.execArgv,
              ...process.argv.slice(1),
            ]);
            await powershell(
              `New-ItemProperty -Path '${RUN_KEY}' -Name '${RUN_VALUE}' -Value $env:JARVIS_COMMAND -PropertyType String -Force | Out-Null`,
              {
                env: { JARVIS_COMMAND: command },
              },
            );
          } else if (value.enabled === false) {
            await powershell(
              `Remove-ItemProperty -Path '${RUN_KEY}' -Name '${RUN_VALUE}' -ErrorAction SilentlyContinue`,
            );
          }
          const current = await powershell(
            `(Get-ItemProperty -Path '${RUN_KEY}' -Name '${RUN_VALUE}' -ErrorAction SilentlyContinue).'${RUN_VALUE}'`,
          );
          return { enabled: Boolean(current), command: current || null };
        },
      }),
    ],
  };
}
