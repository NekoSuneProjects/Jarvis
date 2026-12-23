const CLIENT = 'MediaBrowser Client="Jarvis", Device="Jarvis", DeviceId="nekosune-jarvis-core", Version="0.1.0"';

export interface JellyfinItem {
  id: string;
  name: string;
  type: string;
  year?: number;
  series?: string;
  season?: number;
  episode?: number;
  runtimeMinutes?: number;
  /** How far through it is, 0-100, for something started. */
  progressPct?: number;
  played?: boolean;
}

export interface JellyfinPlayer {
  sessionId: string;
  device: string;
  client: string;
  user: string;
  nowPlaying: JellyfinItem | null;
  paused: boolean;
  positionMinutes?: number;
}

/** Jellyfin item fields to the short form the AI sees. */
export function simplifyItem(item: any): JellyfinItem {
  const ticks = Number(item.RunTimeTicks ?? 0);
  const position = Number(item.UserData?.PlaybackPositionTicks ?? 0);
  return {
    id: item.Id,
    name: item.Name,
    type: item.Type,
    ...(item.ProductionYear ? { year: item.ProductionYear } : {}),
    ...(item.SeriesName ? { series: item.SeriesName } : {}),
    ...(item.ParentIndexNumber !== undefined && item.SeriesName ? { season: item.ParentIndexNumber } : {}),
    ...(item.IndexNumber !== undefined && item.SeriesName ? { episode: item.IndexNumber } : {}),
    ...(ticks ? { runtimeMinutes: Math.round(ticks / 600_000_000) } : {}),
    ...(ticks && position ? { progressPct: Math.round((position / ticks) * 100) } : {}),
    ...(item.UserData?.Played !== undefined ? { played: Boolean(item.UserData.Played) } : {})
  };
}

