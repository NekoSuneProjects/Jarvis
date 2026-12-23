import { execFile } from "node:child_process";

/**
 * What is playing on this computer, from any player: Spotify, browsers, VLC,
 * Apple Music and so on. Ported from KitsuNexus (modules/media/nowPlaying.js,
 * spotifyWindowFallback.js and artworkLookup.js).
 *
 * Windows: the system media sessions (GlobalSystemMediaTransportControls), with
 * Spotify's accessibility tree and window title as a fallback for Spotify
 * versions that publish no session. Linux: playerctl (MPRIS).
 */

export interface MediaSessionInfo {
  appId: string;
  source: string;
  status: string;
}

export interface NowPlaying {
  found: boolean;
  source: string;
  sourceAppId: string;
  status: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  progressMs: number;
  image: string;
  imageSource: string;
  sessions: MediaSessionInfo[];
  preferredSource: string;
  detectionMethod: string;
  fetchedAt: number;
  error?: string;
  unavailable?: boolean;
  cached?: boolean;
  stale?: boolean;
}

export type NowPlayingAction = "play" | "pause" | "toggle" | "next" | "previous" | "stop";

const USER_AGENT = "NekoSune-Jarvis/0.1 (self-hosted assistant)";
const CACHE_TTL_MS = 3000;
const TRANSIENT_MISS_GRACE_MS = 12_000;
const TRANSIENT_MISS_LIMIT = 3;

// ------------------------------------------------------------ PowerShell scripts

const WINRT_PRELUDE = [
  "$ErrorActionPreference = 'Stop'",
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {",
  "  $_.Name -eq 'AsTask' -and",
  "  $_.GetParameters().Count -eq 1 -and",
  "  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  "})[0]",
  "function Await-WinRt($operation, $resultType) {",
  "  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)",
  "  $task = $asTask.Invoke($null, @($operation))",
  "  $task.Wait() | Out-Null",
  "  return $task.Result",
  "}",
  "[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null",
  "[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null",
  "$manager = Await-WinRt ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])",
  // The preferred source comes in an environment variable, never pasted into the script.
  "$pref = ''",
  "try { $pref = [string]$env:NP_SOURCE } catch {}",
  "$sessions = @()",
  "try { $sessions = @($manager.GetSessions()) } catch {}",
  // Preferred source, then anything playing, then the system's current session, then the first.
  "$session = $null",
  "if ($pref -ne '') {",
  "  foreach ($c in $sessions) { if (([string]$c.SourceAppUserModelId).ToLower().Contains($pref.ToLower())) { $session = $c; break } }",
  "}",
  "if ($null -eq $session -and $pref -eq '') {",
  "  foreach ($c in $sessions) { try { if ($c.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $session = $c; break } } catch {} }",
  "}",
  "if ($null -eq $session -and $pref -eq '') { try { $session = $manager.GetCurrentSession() } catch {} }",
  "if ($null -eq $session -and $pref -eq '' -and $sessions.Count -gt 0) { $session = $sessions[0] }"
];

const MEDIA_SESSION_SCRIPT = [
  ...WINRT_PRELUDE,
  "$list = @()",
  "foreach ($c in $sessions) {",
  "  $st = 'Unknown'",
  "  try { $st = $c.GetPlaybackInfo().PlaybackStatus.ToString() } catch {}",
  "  $list += @{ appId = [string]$c.SourceAppUserModelId; status = $st }",
  "}",
  "if ($null -eq $session) {",
  "  @{ found = $false; sessions = @($list) } | ConvertTo-Json -Compress -Depth 4",
  "  exit 0",
  "}",
  "$props = Await-WinRt ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])",
  "$playback = $session.GetPlaybackInfo()",
  "$timeline = $session.GetTimelineProperties()",
  // Thumbnails are not read here: that WinRT stream is slow and unreliable through
  // PowerShell. Artwork comes from the Deezer / iTunes lookup below instead.
  "@{",
  "  found = $true",
  "  sessions = @($list)",
  "  sourceAppId = $session.SourceAppUserModelId",
  "  status = $playback.PlaybackStatus.ToString()",
  "  title = $props.Title",
  "  artist = $props.Artist",
  "  album = $props.AlbumTitle",
  "  durationMs = [int64]([Math]::Max($timeline.EndTime.TotalMilliseconds - $timeline.StartTime.TotalMilliseconds, 0))",
  "  progressMs = [int64]([Math]::Max($timeline.Position.TotalMilliseconds - $timeline.StartTime.TotalMilliseconds, 0))",
  "  fetchedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  "} | ConvertTo-Json -Compress -Depth 4"
].join("\n");

