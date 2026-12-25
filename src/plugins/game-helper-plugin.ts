import fs from "node:fs/promises";
import { z } from "zod";
import type { AiProvider } from "../ai/types.js";
import type { WinDesktop } from "../computer/win-helper.js";
import { findPlayStations, findXboxes, powerOnXbox, wakePlayStation, type PsnClient } from "../games/consoles.js";
import * as data from "../games/game-data.js";
import { runningGames } from "../games/library.js";
import type { SearxResult } from "../integrations/searxng.js";
import type { ObsIntegration } from "../integrations/obs.js";
import type { SearchBackend } from "../integrations/web-search.js";
import { snapshot } from "./computer-use-plugin.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface GameProgress {
  game: string;
  note: string;
  updatedAt: string;
}

export interface GameHelperOptions {
  ai: AiProvider;
  desk: WinDesktop;
  dataDir: string;
  search: SearchBackend;
  obs: ObsIntegration;
  psn: PsnClient;
  progress: { get(): Record<string, GameProgress>; set(value: Record<string, GameProgress>): void };
  consoles: { get(): ConsoleSettings; set(value: ConsoleSettings): void };
}

export interface ConsoleSettings {
  ps5Host?: string;
  ps5Credential?: string;
  xboxLiveId?: string;
  xboxHost?: string;
  /** The OBS source showing the console (a capture card). */
  captureSource?: string;
}

const key = (game: string) => data.simple(game);

/** OBS sources that look like a capture card or console feed. */
const CAPTURE = /capture|elgato|avermedia|hdmi|cam link|ps5|playstation|xbox|console|switch/i;

const GUIDE =
  "Answer the player's question for where they are in the game. If the best answer depends on story progress and none is saved, ask how far into the story they are, or offer to look (games.screen.look reads the PC or capture-card screen; consoles.trophies shows PlayStation trophy progress). Save what you learn with games.progress.save. Keep spoilers past their progress out unless they ask. Cite sources by number.";

/**
 * The game helper: answers "how do I make money fast" for the game being played,
 * with research, the player's saved progress and a look at their screen,
 * plus live Star Citizen, Warframe and console data.
 */