export class JellyfinIntegration {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: () => string,
    /** The Jellyfin user Jarvis acts as: an id or a name. Empty means the token's own user, or the first admin. */
    private readonly user: () => string = () => ""
  ) {}

  private cachedUser?: { key: string; id: string };

  get configured() {
    return Boolean(this.baseUrl && this.apiKey());
  }

  private url(path: string) {
    return this.baseUrl.replace(/\/$/, "") + path;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
    if (!this.configured) throw new Error("Jellyfin is not configured");
    const response = await fetch(this.url(path), {
      method: init.method ?? "GET",
      headers: {
        authorization: `${CLIENT}, Token="${this.apiKey()}"`,
        "X-Emby-Token": this.apiKey(),
        ...(init.body ? { "content-type": "application/json" } : {})
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Jellyfin HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  /** Signs in with a username and password; returns the access token to keep. */
  async signIn(username: string, password: string): Promise<{ token: string; userId: string; user: string; server: string }> {
    if (!this.baseUrl) throw new Error("Set JELLYFIN_URL first");
    const response = await fetch(this.url("/Users/AuthenticateByName"), {
      method: "POST",
      headers: { authorization: CLIENT, "content-type": "application/json" },
      body: JSON.stringify({ Username: username, Pw: password }),
      signal: AbortSignal.timeout(15000)
    });
    if (response.status === 401) throw new Error("Jellyfin did not accept that username and password");
    if (!response.ok) throw new Error(`Jellyfin HTTP ${response.status}`);
    const body = (await response.json()) as any;
    return { token: body.AccessToken, userId: body.User?.Id, user: body.User?.Name, server: body.ServerId };
  }

  info() {
    return this.request("/System/Info");
  }

  async users() {
    const users = (await this.request("/Users")) as any[];
    return users.map((user) => ({
      id: user.Id,
      name: user.Name,
      admin: Boolean(user.Policy?.IsAdministrator),
      lastActive: user.LastActivityDate ?? null
    }));
  }

  /** The id of the user Jarvis acts as. */
  async userId(): Promise<string> {
    const wanted = this.user();
    const key = `${this.apiKey()}|${wanted}`;
    if (this.cachedUser?.key === key) return this.cachedUser.id;
    let id: string | undefined;
    if (/^[0-9a-f]{32}$/i.test(wanted.replace(/-/g, ""))) id = wanted;
    else {
      try {
        if (!wanted) id = (await this.request("/Users/Me"))?.Id;
      } catch {
        // An API key has no user of its own.
      }
      if (!id) {
        const users = await this.users();
        const match = wanted
          ? users.find((user) => user.name.toLowerCase() === wanted.toLowerCase())
          : users.find((user) => user.admin) ?? users[0];
        if (!match) throw new Error(wanted ? `No Jellyfin user called ${wanted}` : "Jellyfin has no users");
        id = match.id;
      }
    }
    this.cachedUser = { key, id: id! };
    return id!;
  }

  async search(query: string, limit = 20) {
    const params = new URLSearchParams({
      searchTerm: query,
      Recursive: "true",
      Limit: String(limit),
      Fields: "ProductionYear,RunTimeTicks",
      IncludeItemTypes: "Movie,Series,Episode,MusicAlbum,Audio,MusicArtist,MusicVideo,Video"
    });
    const body = await this.request(`/Users/${await this.userId()}/Items?${params}`);
    return (body.Items ?? []).map(simplifyItem);
  }

  /** The libraries, or what is inside one folder, series or season. */
  async browse(parentId?: string, limit = 50, start = 0) {
    const user = await this.userId();
    if (!parentId) {
      const views = await this.request(`/Users/${user}/Views`);
      return { items: (views.Items ?? []).map((item: any) => ({ id: item.Id, name: item.Name, type: item.CollectionType ?? item.Type })) };
    }
    const params = new URLSearchParams({
      ParentId: parentId,
      Limit: String(limit),
      StartIndex: String(start),
      SortBy: "SortName",
      Fields: "ProductionYear,RunTimeTicks"
    });
    const body = await this.request(`/Users/${user}/Items?${params}`);
    return { total: body.TotalRecordCount ?? 0, items: (body.Items ?? []).map(simplifyItem) };
  }

  async continueWatching(limit = 12) {
    const body = await this.request(`/Users/${await this.userId()}/Items/Resume?Limit=${limit}&Fields=RunTimeTicks&MediaTypes=Video`);
    return (body.Items ?? []).map(simplifyItem);
  }

  async recentlyAdded(limit = 16) {
    const items = (await this.request(`/Users/${await this.userId()}/Items/Latest?Limit=${limit}&Fields=ProductionYear,RunTimeTicks`)) as any[];
    return (items ?? []).map(simplifyItem);
  }

  async libraryStatus() {
    const [info, folders, counts, tasks] = await Promise.all([
      this.info(),
      this.request("/Library/VirtualFolders"),
      this.request("/Items/Counts"),
      this.request("/ScheduledTasks?isHidden=false").catch(() => [])
    ]);
    const scan = (tasks as any[]).find((task) => task.Key === "RefreshLibrary" || /scan media library/i.test(task.Name ?? ""));
    return {
      server: info.ServerName,
      version: info.Version,
      updateAvailable: Boolean(info.HasUpdateAvailable),
      libraries: (folders as any[]).map((folder) => ({ name: folder.Name, type: folder.CollectionType ?? "mixed", paths: folder.Locations ?? [] })),
      counts: {
        movies: counts.MovieCount,
        series: counts.SeriesCount,
        episodes: counts.EpisodeCount,
        albums: counts.AlbumCount,
        songs: counts.SongCount
      },
      scan: scan
        ? { state: scan.State, progressPct: scan.CurrentProgressPercentage ?? null, lastRun: scan.LastExecutionResult?.EndTimeUtc ?? null }
        : null
    };
  }

  async scanLibrary() {
    await this.request("/Library/Refresh", { method: "POST" });
    return { ok: true };
  }

  sessionsRaw() {
    return this.request("/Sessions");
  }

  /** Players that can be controlled remotely. */
  async players(): Promise<JellyfinPlayer[]> {
    const sessions = (await this.sessionsRaw()) as any[];
    return sessions
      .filter((session) => session.SupportsRemoteControl)
      .map((session) => ({
        sessionId: session.Id,
        device: session.DeviceName,
        client: session.Client,
        user: session.UserName ?? "",
        nowPlaying: session.NowPlayingItem ? simplifyItem(session.NowPlayingItem) : null,
        paused: Boolean(session.PlayState?.IsPaused),
        ...(session.PlayState?.PositionTicks ? { positionMinutes: Math.round(session.PlayState.PositionTicks / 600_000_000) } : {})
      }));
  }

  /** A player by session id or by (part of) its device or app name; the only or playing one if none is named. */
  async player(device?: string): Promise<JellyfinPlayer> {
    const players = await this.players();
    if (!players.length) throw new Error("No Jellyfin player is open. Start Jellyfin on the TV or phone first.");
    if (device) {
      const wanted = device.toLowerCase();
      const match =
        players.find((player) => player.sessionId === device) ??
        players.find((player) => player.device.toLowerCase() === wanted) ??
        players.find((player) => `${player.device} ${player.client}`.toLowerCase().includes(wanted));
      if (!match) throw new Error(`No Jellyfin player matches "${device}". Players: ${players.map((player) => player.device).join(", ")}`);
      return match;
    }
    const playing = players.filter((player) => player.nowPlaying);
    if (playing.length === 1) return playing[0];
    if (players.length === 1) return players[0];
    throw new Error(`Say which player: ${players.map((player) => player.device).join(", ")}`);
  }

  async play(itemIds: string[], device?: string, startMinutes?: number) {
    const player = await this.player(device);
    const params = new URLSearchParams({ playCommand: "PlayNow", itemIds: itemIds.join(",") });
    if (startMinutes) params.set("startPositionTicks", String(Math.round(startMinutes * 600_000_000)));
    await this.request(`/Sessions/${player.sessionId}/Playing?${params}`, { method: "POST" });
    return { ok: true, device: player.device };
  }

  async command(command: "Pause" | "Unpause" | "Stop" | "PlayPause" | "NextTrack" | "PreviousTrack", device?: string) {
    const player = await this.player(device);
    await this.request(`/Sessions/${player.sessionId}/Playing/${command}`, { method: "POST" });
    return { ok: true, device: player.device };
  }
}