/** Sends play, pause and so on to the chosen session; NP_ACTION picks the call. */
const MEDIA_CONTROL_SCRIPT = [
  ...WINRT_PRELUDE,
  "if ($null -eq $session) { @{ ok = $false; error = 'No media session' } | ConvertTo-Json -Compress; exit 0 }",
  "$op = switch ([string]$env:NP_ACTION) {",
  "  'play' { $session.TryPlayAsync() }",
  "  'pause' { $session.TryPauseAsync() }",
  "  'toggle' { $session.TryTogglePlayPauseAsync() }",
  "  'next' { $session.TrySkipNextAsync() }",
  "  'previous' { $session.TrySkipPreviousAsync() }",
  "  'stop' { $session.TryStopAsync() }",
  "}",
  "$ok = Await-WinRt $op ([bool])",
  "@{ ok = [bool]$ok; appId = [string]$session.SourceAppUserModelId } | ConvertTo-Json -Compress"
].join("\n");

/** Media keys: a fallback when there is no session (Spotify with none published). */
const MEDIA_KEY_SCRIPT = [
  "Add-Type -Namespace Jarvis -Name Keys -MemberDefinition '[DllImport(\"user32.dll\")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'",
  "$vk = switch ([string]$env:NP_ACTION) { 'next' { 0xB0 } 'previous' { 0xB1 } 'stop' { 0xB2 } default { 0xB3 } }",
  "[Jarvis.Keys]::keybd_event([byte]$vk, 0, 0, [System.UIntPtr]::Zero)",
  "[Jarvis.Keys]::keybd_event([byte]$vk, 0, 2, [System.UIntPtr]::Zero)",
  "'{\"ok\":true,\"appId\":\"media-keys\"}'"
].join("\n");

