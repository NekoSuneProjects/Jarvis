import fs from "node:fs/promises";
import { z } from "zod";
import { closeGame, findGame, installedGames, launchGame, startMenuApps, type CustomGame } from "../games/library.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

/** Opening and closing PC games by name, from every launcher. */
export function createGameLibraryPlugin(customGames: { get(): CustomGame[]; set(games: CustomGame[]): void }): JarvisPlugin {
  const find = async (name: string, startMenu = true) => {
    const games = await installedGames();
    const game = findGame(games, name) ?? (startMenu ? findGame(await startMenuApps(), name) : undefined);
    if (!game) throw new Error(`No installed game called "${name}". games.library lists them; games.add adds one that is not found.`);
    return game;
  };
  return {
    id: "game-library",
    name: "Game library",
    version: "0.1.0",
    description: "Finds games installed with Steam, Epic, the RSI Launcher (Star Citizen), Ubisoft Connect, the EA app, GOG, the Microsoft Store and Xbox app (Minecraft, Sea of Thieves), their own launchers (Genshin, Star Rail, ZZZ, Wuthering Waves, Endfield) and the Start menu, and opens or closes them.",
    tools: [
      defineTool({
        name: "games.library",
        description: "Every game installed on this PC and where it comes from (Steam, Epic, RSI, Ubisoft, EA, GOG, Microsoft Store, own launcher, added by hand).",
        capability: "games.read",
        input: z.object({ refresh: z.boolean().default(false) }),
        async execute({ refresh }) {
          const games = await installedGames(refresh);
          return { count: games.length, games: games.map((g) => ({ name: g.name, store: g.store })) };
        }
      }),
      defineTool({
        name: "games.open",
        description:
          "Open a PC game by name ('Star Citizen', 'GTA 5', 'Minecraft', 'Genshin'). Star Citizen opens the RSI Launcher and presses LAUNCH GAME (it stops and says so if the launcher wants an update or sign-in first).",
        capability: "computer.open_app",
        input: z.object({ name: z.string().trim().min(1).max(100) }),
        async execute({ name }) {
          const game = await find(name);
          return { game: game.name, store: game.store, ...(await launchGame(game)) };
        }
      }),
      defineTool({
        name: "games.close",
        description: "Close a running PC game by name: asks it to close, and ends it if it has not after a few seconds. Unsaved progress may be lost, so only when the owner asks.",
        capability: "games.control",
        input: z.object({ name: z.string().trim().min(1).max(100) }),
        async execute({ name }) {
          const game = await find(name, false);
          const result = await closeGame(game);
          return { game: game.name, ...result, note: result.closed.length ? undefined : `${game.name} does not seem to be running` };
        }
      }),
      defineTool({
        name: "games.add",
        description: "Add a game Jarvis does not find by itself (any program), so it can be opened and closed by name.",
        capability: "games.manage",
        input: z.object({ name: z.string().trim().min(1).max(100), exe: z.string().trim().min(4).max(500).describe("Full path to the game's .exe"), args: z.array(z.string()).max(20).optional() }),
        async execute({ name, exe, args }) {
          if (!(await fs.stat(exe).then((s) => s.isFile(), () => false))) throw new Error(`No program at ${exe}`);
          const games = customGames.get().filter((g) => g.name.toLowerCase() !== name.toLowerCase());
          customGames.set([...games, { name, exe, args }]);
          await installedGames(true);
          return { ok: true, added: name };
        }
      }),
      defineTool({
        name: "games.remove",
        description: "Remove a game that was added by hand.",
        capability: "games.manage",
        input: z.object({ name: z.string().trim().min(1).max(100) }),
        async execute({ name }) {
          const before = customGames.get();
          customGames.set(before.filter((g) => g.name.toLowerCase() !== name.toLowerCase()));
          await installedGames(true);
          return { ok: true, removed: before.length - customGames.get().length };
        }
      })
    ]
  };
}
