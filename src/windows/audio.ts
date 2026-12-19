import { powershell } from "./powershell.js";

// Windows Core Audio through COM. Compiled by PowerShell's Add-Type (C# 5).
const CORE_AUDIO = String.raw`
using System;
using System.Text;
using System.Globalization;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int RegisterControlChangeNotify(IntPtr p);
  int UnregisterControlChangeNotify(IntPtr p);
  int GetChannelCount(out int count);
  int SetMasterVolumeLevel(float level, ref Guid context);
  int SetMasterVolumeLevelScalar(float level, ref Guid context);
  int GetMasterVolumeLevel(out float level);
  int GetMasterVolumeLevelScalar(out float level);
  int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
  int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
  int GetChannelVolumeLevel(uint channel, out float level);
  int GetChannelVolumeLevelScalar(uint channel, out float level);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
  int SetMasterVolume(float level, ref Guid context);
  int GetMasterVolume(out float level);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
  int GetState(out int state);
  int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
  int SetDisplayName(IntPtr a, IntPtr b);
  int GetIconPath(IntPtr a);
  int SetIconPath(IntPtr a, IntPtr b);
  int GetGroupingParam(IntPtr a);
  int SetGroupingParam(IntPtr a, IntPtr b);
  int RegisterAudioSessionNotification(IntPtr a);
  int UnregisterAudioSessionNotification(IntPtr a);
  int GetSessionIdentifier(IntPtr a);
  int GetSessionInstanceIdentifier(IntPtr a);
  int GetProcessId(out uint pid);
}

[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
  int GetCount(out int count);
  int GetSession(int index, out IAudioSessionControl2 session);
}

[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
  int GetAudioSessionControl(IntPtr a, int b, IntPtr c);
  int GetSimpleAudioVolume(IntPtr a, int b, IntPtr c);
  int GetSessionEnumerator(out IAudioSessionEnumerator sessions);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid id, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object result);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int EnumAudioEndpoints(int dataFlow, int stateMask, IntPtr devices);
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

public static class JarvisAudio {
  static IMMDevice Speakers() {
    IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice device;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
    return device;
  }

  static T Activate<T>(string iid) {
    Guid id = new Guid(iid);
    object result;
    Marshal.ThrowExceptionForHR(Speakers().Activate(ref id, 23, IntPtr.Zero, out result));
    return (T)result;
  }

  static IAudioEndpointVolume Endpoint() { return Activate<IAudioEndpointVolume>("5CDF2C82-841E-4546-9722-0CF74078229A"); }

  public static string Master() {
    float level; bool mute;
    IAudioEndpointVolume volume = Endpoint();
    Marshal.ThrowExceptionForHR(volume.GetMasterVolumeLevelScalar(out level));
    Marshal.ThrowExceptionForHR(volume.GetMute(out mute));
    return Math.Round(level * 100).ToString(CultureInfo.InvariantCulture) + "\t" + (mute ? "1" : "0");
  }

  public static void SetMaster(float percent) {
    Guid empty = Guid.Empty;
    Marshal.ThrowExceptionForHR(Endpoint().SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, percent / 100f)), ref empty));
  }

  public static void SetMute(bool mute) {
    Guid empty = Guid.Empty;
    Marshal.ThrowExceptionForHR(Endpoint().SetMute(mute, ref empty));
  }

  static IAudioSessionEnumerator Sessions() {
    IAudioSessionEnumerator sessions;
    Marshal.ThrowExceptionForHR(Activate<IAudioSessionManager2>("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F").GetSessionEnumerator(out sessions));
    return sessions;
  }

  // One line per session: pid, volume, muted, display name.
  public static string List() {
    StringBuilder out_ = new StringBuilder();
    IAudioSessionEnumerator sessions = Sessions();
    int count;
    sessions.GetCount(out count);
    for (int i = 0; i < count; i++) {
      IAudioSessionControl2 session;
      if (sessions.GetSession(i, out session) != 0) continue;
      uint pid; string name; float level; bool mute;
      session.GetProcessId(out pid);
      session.GetDisplayName(out name);
      ISimpleAudioVolume volume = (ISimpleAudioVolume)session;
      volume.GetMasterVolume(out level);
      volume.GetMute(out mute);
      out_.Append(pid.ToString(CultureInfo.InvariantCulture)).Append('\t')
        .Append(Math.Round(level * 100).ToString(CultureInfo.InvariantCulture)).Append('\t')
        .Append(mute ? "1" : "0").Append('\t')
        .Append((name ?? "").Replace('\t', ' ').Replace('\n', ' ')).Append('\n');
    }
    return out_.ToString();
  }

  // percent < 0 leaves the volume alone; mute < 0 leaves mute alone.
  public static int SetApp(uint pid, float percent, int mute) {
    int changed = 0;
    Guid empty = Guid.Empty;
    IAudioSessionEnumerator sessions = Sessions();
    int count;
    sessions.GetCount(out count);
    for (int i = 0; i < count; i++) {
      IAudioSessionControl2 session;
      if (sessions.GetSession(i, out session) != 0) continue;
      uint owner;
      session.GetProcessId(out owner);
      if (owner != pid) continue;
      ISimpleAudioVolume volume = (ISimpleAudioVolume)session;
      if (percent >= 0) volume.SetMasterVolume(Math.Max(0f, Math.Min(1f, percent / 100f)), ref empty);
      if (mute >= 0) volume.SetMute(mute == 1, ref empty);
      changed++;
    }
    return changed;
  }
}
`;