// Spotify sometimes has no media session. Its accessibility controls still give
// the track, elapsed time, duration and play / pause state; the window title is
// the last resort.
const SPOTIFY_WINDOW_SCRIPT = [
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "$result = @{ windowTitle = ''; title = ''; artist = ''; trackLabel = ''; progressMs = 0; durationMs = 0; trackDurationMs = 0; status = 'Unknown'; sampledAt = 0 }",
  "$spotify = Get-Process -Name Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1",
  "if ($spotify) {",
  "  $result.windowTitle = [string]$spotify.MainWindowTitle",
  "  try {",
  "    Add-Type -AssemblyName UIAutomationClient -ErrorAction Stop",
  "    $root = [System.Windows.Automation.AutomationElement]::FromHandle($spotify.MainWindowHandle)",
  "    $descendants = [System.Windows.Automation.TreeScope]::Descendants",
  "    $groupFilter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Group)",
  "    $linkFilter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Hyperlink)",
  "    foreach ($group in $root.FindAll($descendants, $groupFilter)) {",
  "      if ($group.Current.Name -notlike 'Now playing:*') { continue }",
  "      $result.trackLabel = [string]$group.Current.Name",
  "      $links = $group.FindAll($descendants, $linkFilter)",
  "      if ($links.Count -ge 2) {",
  "        $result.title = [string]$links[0].Current.Name",
  "        $artists = @()",
  "        for ($i = 1; $i -lt $links.Count; $i++) { $artists += [string]$links[$i].Current.Name }",
  "        $result.artist = $artists -join ', '",
  "      }",
  "      break",
  "    }",
  "    $sliderFilter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Slider)",
  "    foreach ($slider in $root.FindAll($descendants, $sliderFilter)) {",
  "      try {",
  "        $range = $slider.GetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern)",
  "        $length = [double]$range.Current.Maximum - [double]$range.Current.Minimum",
  "        if ($length -lt 5000) { continue }",
  "        $position = [double]$range.Current.Value - [double]$range.Current.Minimum",
  "        if ($position -lt 0 -or $position -gt $length) { continue }",
  "        $result.durationMs = [int64][Math]::Round($length)",
  "        $result.progressMs = [int64][Math]::Round($position)",
  "        $result.sampledAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()",
  "        $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker",
  "        $parent = $walker.GetParent($slider)",
  "        for ($depth = 0; $parent -and $depth -lt 4; $depth++) {",
  "          if ($parent.Current.Name -eq 'Player controls') { break }",
  "          $parent = $walker.GetParent($parent)",
  "        }",
  "        if ($parent -and $parent.Current.Name -eq 'Player controls') {",
  "          $buttonFilter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)",
  "          foreach ($button in $parent.FindAll([System.Windows.Automation.TreeScope]::Children, $buttonFilter)) {",
  "            if ($button.Current.Name -eq 'Pause') { $result.status = 'Playing'; break }",
  "            if ($button.Current.Name -eq 'Play') { $result.status = 'Paused'; break }",
  "          }",
  "        }",
  "        break",
  "      } catch {}",
  "    }",
  "  } catch {}",
  "  try { $spotify.Refresh(); $result.windowTitle = [string]$spotify.MainWindowTitle } catch {}",
  // During a track change the old slider can linger; a visible playlist row may
  // already carry the new song's real duration.
  "  $parts = $result.windowTitle -split ' - ', 2",
  "  if ($parts.Count -eq 2 -and $result.title -ne $parts[1]) {",
  "    try {",
  "      $itemFilter = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::DataItem)",
  "      $songPattern = 'Play\\s+' + [regex]::Escape($parts[1]) + '\\s+by\\s+' + [regex]::Escape($parts[0]) + '(?=\\b|,|$)'",
  "      foreach ($item in $root.FindAll($descendants, $itemFilter)) {",
  "        $name = [string]$item.Current.Name",
  "        if ($name -notmatch $songPattern -or $name -notmatch '(\\d{1,2}:)?\\d{1,2}:\\d{2}\\s+More options for') { continue }",
  "        $clock = $Matches[0] -replace '\\s+More options for$', ''",
  "        $segments = @($clock -split ':')",
  "        $seconds = 0",
  "        foreach ($segment in $segments) { $seconds = $seconds * 60 + [int]$segment }",
  "        if ($seconds -gt 5 -and $seconds -lt 14400) { $result.trackDurationMs = [int64]$seconds * 1000; break }",
  "      }",
  "    } catch {}",
  "  }",
  "}",
  "$result | ConvertTo-Json -Compress -Depth 3"
].join("\n");

function powershell(script: string, timeout: number, env: Record<string, string> = {}): Promise<{ stdout: string; error?: Error & { killed?: boolean }; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024, encoding: "utf8", env: { ...process.env, ...env } },
      (error, stdout, stderr) => resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), error: error ?? undefined })
    );
  });
}

// ------------------------------------------------------------ helpers

export function normaliseSourceName(sourceAppId: string): string {
  if (!sourceAppId) return "";
  const source = sourceAppId.toLowerCase();
  if (source.includes("spotify")) return "Spotify";
  if (source.includes("itunes")) return "iTunes";
  if (source.includes("apple")) return "Apple Music";
  if (source.includes("vlc")) return "VLC";
  if (source.includes("chrome")) return "Chrome";
  if (source.includes("msedge")) return "Edge";
  if (source.includes("firefox")) return "Firefox";
  if (source.includes("wmplayer") || source.includes("zunemusic")) return "Media Player";
  if (source.includes("tidal")) return "TIDAL";
  if (source.includes("deezer")) return "Deezer";
  if (source.includes("jarvis")) return "Jarvis";
  return sourceAppId.replace(/\.exe$/i, "").replace(/^.*[!\\]/, "");
}

const keyPart = (value: unknown) => String(value || "").toLowerCase().replace(/\s+/g, " ").trim();

function mediaKey(media: Pick<NowPlaying, "found" | "title" | "sourceAppId" | "source" | "artist" | "album">): string {
  if (!media?.found || !media.title) return "";
  return [media.sourceAppId || media.source, media.artist, media.title, media.album].map(keyPart).join("|");
}

