/**
 * Jarvis for Spotify: a Spicetify extension that lets Jarvis play what you ask for
 * ("play Livin' on a Prayer by Bon Jovi", "queue some Daft Punk", "play my workout
 * playlist") and control Spotify, using Spotify's own sign-in in the app, so no
 * Spotify developer app or OAuth is needed.
 *
 * It connects to the Jarvis Core on this PC over a WebSocket and only does what
 * the Core asks: search, play, queue and player controls. Nothing leaves the PC
 * except Spotify's own requests.
 *
 * Install: the Media Centre page in Jarvis installs it, or copy dist/jarvis.js to
 * %APPDATA%\spicetify\Extensions, then run
 *   spicetify config extensions jarvis.js
 *   spicetify apply
 */

declare const Spicetify: any;

const VERSION = "__JARVIS_EXT_VERSION__";
// Filled in when Jarvis installs the extension; a copy from GitHub asks for the pairing code instead.
const BAKED_URL = "__JARVIS_URL__";
const BAKED_TOKEN = "__JARVIS_TOKEN__";
const DEFAULT_URL = "ws://127.0.0.1:3000/api/v1/spicetify/ws";

type Kind = "track" | "album" | "artist" | "playlist" | "my-playlist";

interface Command {
  id: string;
  type: "command";
  action: "state" | "search" | "play" | "control" | "diagnose";
  query?: string;
  uri?: string;
  kind?: Kind;
  queue?: boolean;
  limit?: number;
  control?: string;
  value?: number | boolean;
}

const baked = (value: string) => (value.startsWith("__JARVIS_") ? "" : value);
const settings = () => ({
  url: localStorage.getItem("jarvis:url") || baked(BAKED_URL) || DEFAULT_URL,
  token: localStorage.getItem("jarvis:token") || baked(BAKED_TOKEN)
});

let socket: WebSocket | null = null;
let retry = 2000;
let asked = false;

function state() {
  const data = Spicetify.Player.data;
  const item = data?.item;
  return {
    playing: data ? !data.isPaused : false,
    track: item?.name ?? null,
    artists: (item?.artists ?? []).map((a: any) => a.name),
    album: item?.album?.name ?? null,
    uri: item?.uri ?? null,
    durationMs: item?.duration?.milliseconds ?? data?.duration ?? null,
    positionMs: safe(() => Spicetify.Player.getProgress()),
    volume: safe(() => Spicetify.Player.getVolume()),
    shuffle: safe(() => Spicetify.Player.getShuffle()),
    repeat: safe(() => Spicetify.Player.getRepeat()),
    liked: safe(() => Spicetify.Player.getHeart())
  };
}

