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
  action: "state" | "search" | "play" | "control";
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
    const mine = await Spicetify.CosmosAsync.get("https://api.spotify.com/v1/me/playlists?limit=50");
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (mine.items ?? [])
      .map((p: any) => ({ p, score: words.filter((w) => String(p.name).toLowerCase().includes(w)).length }))
      .filter((x: any) => x.score > 0)
      .sort((a: any, b: any) => b.score - a.score)
      .slice(0, limit)
      .map((x: any) => describe(x.p, "playlist"));
  }
  const found = await Spicetify.CosmosAsync.get(`https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=${kind}&limit=${limit}`);
  return (found[`${kind}s`]?.items ?? []).filter(Boolean).map((item: any) => describe(item, kind));
}

async function play(command: Command) {
  const kind = command.kind ?? "track";
  let target = command.uri ? { uri: command.uri, kind, name: command.uri } : (await search(command.query ?? "", kind, 1))[0];
  if (!target && kind === "my-playlist") target = (await search(command.query ?? "", "playlist", 1))[0];
  if (!target) return { ok: false, error: `Nothing on Spotify matched "${command.query}"` };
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