export function createGameHelperPlugin(o: GameHelperOptions): JarvisPlugin {
  const progressOf = (game: string) => o.progress.get()[key(game)];

  /** The game being talked about: named, else running on the PC, else on PlayStation, else the last one helped with. */
  async function currentGame(named?: string): Promise<{ game?: string; where?: string }> {
    if (named?.trim()) return { game: named.trim(), where: "named" };
    const running = await runningGames().catch(() => []);
    if (running[0]) return { game: running[0].name, where: "pc" };
    if (o.psn.connected) {
      const p = await o.psn.presence().catch(() => undefined);
      if (p?.playing) return { game: p.playing.name, where: p.playing.platform ?? "PlayStation" };
    }
    const last = Object.values(o.progress.get()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return last ? { game: last.game, where: "last helped with" } : {};
  }

  async function research(game: string, question: string) {
    const [wiki, web] = await Promise.all([
      data.wikiSearch(game, question).catch(() => undefined),
      o.search.configured ? o.search.search(`${game} ${question}`, { limit: 6 }).catch(() => [] as SearxResult[]) : Promise.resolve([] as SearxResult[])
    ]);
    return {
      wiki: wiki?.page ? { title: wiki.page.title, url: wiki.page.url, text: wiki.page.text.slice(0, 3500) } : undefined,
      wikiOther: wiki?.results.slice(1, 5).map((r) => r.title),
      web: web.map((r, i) => ({ n: i + 1, title: r.title, url: r.url, text: r.content?.slice(0, 400) }))
    };
  }

  async function captureSource(): Promise<string | undefined> {
    const saved = o.consoles.get().captureSource;
    if (saved) return saved;
    const { inputs } = await o.obs.call("GetInputList");
    const list = inputs as Array<{ inputName: string; inputKind: string }>;
    return (list.find((i) => /dshow_input|av_capture_input|decklink|elgato/i.test(i.inputKind) && CAPTURE.test(i.inputName)) ?? list.find((i) => /dshow_input|av_capture_input|decklink/i.test(i.inputKind)))?.inputName;
  }

  return {
    id: "game-helper",
    name: "Game helper",
    version: "0.1.0",
    description:
      "Helps with the game being played: researches answers (wiki and web), remembers how far into each game the player is, reads the PC screen or the console picture from OBS, live Star Citizen data (server status, news, ships, pledge store, LTI, CCU upgrade paths, Star-Hangar prices, UEX trade and item prices), Warframe world state and drops, and PlayStation/Xbox status.",
    tools: [
      defineTool({
        name: "games.helper.ask",
        description: `Help with a game: "how do I make money fast", "where do I find X", "how do I beat this boss". Works out which game is being played, adds the player's saved progress, and researches the wiki and the web. ${GUIDE}`,
        capability: "games.read",
        input: z.object({ question: z.string().min(2).max(500), game: z.string().max(100).optional() }),
        async execute({ question, game }) {
          const found = await currentGame(game);
          if (!found.game) return { needGame: true, guidance: "Ask which game they need help with." };
          const progress = progressOf(found.game);
          return { game: found.game, from: found.where, progress: progress?.note ?? null, progressSaved: progress?.updatedAt, ...(await research(found.game, question)), guidance: GUIDE };
        }
      }),
      defineTool({
        name: "games.progress.save",
        description: "Remember how far into a game the player is (story chapter, mission, level, rank, ship owned). Replaces the old note for that game.",
        capability: "games.read",
        input: z.object({ game: z.string().min(1).max(100), note: z.string().min(1).max(1000) }),
        async execute({ game, note }) {
          const all = o.progress.get();
          all[key(game)] = { game, note, updatedAt: new Date().toISOString() };
          o.progress.set(all);
          return { saved: true, game, note };
        }
      }),
      defineTool({
        name: "games.progress.get",
        description: "How far into a game (or every game) the player said or was seen to be.",
        capability: "games.read",
        input: z.object({ game: z.string().max(100).optional() }),
        async execute({ game }) {
          return game ? (progressOf(game) ?? { game, note: null }) : { games: Object.values(o.progress.get()) };
        }
      }),
      defineTool({
        name: "games.screen.look",
        description:
          "Look at the game on screen and answer a question about it (where they are, what mission, what is on the map). source pc reads this PC's screen; obs reads the console picture from the OBS capture-card source (for PS5, Xbox, Switch); auto picks obs when no PC game is running and a capture source exists. Needs an AI model that can see images.",
        capability: "computer.screenshot",
        input: z.object({ question: z.string().min(2).max(500), source: z.enum(["auto", "pc", "obs"]).default("auto"), obsSource: z.string().max(200).optional(), game: z.string().max(100).optional() }),
        async execute({ question, source, obsSource, game }) {
          if (!o.ai.vision) throw new Error("The AI in use cannot see images. Pick a vision model (for example qwen2.5vl in Ollama, or a cloud AI) under AI settings.");
          let use = source;
          if (use === "auto") use = !(await runningGames().catch(() => [])).length && o.obs.configured && (obsSource || (await captureSource().catch(() => undefined))) ? "obs" : "pc";
          const ask = `${game ? `The game is ${game}. ` : ""}${question}\nDescribe only what you can see.`;
          if (use === "obs") {
            const name = obsSource ? await o.obs.findInput(obsSource) : await captureSource();
            if (!name) throw new Error("No capture-card source found in OBS. Name the source, or set it under Games > Consoles.");
            const shot = await o.obs.call("GetSourceScreenshot", { sourceName: name, imageFormat: "jpg", imageWidth: 1280, imageCompressionQuality: 80 });
            const base64 = String(shot.imageData ?? "").replace(/^data:image\/\w+;base64,/, "");
            const answer = (await o.ai.vision(ask, [{ mimeType: "image/jpeg", base64 }])).content;
            return { source: `OBS: ${name}`, answer };
          }
          const snap = await snapshot(o.desk, o.dataDir, true);
          if (!snap.image) throw new Error("Could not capture the screen.");
          const base64 = (await fs.readFile(snap.image.path)).toString("base64");
          const answer = (await o.ai.vision(`${ask}\n\nText read from the screen:\n${snap.lines.map((l) => l.text).join("\n").slice(0, 4000)}`, [{ mimeType: "image/jpeg", base64 }])).content;
          return { source: `PC: ${snap.window}`, answer };
        }
      }),
      defineTool({
        name: "games.wiki",
        description: "Search a game's own wiki (No Man's Sky, Warframe, Star Citizen, GTA, Minecraft, Genshin, Star Rail, ZZZ, Wuthering Waves, Endfield, Helldivers and most others) and read the best page.",
        capability: "games.read",
        input: z.object({ game: z.string().min(1).max(100), query: z.string().min(1).max(200) }),
        async execute({ game, query }) {
          return data.wikiSearch(game, query);
        }
      }),

      // ---------------------------------------------------- Star Citizen
      defineTool({
        name: "sc.status",
        description: "Star Citizen now: RSI server status (platform, Persistent Universe, Arena Commander), the latest RSI news (comm-links), and the latest patch notes from a web search.",
        capability: "games.read",
        input: z.object({ patchNotes: z.boolean().default(true) }),
        async execute({ patchNotes }) {
          const [status, news, notes] = await Promise.all([
            data.rsiStatus().catch((e) => ({ error: (e as Error).message })),
            data.rsiNews(8).catch(() => []),
            patchNotes && o.search.configured ? o.search.search("Star Citizen patch notes site:robertsspaceindustries.com", { limit: 5, timeRange: "month" }).catch(() => []) : Promise.resolve([] as SearxResult[])
          ]);
          return { status, news, patchNotes: notes.map((r, i) => ({ n: i + 1, title: r.title, url: r.url, text: r.content?.slice(0, 300) })) };
        }
      }),
      defineTool({
        name: "sc.ship",
        description: "A Star Citizen ship: pledge price, warbond price, store items on sale (with insurance such as LTI), loaners, role, crew, cargo, flight status, and in-game buy and rent prices.",
        capability: "games.read",
        input: z.object({ name: z.string().min(1).max(100) }),
        async execute({ name }) {
          const ship = await data.findShip(name);
          if (!ship) throw new Error(`No Star Citizen ship called "${name}".`);
          return { ...ship, skus: ship.skus.filter((s) => !s.upgrade).map((s) => ({ ...s, insurance: data.insurance(s.title) })), onSaleNow: ship.skus.some((s) => s.available && !s.upgrade) };
        }
      }),
      defineTool({
        name: "sc.store",
        description: "Ships and packages on sale in the RSI pledge store now, cheapest first. lti only lists Lifetime Insurance items; warbond only lists warbond (new money) offers.",
        capability: "games.read",
        input: z.object({ lti: z.boolean().default(false), warbond: z.boolean().default(false), maxPrice: z.number().positive().optional(), limit: z.number().int().min(1).max(100).default(30) }),
        async execute({ lti, warbond, maxPrice, limit }) {
          const items = (await data.storeShips({ lti, warbond })).filter((s) => (maxPrice ? s.price <= maxPrice : true));
          return { count: items.length, items: items.slice(0, limit), note: "From the Star Citizen wiki's copy of the RSI store, updated daily." };
        }
      }),
      defineTool({
        name: "sc.ccu",
        description: "The cheapest way to upgrade (CCU) from a ship you own to the ship you want, stepping through ships with warbond or sale upgrades that save money. An estimate: check prices in the RSI store.",
        capability: "games.read",
        input: z.object({ from: z.string().min(1).max(100), to: z.string().min(1).max(100) }),
        async execute({ from, to }) {
          return data.ccuPath(await data.allShips(), from, to);
        }
      }),
      defineTool({
        name: "sc.market",
        description: "Other players' prices for Star Citizen ships, packages and upgrades on star-hangar.com (a third-party grey market), cheapest first, with LTI shown. Grey-market buys are at the buyer's own risk.",
        capability: "games.read",
        input: z.object({ query: z.string().min(2).max(100), limit: z.number().int().min(1).max(30).default(10) }),
        async execute({ query, limit }) {
          return { site: "star-hangar.com", listings: await data.starHangar(query, limit), note: "Third-party grey market; RSI does not back these sales." };
        }
      }),
      defineTool({
        name: "sc.trade",
        description: "Where to sell or buy a Star Citizen commodity or ore (Quantainium, Laranite, Agricium...) for the best price, from UEX. Raw ore sells at refineries.",
        capability: "games.read",
        input: z.object({ name: z.string().min(2).max(60) }),
        async execute({ name }) {
          return { prices: await data.commodityPrices(name), source: "uexcorp.space", tip: "For where to mine an ore, use games.wiki with game Star Citizen." };
        }
      }),
      defineTool({
        name: "sc.item",
        description: "Where to buy or sell a Star Citizen item (armour, weapons, ship components) and for how much, from UEX.",
        capability: "games.read",
        input: z.object({ name: z.string().min(2).max(80) }),
        async execute({ name }) {
          return { ...(await data.itemPrices(name)), source: "uexcorp.space" };
        }
      }),

      // ---------------------------------------------------- Warframe
      defineTool({
        name: "wf.status",
        description: "Warframe now: Cetus/Vallis/Cambion cycles, sortie, archon hunt, Baro Ki'Teer, Steel Path reward, void fissures, alerts, invasions and news.",
        capability: "games.read",
        input: z.object({ platform: z.enum(["pc", "ps4", "xb1", "swi"]).default("pc") }),
        async execute({ platform }) {
          return data.warframeStatus(platform);
        }
      }),
      defineTool({
        name: "wf.item",
        description: "A Warframe item, frame or weapon: where it and its parts drop (relics, missions) with chances, vaulted or not, and mastery rank.",
        capability: "games.read",
        input: z.object({ name: z.string().min(2).max(80) }),
        async execute({ name }) {
          return data.warframeItem(name);
        }
      }),

      // ---------------------------------------------------- consoles
      defineTool({
        name: "consoles.status",
        description: "PlayStation and Xbox: what is being played on PlayStation (PSN), and which consoles on the home network are on or in rest mode, with the app running on a PS5/PS4.",
        capability: "games.read",
        input: z.object({}),
        async execute() {
          const [psn, playstations, xboxes] = await Promise.all([
            o.psn.connected ? o.psn.presence().catch((e) => ({ error: (e as Error).message })) : Promise.resolve({ connected: false }),
            findPlayStations().catch(() => []),
            findXboxes().catch(() => [])
          ]);
          const saved = o.consoles.get();
          const ps5 = playstations.find((p) => /ps5/i.test(p.type));
          if ((ps5 && ps5.host !== saved.ps5Host) || (xboxes[0]?.liveId && xboxes[0].liveId !== saved.xboxLiveId))
            o.consoles.set({ ...saved, ...(ps5 ? { ps5Host: ps5.host } : {}), ...(xboxes[0]?.liveId ? { xboxLiveId: xboxes[0].liveId, xboxHost: xboxes[0].host } : {}) });
          return { psn, playstations, xboxes, xboxNote: xboxes.length ? undefined : "An Xbox shows here only while on or in Sleep mode. What it is playing needs a Microsoft sign-in, not set up yet." };
        }
      }),
      defineTool({
        name: "consoles.trophies",
        description: "PlayStation trophy progress: recent games with percent complete, or for one game the trophies earned (newest first) and not yet earned. Earned story trophies show how far into the story the player is.",
        capability: "games.read",
        input: z.object({ game: z.string().max(100).optional() }),
        async execute({ game }) {
          if (!o.psn.connected) throw new Error("PlayStation is not connected. Add your NPSSO code under Games > Consoles.");
          const titles = await o.psn.trophyTitles(50);
          if (!game) return { games: titles.slice(0, 20) };
          const title = data.bestMatch(titles, game, (t) => t.name);
          if (!title) return { found: false, recent: titles.slice(0, 10).map((t) => t.name) };
          const t = await o.psn.trophies(title);
          return { game: title.name, progress: title.progress, earned: t.earned.slice(0, 40), notYet: t.notYet.slice(0, 40) };
        }
      }),
      defineTool({
        name: "consoles.wake",
        description: "Turn on a console: a PS5/PS4 from rest mode (needs its Remote Play user-credential, set under Games > Consoles) or an Xbox from Sleep mode.",
        capability: "games.control",
        input: z.object({ console: z.enum(["ps5", "playstation", "xbox"]) }),
        async execute({ console }) {
          const saved = o.consoles.get();
          if (console === "xbox") {
            if (!saved.xboxLiveId) throw new Error("Jarvis has not seen the Xbox yet. Turn it on once while Jarvis runs (consoles.status finds it), with Power mode set to Sleep.");
            await powerOnXbox(saved.xboxLiveId, saved.xboxHost);
            return { sent: true, console: "Xbox", note: "Sent the power-on signal. It works when the Xbox is in Sleep mode." };
          }
          if (!saved.ps5Credential) throw new Error("Waking the PlayStation needs its Remote Play user-credential, set under Games > Consoles.");
          const host = saved.ps5Host ?? (await findPlayStations()).find((p) => /ps5/i.test(p.type))?.host ?? "255.255.255.255";
          await wakePlayStation(host, saved.ps5Credential, true);
          return { sent: true, console: "PS5", host };
        }
      }),
      defineTool({
        name: "consoles.open_game",
        description: "Asked to open or close a game on PS5 or Xbox. Sony gives apps no way to start or close a game, and Xbox needs a Microsoft sign-in that is not set up, so this explains that and wakes the console if it can.",
        capability: "games.control",
        input: z.object({ game: z.string().min(1).max(100), console: z.enum(["ps5", "playstation", "xbox"]), action: z.enum(["open", "close"]).default("open") }),
        async execute({ game, console, action }) {
          const ps = console !== "xbox";
          let woke: string | undefined;
          if (action === "open") {
            const saved = o.consoles.get();
            try {
              if (ps && saved.ps5Credential) {
                await wakePlayStation(saved.ps5Host ?? "255.255.255.255", saved.ps5Credential, true);
                woke = "Woke the PS5.";
              } else if (!ps && saved.xboxLiveId) {
                await powerOnXbox(saved.xboxLiveId, saved.xboxHost);
                woke = "Sent the Xbox power-on signal.";
              }
            } catch {
              woke = undefined;
            }
          }
          return {
            done: false,
            game,
            woke,
            reason: ps
              ? `PlayStation does not let apps ${action} games, so ${game} has to be ${action === "open" ? "started" : "closed"} with the controller or the PS App.`
              : `${action === "open" ? "Starting" : "Closing"} Xbox games needs a Microsoft sign-in, which is not set up yet. Until then use the controller or the Xbox app.`
          };
        }
      })
    ]
  };
}