function safe<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function send(message: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

const describe = (item: any, kind: string) => ({
  kind,
  uri: item.uri,
  name: item.name,
  artists: (item.artists ?? []).map((a: any) => a.name),
  album: item.album?.name,
  owner: item.owner?.display_name
});

async function search(query: string, kind: Kind, limit = 5) {
  if (kind === "my-playlist") {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (await myPlaylists())
      .map((p: any) => ({ p, score: words.filter((w) => String(p.name).toLowerCase().includes(w)).length }))
      .filter((x: any) => x.score > 0)
      .sort((a: any, b: any) => b.score - a.score)
      .slice(0, limit)
      .map((x: any) => (x.p.kind ? x.p : describe(x.p, "playlist")));
  }
  const problems: string[] = [];
  // Spotify's own search, the one its search page uses. The public Web API is often refused inside the app now.
  try {
    const found = await graphSearch(query, kind, limit);
    if (found.length) return found;
  } catch (error) {
    problems.push(`app search: ${String((error as Error)?.message ?? error)}`);
  }
  try {
    const found = await Spicetify.CosmosAsync.get(`https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=${kind}&limit=${limit}`);
    if (found?.error || Number(found?.code) >= 400) throw new Error(found.error?.message || (Number(found.code) === 429 ? "Spotify is refusing these requests right now (429)" : `status ${found.code}`));
    const items = (found?.[`${kind}s`]?.items ?? []).filter(Boolean).map((item: any) => describe(item, kind));
    if (items.length) return items;
  } catch (error) {
    problems.push(`Web API: ${String((error as Error)?.message ?? error)}`);
  }
  if (problems.length === 2) throw new Error(`Spotify search failed (${problems.join("; ")})`);
  return [];
}

/** What search looks like in this Spotify version, for fixing search when Spotify changes it. */
async function diagnose(query: string) {
  const graph = (Spicetify as any).GraphQL;
  const shape = (value: any, depth = 0): any => {
    if (depth > 5 || value === null || typeof value !== "object") return typeof value === "string" ? value.slice(0, 60) : value;
    if (Array.isArray(value)) return [value.length, ...value.slice(0, 1).map((v) => shape(v, depth + 1))];
    return Object.fromEntries(Object.entries(value).slice(0, 12).map(([k, v]) => [k, shape(v, depth + 1)]));
  };
  const attempt = async (run: () => Promise<any>) => {
    try {
      return shape(await run());
    } catch (error) {
      return { failed: String((error as Error)?.message ?? error) };
    }
  };
  return {
    definitions: Object.keys(graph?.Definitions ?? {}).filter((k) => /search/i.test(k)),
    graph: Object.fromEntries(
      await Promise.all(SEARCH_QUERIES.filter((name) => graph?.Definitions?.[name]).map(async (name) => [name, await attempt(() => graph.Request(graph.Definitions[name], searchVariables(query, 2)))]))
    ),
    found: await attempt(() => graphSearch(query, "track", 3)),
    webApi: await attempt(() => Spicetify.CosmosAsync.get(`https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=1`))
  };
}

/** The user's own playlists, from the app's library (the Web API version is often refused now). */
async function myPlaylists(): Promise<any[]> {
  const rootlist = (Spicetify as any).Platform?.RootlistAPI;
  if (rootlist?.getContents) {
    try {
      const contents = await rootlist.getContents({ flatten: true });
      const items = collectItems(contents?.items ?? contents, "playlist", 500);
      if (items.length) return items;
    } catch {
      // fall back to the Web API below
    }
  }
  const mine = await Spicetify.CosmosAsync.get("https://api.spotify.com/v1/me/playlists?limit=50");
  if (Number(mine?.code) >= 400) throw new Error("Spotify would not list your playlists right now");
  return mine?.items ?? [];
}

const SEARCH_QUERIES = ["searchDesktop", "searchModalResults", "searchSuggestions"];

const searchVariables = (query: string, limit: number) => ({
  searchTerm: query,
  query,
  offset: 0,
  limit: Math.max(limit, 10),
  numberOfTopResults: 10,
  includeAudiobooks: false,
  includeArtistHasConcertsField: false,
  includePreReleases: false,
  includeLocalConcertsField: false,
  includeAuthors: false,
  includeEpisodeContentRatingsV2: false
});

const SECTIONS: Record<string, string> = { track: "tracksV2", album: "albumsV2", artist: "artists", playlist: "playlists" };

async function graphSearch(query: string, kind: Exclude<Kind, "my-playlist">, limit: number) {
  const graph = (Spicetify as any).GraphQL;
  // Spotify renames these between versions: use whichever this one has.
  const names = SEARCH_QUERIES.filter((name) => graph?.Definitions?.[name]);
  if (!graph?.Request || !names.length) throw new Error("not available in this Spotify version");
  let lastError = "";
  for (const name of names) {
    const response = await graph.Request(graph.Definitions[name], searchVariables(query, limit)).catch((error: unknown) => ({ errors: [{ message: String((error as Error)?.message ?? error) }] }));
    if (!response?.data) {
      lastError = `${name}: ${response?.errors?.[0]?.message ?? "no answer"}`;
      continue;
    }
    const root = response.data.searchV2 ?? response.data;
    const found = collectItems(root?.[SECTIONS[kind]] ?? root, kind, limit);
    if (found.length) return found;
  }
  if (lastError) throw new Error(lastError);
  return [];
}

/** Pulls the results of one kind out of a search answer, whatever shape Spotify gives it this month. */
function collectItems(tree: unknown, kind: string, limit: number) {
  const out: ReturnType<typeof describe>[] = [];
  const seen = new Set<string>();
  const prefix = `spotify:${kind}:`;
  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== "object" || depth > 8 || out.length >= limit) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1);
      return;
    }
    if (typeof node.uri === "string" && node.uri.startsWith(prefix) && !seen.has(node.uri)) {
      const name = node.name ?? node.profile?.name;
      if (name) {
        seen.add(node.uri);
        out.push({
          kind,
          uri: node.uri,
          name,
          artists: (node.artists?.items ?? node.artists ?? []).map((a: any) => a?.profile?.name ?? a?.name).filter(Boolean),
          album: node.albumOfTrack?.name ?? node.album?.name,
          owner: node.ownerV2?.data?.name ?? node.owner?.display_name
        });
        return;
      }
    }
    for (const value of Object.values(node)) walk(value, depth + 1);
  };
  walk(tree, 0);
  return out;
}

async function play(command: Command) {
  const kind = command.kind ?? "track";
  let target = command.uri ? { uri: command.uri, kind, name: command.uri } : (await search(command.query ?? "", kind, 1))[0];
  if (!target && kind === "my-playlist") target = (await search(command.query ?? "", "playlist", 1))[0];
  if (!target) return { ok: false, error: `Nothing on Spotify matched "${command.query}". Try the song and artist, like "Bangarang Skrillex".` };
  if (command.queue) {
    if (!String(target.uri).startsWith("spotify:track:")) return { ok: false, error: "Only songs can be added to the queue" };
    await Spicetify.addToQueue([{ uri: target.uri }]);
  } else {
    await Spicetify.Player.playUri(target.uri);
  }
  return { ok: true, played: target, queued: Boolean(command.queue) };
}

