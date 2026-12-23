import { execFile } from "node:child_process";

/**
 * The Windows calendar: every calendar the Windows Calendar app (and Mail) syncs
 * (Outlook.com, Microsoft 365, Google, iCloud...), read through the Windows
 * appointment store. New events go into a "Jarvis" calendar of its own, which
 * Windows Calendar shows beside the others. Classic Outlook's calendar is read
 * too when Outlook is installed.
 */

export interface WinCalendarEvent {
  id: string;
  calendar: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  details: string;
  source: "windows" | "outlook";
}

const PRELUDE = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' })[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Await($op, $t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(); $task.Result }
function AwaitAction($op) { $task = $asTaskAction.Invoke($null, @($op)); $task.Wait() }
[Windows.ApplicationModel.Appointments.AppointmentManager,Windows.ApplicationModel.Appointments,ContentType=WindowsRuntime] | Out-Null
$A = [Windows.ApplicationModel.Appointments.AppointmentManager]
$T = [Windows.ApplicationModel.Appointments.AppointmentStoreAccessType]
$cargs = $env:JARVIS_CAL_ARGS | ConvertFrom-Json
`;

const LIST = String.raw`
$store = Await ($A::RequestStoreAsync($T::AllCalendarsReadOnly)) ([Windows.ApplicationModel.Appointments.AppointmentStore])
$cals = @{}
foreach ($c in (Await ($store.FindAppointmentCalendarsAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.ApplicationModel.Appointments.AppointmentCalendar]]))) { $cals[$c.LocalId] = $c.DisplayName }
$from = [DateTimeOffset]::Parse($cargs.from)
$span = [TimeSpan]::FromHours([double]$cargs.hours)
$list = Await ($store.FindAppointmentsAsync($from, $span)) ([System.Collections.Generic.IReadOnlyList[Windows.ApplicationModel.Appointments.Appointment]])
$out = @()
foreach ($a in $list) {
  $out += [ordered]@{ id = $a.LocalId; calendar = [string]$cals[$a.CalendarId]; title = [string]$a.Subject; start = $a.StartTime.ToString('o'); end = $a.StartTime.Add($a.Duration).ToString('o'); allDay = [bool]$a.AllDay; location = [string]$a.Location; details = [string]$a.Details; source = 'windows' }
}
if ($cargs.outlook) {
  try {
    $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application')
  } catch { $ol = $null }
  if ($ol) {
    $items = $ol.Session.GetDefaultFolder(9).Items
    $items.IncludeRecurrences = $true
    $items.Sort('[Start]')
    $f = $from.LocalDateTime.ToString('g'); $t = $from.Add($span).LocalDateTime.ToString('g')
    foreach ($i in $items.Restrict("[Start] < '$t' AND [End] > '$f'")) {
      $out += [ordered]@{ id = [string]$i.EntryID; calendar = 'Outlook'; title = [string]$i.Subject; start = ([DateTimeOffset]$i.Start).ToString('o'); end = ([DateTimeOffset]$i.End).ToString('o'); allDay = [bool]$i.AllDayEvent; location = [string]$i.Location; details = ([string]$i.Body).Substring(0, [Math]::Min(500, ([string]$i.Body).Length)); source = 'outlook' }
      if ($out.Count -gt 300) { break }
    }
  }
}
ConvertTo-Json -InputObject @($out) -Depth 4 -Compress
`;

const CREATE = String.raw`
$store = Await ($A::RequestStoreAsync($T::AllCalendarsReadWrite)) ([Windows.ApplicationModel.Appointments.AppointmentStore])
$cal = $null
foreach ($c in (Await ($store.FindAppointmentCalendarsAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.ApplicationModel.Appointments.AppointmentCalendar]]))) { if ($c.DisplayName -eq 'Jarvis') { $cal = $c } }
if (-not $cal) {
  $cal = Await ($store.CreateAppointmentCalendarAsync('Jarvis')) ([Windows.ApplicationModel.Appointments.AppointmentCalendar])
  $cal.OtherAppReadAccess = [Windows.ApplicationModel.Appointments.AppointmentCalendarOtherAppReadAccess]::Full
  AwaitAction ($cal.SaveAsync())
}
$a = New-Object Windows.ApplicationModel.Appointments.Appointment
$a.Subject = $cargs.title
$a.StartTime = [DateTimeOffset]::Parse($cargs.start)
$a.Duration = [TimeSpan]::FromMinutes([double]$cargs.minutes)
$a.AllDay = [bool]$cargs.allDay
if ($cargs.location) { $a.Location = $cargs.location }
if ($cargs.details) { $a.Details = $cargs.details }
if ($cargs.reminderMinutes -ne $null) { $a.Reminder = [TimeSpan]::FromMinutes([double]$cargs.reminderMinutes) }
AwaitAction ($cal.SaveAppointmentAsync($a))
ConvertTo-Json -InputObject ([ordered]@{ id = $a.LocalId; calendar = 'Jarvis' }) -Compress
`;

const DELETE = String.raw`
$store = Await ($A::RequestStoreAsync($T::AllCalendarsReadWrite)) ([Windows.ApplicationModel.Appointments.AppointmentStore])
$done = $false
foreach ($c in (Await ($store.FindAppointmentCalendarsAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.ApplicationModel.Appointments.AppointmentCalendar]]))) {
  if ($c.DisplayName -eq 'Jarvis') {
    $all = Await ($c.FindAppointmentsAsync([DateTimeOffset]::Now.AddYears(-5), [TimeSpan]::FromDays(3650 * 2))) ([System.Collections.Generic.IReadOnlyList[Windows.ApplicationModel.Appointments.Appointment]])
    foreach ($a in $all) { if ($a.LocalId -eq $cargs.id) { AwaitAction ($c.DeleteAppointmentAsync($a.LocalId)); $done = $true } }
  }
}
ConvertTo-Json -InputObject ([ordered]@{ deleted = $done }) -Compress
`;

function runScript(body: string, args: Record<string, unknown>): Promise<any> {
  if (process.platform !== "win32") return Promise.reject(new Error("The Windows calendar needs Windows"));
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PRELUDE + body],
      { windowsHide: true, timeout: 60_000, maxBuffer: 16 << 20, env: { ...process.env, JARVIS_CAL_ARGS: JSON.stringify(args) } },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(String(stderr || error.message).trim().split("\n").slice(-3).join(" ")));
        try {
          resolve(JSON.parse(String(stdout).trim() || "null"));
        } catch {
          reject(new Error(`Unexpected calendar output: ${String(stdout).slice(0, 200)}`));
        }
      }
    );
  });
}

/** Events between `from` and `from + hours`, from every Windows calendar (and Outlook if it is open). */
export async function windowsCalendarEvents(from: Date, hours: number, includeOutlook = true): Promise<WinCalendarEvent[]> {
  const list = (await runScript(LIST, { from: from.toISOString(), hours, outlook: includeOutlook })) as WinCalendarEvent[] | null;
  return (list ?? []).sort((a, b) => a.start.localeCompare(b.start));
}

/** Adds an event to the "Jarvis" calendar, which Windows Calendar shows with the others. */
export async function windowsCalendarCreate(event: { title: string; start: Date; minutes: number; allDay?: boolean; location?: string; details?: string; reminderMinutes?: number }) {
  return runScript(CREATE, { ...event, start: event.start.toISOString(), allDay: Boolean(event.allDay) });
}

/** Removes an event Jarvis added (only from its own calendar). */
export async function windowsCalendarDelete(id: string): Promise<{ deleted: boolean }> {
  return runScript(DELETE, { id });
}
