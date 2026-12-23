export const KODI_BUTTONS = {
  up: "Input.Up",
  down: "Input.Down",
  left: "Input.Left",
  right: "Input.Right",
  select: "Input.Select",
  back: "Input.Back",
  home: "Input.Home",
  menu: "Input.ContextMenu",
  info: "Input.Info",
  osd: "Input.ShowOSD"
} as const;
export type KodiButton = keyof typeof KODI_BUTTONS;

export type KodiMediaKind = "movie" | "episode" | "tvshow" | "song" | "album" | "artist";

const SEARCHES: Record<KodiMediaKind, { method: string; result: string; id: string; properties: string[] }> = {
  movie: { method: "VideoLibrary.GetMovies", result: "movies", id: "movieid", properties: ["year", "runtime"] },
  tvshow: { method: "VideoLibrary.GetTVShows", result: "tvshows", id: "tvshowid", properties: ["year"] },
  episode: { method: "VideoLibrary.GetEpisodes", result: "episodes", id: "episodeid", properties: ["showtitle", "season", "episode"] },
  song: { method: "AudioLibrary.GetSongs", result: "songs", id: "songid", properties: ["artist", "album"] },
  album: { method: "AudioLibrary.GetAlbums", result: "albums", id: "albumid", properties: ["artist", "year"] },
  artist: { method: "AudioLibrary.GetArtists", result: "artists", id: "artistid", properties: [] }
};

export class KodiIntegration {
  private id = 1;

  constructor(private readonly endpoint: string, private readonly username: string, private readonly password: () => string) {}

  get configured() {
    return Boolean(this.endpoint);
  }

  async call(method: string, params: unknown = {}): Promise<any> {
    if (!this.configured) throw new Error("Kodi is not configured");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.username || this.password()) {
      headers.authorization = `Basic ${Buffer.from(`${this.username}:${this.password()}`).toString("base64")}`;
    }
    const response = await fetch(this.endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: this.id++, method, params }),
      signal: AbortSignal.timeout(15000)
    });
    if (response.status === 401) throw new Error("Kodi refused the username or password (KODI_USERNAME, KODI_PASSWORD)");
    if (!response.ok) throw new Error(`Kodi HTTP ${response.status}`);
    const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
    if (body.error) throw new Error(`Kodi: ${body.error.message ?? JSON.stringify(body.error)}`);
    return body.result;
  }

  properties() {
    return this.call("Application.GetProperties", { properties: ["volume", "muted", "name", "version"] });
  }

  players(): Promise<Array<{ playerid: number; type: string }>> {
    return this.call("Player.GetActivePlayers");
  }

  /** The given player, else the video player, else whichever is active. */
  async playerId(playerId?: number): Promise<number> {
    if (playerId !== undefined) return playerId;
    const players = await this.players();
    if (!players.length) throw new Error("Nothing is playing on Kodi");
    return (players.find((player) => player.type === "video") ?? players[0]).playerid;
  }

  async playPause(playerId?: number, play?: boolean) {
    return this.call("Player.PlayPause", { playerid: await this.playerId(playerId), play: play ?? "toggle" });
  }

  async stop(playerId?: number) {
    return this.call("Player.Stop", { playerid: await this.playerId(playerId) });
  }

  volume(volume: number) {
    return this.call("Application.SetVolume", { volume: Math.round(Math.max(0, Math.min(100, volume))) });
  }

  /** Volume up or down by a step, or mute. */
  async adjustVolume(change: "up" | "down" | "mute" | "unmute") {
    if (change === "mute" || change === "unmute") return { muted: await this.call("Application.SetMute", { mute: change === "mute" }) };
    return { volume: await this.call("Application.SetVolume", { volume: change === "up" ? "increment" : "decrement" }) };
  }

  press(button: KodiButton) {
    return this.call(KODI_BUTTONS[button]);
  }

  async search(query: string, kind: KodiMediaKind, limit = 20) {
    const search = SEARCHES[kind];
    const field = kind === "artist" ? "artist" : kind === "album" ? "album" : "title";
    const result = await this.call(search.method, {
      filter: { field, operator: "contains", value: query },
      properties: search.properties,
      limits: { start: 0, end: limit },
      sort: { method: "label", ignorearticle: true }
    });
    return (result?.[search.result] ?? []).map((item: any) => ({
      kind,
      id: item[search.id],
      title: item.label,
      ...Object.fromEntries(search.properties.filter((property) => item[property] !== undefined && item[property] !== "").map((property) => [property, item[property]]))
    }));
  }

  /** Plays a library item, or a file path or URL Kodi can open. */
  async open(target: { kind: Exclude<KodiMediaKind, "tvshow">; id: number } | { file: string }, resume = true) {
    const item = "file" in target ? { file: target.file } : { [SEARCHES[target.kind].id]: target.id };
    await this.call("Player.Open", { item, options: { resume } });
    return { ok: true };
  }

  async nowPlaying() {
    const players = await this.players();
    if (!players.length) return { playing: false };
    const playerid = (players.find((player) => player.type === "video") ?? players[0]).playerid;
    const [item, properties] = await Promise.all([
      this.call("Player.GetItem", { playerid, properties: ["title", "showtitle", "season", "episode", "artist", "album", "year"] }),
      this.call("Player.GetProperties", { playerid, properties: ["time", "totaltime", "percentage", "speed"] })
    ]);
    const clock = (time: any) =>
      time ? [time.hours, time.minutes, time.seconds].map((part: number, index: number) => (index ? String(part).padStart(2, "0") : String(part))).join(":") : undefined;
    const current = item?.item ?? {};
    return {
      playing: true,
      paused: properties.speed === 0,
      playerId: playerid,
      type: current.type,
      title: current.title || current.label,
      ...(current.showtitle ? { show: current.showtitle, season: current.season, episode: current.episode } : {}),
      ...(current.artist?.length ? { artist: current.artist.join(", "), album: current.album } : {}),
      position: clock(properties.time),
      length: clock(properties.totaltime),
      progressPct: Math.round(properties.percentage ?? 0)
    };
  }
}