export function parseSpotifyWindowTitle(value: unknown): { artist: string; title: string } | null {
  const text = String(value || "").trim();
  const match = /^(.+?)\s+[-–—]\s+(.+)$/.exec(text);
  if (!match) return null;
  const artist = match[1].trim();
  const title = match[2].trim();
  if (!artist || !title || /^spotify(?:\s+(?:free|premium))?$/i.test(artist)) return null;
  return { artist, title };
}

interface SpotifyTrack {
  title: string;
  artist: string;
  durationMs: number;
  progressMs: number;
  status: string;
  fetchedAt: number;
  detectionMethod: "spotify-accessibility" | "spotify-window-title";
}

export function parseSpotifyWindowResult(value: unknown): SpotifyTrack | null {
  let raw: any;
  try {
    raw = JSON.parse(String(value || ""));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  // Spotify can leave its accessibility tree on the previous song after the
  // window title changes: trust the title when they disagree, and never attach
  // the old slider to the new song.
  const title = String(raw.title || "").trim();
  const artist = String(raw.artist || "").trim();
  const accessible = title && artist ? { title, artist } : null;
  const fromWindow = parseSpotifyWindowTitle(raw.windowTitle);
  const mismatched = Boolean(fromWindow && accessible && fromWindow.title.toLocaleLowerCase() !== accessible.title.toLocaleLowerCase());
  const track = (mismatched ? fromWindow : accessible) || fromWindow;
  if (!track) return null;
  const label = String(raw.trackLabel || "").trim().toLowerCase();
  const matches = !mismatched && (Boolean(accessible) || (label !== "" && label.startsWith(`now playing: ${track.title} by `.toLowerCase())));
  const durationMs = Number(raw.durationMs);
  const progressMs = Number(raw.progressMs);
  const hasTimeline = matches && Number.isFinite(durationMs) && durationMs > 0 && Number.isFinite(progressMs) && progressMs >= 0 && progressMs <= durationMs;
  const listDuration = Number(raw.trackDurationMs);
  const hasListDuration = Number.isFinite(listDuration) && listDuration >= 5000 && listDuration <= 14_400_000;
  const status = ["Playing", "Paused"].includes(raw.status) ? raw.status : "Unknown";
  return {
    ...track,
    durationMs: hasTimeline ? durationMs : hasListDuration ? listDuration : 0,
    progressMs: hasTimeline ? progressMs : 0,
    status,
    fetchedAt: hasTimeline && Number(raw.sampledAt) > 0 ? Number(raw.sampledAt) : Date.now(),
    detectionMethod: hasTimeline ? "spotify-accessibility" : "spotify-window-title"
  };
}

/**
 * Spotify stops refreshing its slider while in the background, even when playing.
 * This keeps the clock running instead of resetting it on every poll.
 */
export function createSpotifyTimelineStabiliser() {
  let previous: (SpotifyTrack & { rawProgressMs: number }) | null = null;
  return (media: SpotifyTrack | null): SpotifyTrack | null => {
    if (!media) {
      previous = null;
      return media;
    }
    const sampledAt = Number(media.fetchedAt) || Date.now();
    if (media.detectionMethod === "spotify-window-title") {
      const sameSong = previous && previous.title === media.title && previous.artist === media.artist;
      const durationMs = media.durationMs || (sameSong ? previous!.durationMs : 0);
      const elapsed = sameSong && previous!.status === "Playing" && media.status === "Playing" ? Math.max(0, sampledAt - previous!.fetchedAt) : 0;
      const progressMs = sameSong ? previous!.progressMs + elapsed : 0;
      const result = { ...media, durationMs, progressMs: durationMs ? Math.min(durationMs, progressMs) : progressMs };
      previous = { ...result, rawProgressMs: 0 };
      return result;
    }
    const raw = media.progressMs;
    const sameTrack =
      previous?.detectionMethod === "spotify-accessibility" &&
      previous.title === media.title &&
      previous.artist === media.artist &&
      Math.abs(previous.durationMs - media.durationMs) < 1500 &&
      sampledAt >= previous.fetchedAt;
    let progressMs = raw;
    if (sameTrack && previous) {
      const predicted = Math.min(media.durationMs, previous.progressMs + (previous.status === "Playing" ? sampledAt - previous.fetchedAt : 0));
      const movement = raw - previous.rawProgressMs;
      if (Math.abs(movement) < 500) {
        // A frozen slider: advance while playing, hold on pause.
        progressMs = media.status === "Playing" && previous.status === "Playing" ? predicted : previous.progressMs;
      } else if (movement > 0 && media.status === "Playing" && previous.status === "Playing") {
        // A lagging slider must not pull the clock back; a seek forward wins.
        progressMs = Math.max(predicted, raw);
      }
    }
    const result = { ...media, progressMs: Math.max(0, Math.min(progressMs, media.durationMs)) };
    previous = { ...result, rawProgressMs: raw };
    return result;
  };
}

export function shouldTrySpotifyFallback(media: any, preferredSource: string): boolean {
  const preference = String(preferredSource || "").toLowerCase();
  const nativeSource = String(media?.sourceAppId || "").toLowerCase();
  if (preference && !preference.includes("spotify")) return false;
  // A real Spotify session wins; a window title cannot prove something is playing.
  if (nativeSource.includes("spotify") && media?.found && (media.title || media.status !== "Playing")) return false;
  const sessions: any[] = Array.isArray(media?.sessions) ? media.sessions : media?.sessions ? [media.sessions] : [];
  if (sessions.some((s) => String(s?.appId || "").toLowerCase().includes("spotify") && ["Paused", "Stopped", "Closed"].includes(s?.status))) return false;
  if (preference.includes("spotify")) return true;
  return !(media?.found && media?.title && media?.status === "Playing");
}

// ------------------------------------------------------------ artwork

interface Artwork {
  image: string;
  source: string;
  album: string;
  durationMs: number;
}

function closeMatch(candidate: { title?: string; artist?: string }, media: { title: string; artist: string }) {
  const ct = keyPart(candidate.title);
  const ca = keyPart(candidate.artist);
  const t = keyPart(media.title);
  const a = keyPart(media.artist);
  if (!t || !a || !ct || !ca) return false;
  return (ct.includes(t) || t.includes(ct)) && (ca.includes(a) || a.includes(ca));
}

function matchingDuration(candidate: { title?: string; artist?: string }, media: { title: string; artist: string }, durationMs: number) {
  // Remixes can share artwork but not length: only the exact title's duration is reused.
  return keyPart(candidate.title) === keyPart(media.title) && closeMatch(candidate, media) && Number.isFinite(durationMs) && durationMs >= 5000 && durationMs <= 14_400_000 ? durationMs : 0;
}

/** Only https images from the provider's own CDN reach the app. */
export function safeArtworkUrl(value: unknown, allowedRoot: string): string {
  try {
    const url = new URL(String(value || ""));
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || (host !== allowedRoot && !host.endsWith(`.${allowedRoot}`))) return "";
    return url.href;
  } catch {
    return "";
  }
}