async function control(name: string, value?: number | boolean) {
  const P = Spicetify.Player;
  switch (name) {
    case "play": P.play(); break;
    case "pause": P.pause(); break;
    case "toggle": P.togglePlay(); break;
    case "next": P.next(); break;
    case "previous": P.back(); break;
    case "shuffle": P.setShuffle(value === undefined ? !P.getShuffle() : Boolean(value)); break;
    case "repeat": P.setRepeat(typeof value === "number" ? value : (P.getRepeat() + 1) % 3); break;
    case "volume": P.setVolume(Math.max(0, Math.min(1, Number(value ?? 0.5)))); break;
    case "like": P.setHeart(value === undefined ? !P.getHeart() : Boolean(value)); break;
    case "seek": P.seek(Number(value ?? 0)); break;
    default: return { ok: false, error: `Unknown control "${name}"` };
  }
  await new Promise((r) => setTimeout(r, 300));
  return { ok: true };
}

async function handle(command: Command) {
  try {
    let result: Record<string, unknown>;
    if (command.action === "state") result = { ok: true };
    else if (command.action === "search") result = { ok: true, results: await search(command.query ?? "", command.kind ?? "track", command.limit ?? 5) };
    else if (command.action === "play") result = await play(command);
    else if (command.action === "diagnose") result = { ok: true, ...(await diagnose(command.query ?? "bangarang")) };
    else if (command.action === "control") result = await control(command.control ?? "", command.value);
    else result = { ok: false, error: "Unknown action" };
    send({ type: "result", id: command.id, ...result, state: state() });
  } catch (error) {
    send({ type: "result", id: command.id, ok: false, error: String((error as Error)?.message ?? error), state: state() });
  }
}

/** Asks for the pairing code shown in Jarvis (Media Centre > Spotify). */
function askForCode(reason: string) {
  if (asked) return;
  asked = true;
  const box = document.createElement("div");
  box.innerHTML = `<p style="margin-bottom:8px">${reason}</p><p style="margin-bottom:8px">Open Jarvis: <b>Media Centre &gt; Spotify</b> and copy the pairing code.</p>`;
  const input = document.createElement("input");
  input.placeholder = "Pairing code";
  input.style.cssText = "width:100%;padding:8px;margin-bottom:8px;color:#000";
  const urlInput = document.createElement("input");
  urlInput.value = settings().url;
  urlInput.style.cssText = "width:100%;padding:8px;margin-bottom:8px;color:#000;font-size:11px";
  const button = document.createElement("button");
  button.textContent = "Connect";
  button.style.cssText = "padding:8px 16px;border-radius:16px;background:#1db954;color:#000;border:0";
  button.onclick = () => {
    if (input.value.trim()) localStorage.setItem("jarvis:token", input.value.trim());
    if (urlInput.value.trim()) localStorage.setItem("jarvis:url", urlInput.value.trim());
    Spicetify.PopupModal.hide();
    asked = false;
    retry = 2000;
    connect();
  };
  box.append(input, urlInput, button);
  Spicetify.PopupModal.display({ title: "Connect Spotify to Jarvis", content: box });
}

function connect() {
  const { url, token } = settings();
  if (!token) {
    askForCode("Jarvis needs a pairing code once to control Spotify.");
    return;
  }
  try {
    socket?.close();
  } catch {
    // Already closed.
  }
  const ws = new WebSocket(`${url}?token=${encodeURIComponent(token)}`);
  socket = ws;
  ws.onopen = () => {
    retry = 2000;
    send({ type: "hello", version: VERSION, state: state() });
  };
  ws.onmessage = (event) => {
    try {
      const message = JSON.parse(String(event.data));
      if (message.type === "command") void handle(message);
    } catch {
      // Not for us.
    }
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    if (event.code === 4001) {
      localStorage.removeItem("jarvis:token");
      askForCode("The pairing code was not accepted.");
      return;
    }
    // Jarvis not running yet: keep trying, slowly.
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 30_000);
  };
}

function main() {
  Spicetify.Player.addEventListener("songchange", () => send({ type: "state", state: state() }));
  Spicetify.Player.addEventListener("onplaypause", () => send({ type: "state", state: state() }));
  try {
    new Spicetify.Menu.Item("Jarvis connection", false, () => {
      asked = false;
      askForCode(socket?.readyState === WebSocket.OPEN ? "Connected to Jarvis. Enter a new code to change it." : "Not connected to Jarvis.");
    }).register();
  } catch {
    // Older Spicetify without menus.
  }
  connect();
}

(function init() {
  if (!Spicetify?.Player?.data && !Spicetify?.Player?.addEventListener) {
    setTimeout(init, 300);
    return;
  }
  if (!Spicetify.CosmosAsync || !Spicetify.PopupModal) {
    setTimeout(init, 300);
    return;
  }
  main();
})();
