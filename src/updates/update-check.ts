/**
 * Checks GitHub Releases for a newer NekoSune Jarvis. Only the public release list is
 * read (no account, nothing about this PC is sent beyond the request itself), at most
 * once every few hours, and the answer is cached.
 */
export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface UpdateStatus {
  enabled: boolean;
  current: string;
  latest: string | null;
  available: boolean;
  name: string | null;
  url: string | null;
  publishedAt: string | null;
  notes: string | null;
  /** The download for this computer's system, when the release has one. */
  asset: ReleaseAsset | null;
  checkedAt: string | null;
  error: string | null;
}

export interface UpdateCheckOptions {
  repo: string;
  current: string;
  enabled: () => boolean;
  platform?: NodeJS.Platform;
  arch?: string;
  intervalMs?: number;
  fetcher?: typeof fetch;
}

/** Compares versions like 2.0.0, v2.1.3 and 2.0.0-rc.1 (a pre-release is older than its release). */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core, pre] = value.trim().replace(/^v/i, "").split("-", 2);
    return { parts: core.split(".").map((part) => Number.parseInt(part, 10) || 0), pre: pre ?? "" };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length, 3); i++) {
    const diff = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (diff) return Math.sign(diff);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The release file for this system: the Setup EXE on Windows, the tar.gz on Linux. */
export function pickAsset(assets: ReleaseAsset[], platform: NodeJS.Platform, arch: string): ReleaseAsset | null {
  const find = (pattern: RegExp) => assets.find((asset) => pattern.test(asset.name)) ?? null;
  if (platform === "win32") return find(/-Setup\.exe$/i) ?? find(/Windows.*\.zip$/i);
  if (platform === "linux") return find(new RegExp(`Linux-${arch === "arm64" ? "arm64" : "x64"}\\.tar\\.gz$`, "i"));
  return null;
}

export class UpdateChecker {
  private status: UpdateStatus;
  private pending: Promise<UpdateStatus> | null = null;
  private readonly intervalMs: number;

  constructor(private readonly options: UpdateCheckOptions) {
    this.intervalMs = options.intervalMs ?? 6 * 60 * 60 * 1000;
    this.status = {
      enabled: options.enabled(),
      current: options.current,
      latest: null,
      available: false,
      name: null,
      url: null,
      publishedAt: null,
      notes: null,
      asset: null,
      checkedAt: null,
      error: null
    };
  }

  /** The cached answer, checking GitHub first when it is older than the interval (or when forced). */
  async check(force = false): Promise<UpdateStatus> {
    const enabled = this.options.enabled();
    if (!enabled) return { ...this.status, enabled: false };
    const age = this.status.checkedAt ? Date.now() - Date.parse(this.status.checkedAt) : Infinity;
    if (!force && age < this.intervalMs) return { ...this.status, enabled };
    this.pending ??= this.fetchLatest().finally(() => (this.pending = null));
    return this.pending;
  }

  private async fetchLatest(): Promise<UpdateStatus> {
    const fetcher = this.options.fetcher ?? fetch;
    try {
      const response = await fetcher(`https://api.github.com/repos/${this.options.repo}/releases/latest`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "NekoSune-Jarvis/0.1 (self-hosted assistant)" },
        signal: AbortSignal.timeout(15_000)
      });
      if (response.status === 404) throw new Error("No releases published yet");
      if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
      const release = (await response.json()) as any;
      const latest = String(release.tag_name ?? "").replace(/^v/i, "");
      const assets: ReleaseAsset[] = (release.assets ?? []).map((asset: any) => ({
        name: String(asset.name),
        url: String(asset.browser_download_url),
        size: Number(asset.size) || 0
      }));
      this.status = {
        enabled: true,
        current: this.options.current,
        latest,
        available: Boolean(latest) && compareVersions(latest, this.options.current) > 0,
        name: release.name ?? `NekoSune Jarvis ${release.tag_name}`,
        url: release.html_url ?? null,
        publishedAt: release.published_at ?? null,
        notes: typeof release.body === "string" ? release.body.slice(0, 4000) : null,
        asset: pickAsset(assets, this.options.platform ?? process.platform, this.options.arch ?? process.arch),
        checkedAt: new Date().toISOString(),
        error: null
      };
    } catch (error) {
      // Keep the last good answer; try again after the interval.
      this.status = { ...this.status, enabled: true, checkedAt: new Date().toISOString(), error: error instanceof Error ? error.message : String(error) };
    }
    return { ...this.status };
  }
}