async function getJson(url: string): Promise<any> {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(3500) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 1024 * 1024) throw new Error("Artwork response too large");
  return JSON.parse(text);
}

async function deezerArtwork(media: { title: string; artist: string; album: string }): Promise<Artwork | null> {
  const parts = [`artist:"${media.artist}"`, `track:"${media.title}"`, ...(media.album ? [`album:"${media.album}"`] : [])];
  const data = await getJson(`https://api.deezer.com/search/track?${new URLSearchParams({ q: parts.join(" "), limit: "10" })}`);
  const result = (data.data || []).find((item: any) => closeMatch({ title: item.title, artist: item.artist?.name }, media));
  const image = safeArtworkUrl(result?.album?.cover_xl || result?.album?.cover_big || result?.artist?.picture_xl || "", "dzcdn.net");
  if (!image) return null;
  return { image, source: "Deezer", album: result.album?.title || "", durationMs: matchingDuration({ title: result.title, artist: result.artist?.name }, media, Number(result.duration) * 1000) };
}

async function itunesArtwork(media: { title: string; artist: string; album: string }): Promise<Artwork | null> {
  const term = [media.artist, media.title, media.album].filter(Boolean).join(" ");
  const data = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term, media: "music", entity: "song", limit: "10" })}`);
  const result = (data.results || []).find((item: any) => closeMatch({ title: item.trackName, artist: item.artistName }, media));
  const raw = String(result?.artworkUrl100 || result?.artworkUrl60 || "");
  const image = result ? safeArtworkUrl(raw.replace(/\d+x\d+bb\.(jpg|png)$/i, "600x600bb.$1"), "mzstatic.com") : "";
  if (!image) return null;
  return { image, source: "iTunes", album: result.collectionName || "", durationMs: matchingDuration({ title: result.trackName, artist: result.artistName }, media, Number(result.trackTimeMillis)) };
}

class ArtworkLookup {
  private readonly cache = new Map<string, { at: number; result: Artwork | null }>();

  async find(media: { title: string; artist: string; album: string }): Promise<Artwork | null> {
    if (!media.title || !media.artist) return null;
    const key = [media.artist, media.title, media.album].map(keyPart).join("|");
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return hit.result;
    let result: Artwork | null = null;
    for (const lookup of [deezerArtwork, itunesArtwork]) {
      try {
        result = await lookup(media);
        if (result?.image) break;
      } catch {
        // Try the next provider.
      }
    }
    this.cache.delete(key);
    this.cache.set(key, { at: Date.now(), result });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value!);
    return result;
  }
}

// ------------------------------------------------------------ the detector

export interface NowPlayingOptions {
  /** Look up album art online (Deezer, then iTunes) from the title and artist. */
  artwork?: boolean;
  platform?: NodeJS.Platform;
}

export class NowPlayingDetector {
  private cached: NowPlaying | null = null;
  private cachedAt = 0;
  private inFlight: Promise<NowPlaying> | null = null;
  private preferred = "";
  private lastSessions: MediaSessionInfo[] = [];
  private stable: NowPlaying | null = null;
  private stableKey = "";
  private stableSeenAt = 0;
  private misses = 0;
  private generation = 0;
  private readonly art = new ArtworkLookup();
  private readonly stabilise = createSpotifyTimelineStabiliser();
  private spotifyInFlight: Promise<SpotifyTrack | null> | null = null;
  private readonly platform: NodeJS.Platform;

  constructor(private readonly options: NowPlayingOptions = {}) {
    this.platform = options.platform ?? process.platform;
  }

  get available(): boolean {
    return this.platform === "win32" || this.platform === "linux";
  }

  /** "" or "auto" picks automatically; otherwise part of an app id, such as "spotify". */
  setPreferredSource(value: string) {
    const v = String(value || "").trim().toLowerCase();
    this.preferred = v === "auto" ? "" : v;
    this.generation += 1;
    this.cached = null;
    this.cachedAt = 0;
    this.inFlight = null;
    this.misses = 0;
    this.clearStable();
  }

  get preferredSource() {
    return this.preferred;
  }

  get sources() {
    return [...this.lastSessions];
  }

  private clearStable() {
    this.stable = null;
    this.stableKey = "";
    this.stableSeenAt = 0;
  }

  private empty(extra: Partial<NowPlaying> = {}): NowPlaying {
    return {
      found: false, source: "", sourceAppId: "", status: "", title: "", artist: "", album: "",
      durationMs: 0, progressMs: 0, image: "", imageSource: "", sessions: this.lastSessions,
      preferredSource: this.preferred, detectionMethod: "", fetchedAt: Date.now(), ...extra
    };
  }

  async get(): Promise<NowPlaying> {
    if (!this.available) return this.empty({ unavailable: true, error: "Now playing works on Windows and Linux." });
    if (this.cached && Date.now() - this.cachedAt < CACHE_TTL_MS) return this.cached;
    if (this.inFlight) return this.inFlight;
    const generation = this.generation;
    this.inFlight = (async () => {
      const raw = this.platform === "win32" ? await this.readWindows() : await this.readLinux();
      const result = await this.resolve(raw, generation);
      if (generation !== this.generation) return this.get();
      this.cached = result;
      this.cachedAt = Date.now();
      return result;
    })().finally(() => {
      if (generation === this.generation) this.inFlight = null;
    });
    return this.inFlight;
  }

  private async readWindows(): Promise<any> {
    // WinRT through PowerShell is slow and varies a lot (8-13 s is normal on some
    // machines): a generous timeout, with calls shared and cached.
    const { stdout, stderr, error } = await powershell(MEDIA_SESSION_SCRIPT, 18_000, { NP_SOURCE: this.preferred });
    if (error) {
      const detail = stderr.trim().split(/\r?\n/)[0];
      return { found: false, error: error.killed ? "Media detector timed out" : detail || error.message };
    }
    try {
      return JSON.parse(stdout.trim() || "{}");
    } catch (parseError) {
      return { found: false, error: (parseError as Error).message };
    }
  }

  private async readLinux(): Promise<any> {
    const run = (args: string[]) =>
      new Promise<string>((resolve) => execFile("playerctl", args, { timeout: 4000 }, (error, stdout) => resolve(error ? "" : String(stdout))));
    const players = (await run(["-l"])).split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
    if (!players.length) return { found: false, sessions: [] };
    const sessions = await Promise.all(players.map(async (appId) => ({ appId, status: (await run(["-p", appId, "status"])).trim() || "Unknown" })));
    const chosen =
      (this.preferred && players.find((p) => p.toLowerCase().includes(this.preferred))) ||
      (!this.preferred && sessions.find((s) => s.status === "Playing")?.appId) ||
      (!this.preferred ? players[0] : undefined);
    if (!chosen) return { found: false, sessions };
    const SEP = "\u001f";
    const meta = (await run(["-p", chosen, "metadata", "--format", ["{{title}}", "{{artist}}", "{{album}}", "{{mpris:length}}", "{{position}}", "{{mpris:artUrl}}"].join(SEP)])).trim().split(SEP);
    const [title = "", artist = "", album = "", length = "0", position = "0", artUrl = ""] = meta;
    return {
      found: Boolean(title),
      sessions,
      sourceAppId: chosen,
      status: sessions.find((s) => s.appId === chosen)?.status ?? "Unknown",
      title,
      artist,
      album,
      durationMs: Math.round(Number(length) / 1000) || 0,
      progressMs: Math.round(Number(position) / 1000) || 0,
      // Only web images: a file:// cover is on the Core's disk, not the app's.
      image: /^https:\/\//.test(artUrl) ? artUrl : "",
      detectionMethod: "mpris",
      fetchedAt: Date.now()
    };
  }

  private spotifyWindow(): Promise<SpotifyTrack | null> {
    if (this.platform !== "win32") return Promise.resolve(null);
    if (this.spotifyInFlight) return this.spotifyInFlight;
    this.spotifyInFlight = powershell(SPOTIFY_WINDOW_SCRIPT, 6000)
      .then(({ stdout, error }) => (error ? null : this.stabilise(parseSpotifyWindowResult(stdout))))
      .finally(() => {
        this.spotifyInFlight = null;
      });
    return this.spotifyInFlight;
  }

  private async resolve(media: any, generation: number): Promise<NowPlaying> {
    if (this.platform === "win32" && shouldTrySpotifyFallback(media, this.preferred)) {
      const spotify = await this.spotifyWindow();
      if (spotify) {
        const sessions: any[] = Array.isArray(media.sessions) ? media.sessions : media.sessions ? [media.sessions] : [];
        media = {
          ...spotify,
          found: true,
          sourceAppId: "Spotify.exe",
          status: spotify.status || "Unknown",
          sessions: [...sessions.filter((s) => !String(s?.appId || "").toLowerCase().includes("spotify")), { appId: "Spotify.exe", status: spotify.status || "Unknown" }]
        };
      }
    }
    const normalised = await this.normalise(media);
    if (generation !== this.generation) return normalised;
    const key = mediaKey(normalised);
    if (!key) {
      if (normalised.found && normalised.status && normalised.status !== "Playing") {
        this.misses = 0;
        this.clearStable();
        return { ...normalised, found: false };
      }
      // A player between songs, or one slow read: keep showing the last track briefly.
      this.misses += 1;
      if (this.stable && (Date.now() - this.stableSeenAt < TRANSIENT_MISS_GRACE_MS || this.misses < TRANSIENT_MISS_LIMIT)) {
        return { ...this.stable, cached: true, stale: true, error: normalised.error };
      }
      return normalised;
    }
    this.misses = 0;
    this.stableKey = key;
    this.stableSeenAt = Date.now();
    this.stable = { ...normalised, cached: false, stale: false };
    return this.stable;
  }

  private async normalise(media: any): Promise<NowPlaying> {
    const durationMs = Number(media.durationMs) || 0;
    const progressMs = Math.max(0, Math.min(Number(media.progressMs) || 0, durationMs || Number.MAX_SAFE_INTEGER));
    const rawSessions: any[] = Array.isArray(media.sessions) ? media.sessions : media.sessions ? [media.sessions] : [];
    const sessions = rawSessions.filter((s) => s?.appId).map((s) => ({ appId: String(s.appId), source: normaliseSourceName(String(s.appId)), status: String(s.status || "") }));
    if (sessions.length) this.lastSessions = sessions;
    const result = this.empty({
      found: Boolean(media.found),
      source: normaliseSourceName(media.sourceAppId || ""),
      sourceAppId: media.sourceAppId || "",
      status: media.status || "",
      title: media.title || "",
      artist: media.artist || "",
      album: media.album || "",
      durationMs,
      progressMs,
      image: media.image || "",
      imageSource: media.image ? "player" : "",
      sessions: sessions.length ? sessions : this.lastSessions,
      error: media.error || undefined,
      detectionMethod: media.detectionMethod || (this.platform === "win32" ? "windows-media-session" : "mpris"),
      fetchedAt: Number(media.fetchedAt) || Date.now()
    });
    const same = mediaKey(result) && mediaKey(result) === this.stableKey;
    if (same && this.stable?.image && !result.image) {
      result.image = this.stable.image;
      result.imageSource = this.stable.imageSource;
    }
    if (same && this.stable && this.stable.durationMs > 0 && !result.durationMs) result.durationMs = this.stable.durationMs;
    if (result.found && !result.image && this.options.artwork !== false) {
      const art = await this.art.find(result);
      if (art?.image) {
        result.image = art.image;
        result.imageSource = art.source;
        if (!result.durationMs && art.durationMs > 0) result.durationMs = art.durationMs;
        if (!result.album && art.album) result.album = art.album;
      }
    }
    return result;
  }

  /** Play, pause, skip and so on, sent to the player that is showing. */
  async control(action: NowPlayingAction): Promise<{ ok: boolean; appId?: string; error?: string }> {
    let result: { ok: boolean; appId?: string; error?: string };
    if (this.platform === "linux") {
      const verb = { play: "play", pause: "pause", toggle: "play-pause", next: "next", previous: "previous", stop: "stop" }[action];
      const current = this.stable?.sourceAppId;
      result = await new Promise((resolve) =>
        execFile("playerctl", [...(current ? ["-p", current] : []), verb], { timeout: 4000 }, (error) =>
          resolve(error ? { ok: false, error: error.message } : { ok: true, appId: current })
        )
      );
    } else if (this.platform === "win32") {
      const env = { NP_SOURCE: this.preferred || (this.stable?.sourceAppId.toLowerCase().includes("spotify") ? "spotify" : ""), NP_ACTION: action };
      const { stdout, error } = await powershell(MEDIA_CONTROL_SCRIPT, 15_000, env);
      try {
        result = error ? { ok: false, error: error.message } : JSON.parse(stdout.trim());
      } catch {
        result = { ok: false, error: "No answer from the media session" };
      }
      // Spotify without a session still answers the media keys.
      if (!result.ok) {
        const keys = await powershell(MEDIA_KEY_SCRIPT, 8000, { NP_ACTION: action });
        if (!keys.error) result = { ok: true, appId: "media-keys" };
      }
    } else {
      return { ok: false, error: "Now playing works on Windows and Linux." };
    }
    // The next read should show the change.
    this.cached = null;
    this.cachedAt = 0;
    return result;
  }
}