const PRELUDE = "Add-Type -TypeDefinition $env:JARVIS_AUDIO_CS;";

export interface AudioSession {
  pid: number;
  process: string | null;
  name: string | null;
  volume: number;
  muted: boolean;
}

export async function getVolume(): Promise<{ volume: number; muted: boolean }> {
  const out = await powershell(`${PRELUDE} [JarvisAudio]::Master()`, {
    env: { JARVIS_AUDIO_CS: CORE_AUDIO },
  });
  const [volume, muted] = out.split("\t");
  return { volume: Number(volume), muted: muted === "1" };
}

export async function setVolume(change: {
  volume?: number;
  muted?: boolean;
}): Promise<{ volume: number; muted: boolean }> {
  const steps = [];
  if (change.volume !== undefined)
    steps.push("[JarvisAudio]::SetMaster([float]$env:JARVIS_VOLUME);");
  if (change.muted !== undefined)
    steps.push("[JarvisAudio]::SetMute($env:JARVIS_MUTE -eq '1');");
  const out = await powershell(
    `${PRELUDE} ${steps.join(" ")} [JarvisAudio]::Master()`,
    {
      env: {
        JARVIS_AUDIO_CS: CORE_AUDIO,
        JARVIS_VOLUME: String(Math.min(100, Math.max(0, change.volume ?? 0))),
        JARVIS_MUTE: change.muted ? "1" : "0",
      },
    },
  );
  const [volume, muted] = out.split("\t");
  return { volume: Number(volume), muted: muted === "1" };
}

export async function audioSessions(): Promise<AudioSession[]> {
  // Process names are looked up in the same PowerShell run.
  const script = `${PRELUDE}
    foreach ($line in ([JarvisAudio]::List() -split "\`n")) {
      if (-not $line) { continue }
      $parts = $line -split "\`t"
      $process = if ($parts[0] -eq '0') { 'System sounds' } else { (Get-Process -Id ([int]$parts[0]) -ErrorAction SilentlyContinue).ProcessName }
      "$($parts[0])\`t$process\`t$($parts[1])\`t$($parts[2])\`t$($parts[3])"
    }`;
  const out = await powershell(script, {
    env: { JARVIS_AUDIO_CS: CORE_AUDIO },
  });
  return out
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, processName, volume, muted, name] = line.split("\t");
      // "@%SystemRoot%\...,-202" is a resource reference, not a readable name.
      const label = name && !name.startsWith("@") ? name : null;
      return {
        pid: Number(pid),
        process: processName || null,
        name: label,
        volume: Number(volume),
        muted: muted === "1",
      };
    });
}

/** Sets volume or mute for every audio session of an app, matched by process name or pid. */
export async function setAppAudio(
  app: string,
  change: { volume?: number; muted?: boolean },
) {
  const sessions = await audioSessions();
  const wanted = app
    .trim()
    .toLowerCase()
    .replace(/\.exe$/, "");
  const matches = sessions.filter(
    (session) =>
      String(session.pid) === wanted ||
      session.process?.toLowerCase() === wanted ||
      session.name?.toLowerCase() === wanted,
  );
  const fuzzy = matches.length
    ? matches
    : sessions.filter(
        (session) =>
          session.process?.toLowerCase().includes(wanted) ||
          session.name?.toLowerCase().includes(wanted),
      );
  if (!fuzzy.length) {
    const playing =
      [
        ...new Set(sessions.map((session) => session.process).filter(Boolean)),
      ].join(", ") || "none";
    throw new Error(
      `No app called "${app}" is using audio. Apps with audio: ${playing}`,
    );
  }
  for (const pid of new Set(fuzzy.map((session) => session.pid))) {
    await powershell(
      `${PRELUDE} [JarvisAudio]::SetApp([uint32]$env:JARVIS_PID, [float]$env:JARVIS_VOLUME, [int]$env:JARVIS_MUTE) | Out-Null`,
      {
        env: {
          JARVIS_AUDIO_CS: CORE_AUDIO,
          JARVIS_PID: String(pid),
          JARVIS_VOLUME:
            change.volume === undefined
              ? "-1"
              : String(Math.min(100, Math.max(0, change.volume))),
          JARVIS_MUTE:
            change.muted === undefined ? "-1" : change.muted ? "1" : "0",
        },
      },
    );
  }
  return (await audioSessions()).filter((session) =>
    fuzzy.some((match) => match.pid === session.pid),
  );
}
