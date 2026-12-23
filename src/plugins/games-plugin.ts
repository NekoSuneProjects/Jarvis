import { z } from "zod";
import { findStarCitizenKeymaps, type GameAction, type GameAssistant } from "../games/game-assistant.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const actionSchema: z.ZodType<GameAction> = z.lazy(() =>
  z.union([
    z.object({ type: z.literal("key"), key: z.string().min(1) }),
    z.object({ type: z.literal("hotkey"), keys: z.array(z.string().min(1)).min(1).max(5) }),
    z.object({ type: z.literal("hold"), key: z.string().min(1), duration: z.number().min(0.05).max(10).optional() }),
    z.object({ type: z.literal("hold_combo"), keys: z.array(z.string().min(1)).min(1).max(5), duration: z.number().min(0.05).max(10).optional() }),
    z.object({ type: z.literal("mouse"), button: z.enum(["left", "right", "middle"]).optional() }),
    z.object({ type: z.literal("scroll"), direction: z.enum(["up", "down"]).optional(), amount: z.number().int().min(1).max(20).optional() }),
    z.object({ type: z.literal("multi_action"), actions: z.array(actionSchema).min(1).max(12) }),
    z.object({ type: z.literal("say") })
  ])
) as z.ZodType<GameAction>;

export function createGamesPlugin(games: GameAssistant): JarvisPlugin {
  const gameOrThrow = async (id?: string) => {
    const game = await games.activeGame(id);
    if (!game) throw new Error(id ? `No game called ${id}. Games: ${games.listGames().map((g) => g.id).join(", ")}` : "No supported game is running. Name the game to set it up anyway.");
    return game;
  };
  return {
    id: "games",
    name: "Game Assistant",
    version: "0.1.0",
    description: "Voice commands for games, such as Star Citizen: request landing from ATC, landing gear, quantum drive, shields, power and more, using the player's own keybinds.",
    tools: [
      defineTool({
        name: "game.status",
        description: "Which supported game is running, its profile (ship or on foot), and which keybind file is in use. Lists the games Jarvis supports.",
        capability: "games.read",
        input: z.object({ game: z.string().optional() }),
        async execute({ game }) {
          const state = await games.state(game);
          return {
            active: state.game ? { id: state.game.id, name: state.game.name, running: state.isRunning, profile: state.profile, profiles: Object.keys(state.game.profiles ?? {}), profileLabels: state.game.profileLabels ?? {}, hint: state.game.hint ?? null, features: state.game.features ?? ["voice-commands"] } : null,
            // Playing something Jarvis has no commands for yet.
            other: state.other ?? null,
            keymap: state.keymap,
            boundFromKeymap: state.boundFromKeymap,
            games: games.listGames()
          };
        }
      }),
      defineTool({
        name: "game.commands",
        description: "The voice commands for the running game (or the one named), with the keys each presses. Filter by words or category such as atc, ship_flight, power, mining.",
        capability: "games.read",
        input: z.object({ game: z.string().optional(), search: z.string().optional(), category: z.string().optional(), limit: z.number().int().min(1).max(300).default(80) }),
        async execute({ game, search, category, limit }) {
          const found = await gameOrThrow(game);
          const words = search?.toLowerCase();
          const list = games.commandList(found).filter((c) => (!category || c.category === category) && (!words || c.phrase.includes(words) || c.aliases.some((a) => a.includes(words))));
          return { game: found.name, profile: games.profileOf(found), total: list.length, commands: list.slice(0, limit) };
        }
      }),
      defineTool({
        name: "game.run",
        description: "Do something in the running game by its voice command, such as 'request landing', 'landing gear', 'power on', 'quantum drive', 'deploy countermeasures'. Presses the game's key only while the game is the active window.",
        capability: "games.control",
        input: z.object({ command: z.string().min(1).max(200), game: z.string().optional(), waitForFocusSeconds: z.number().min(0).max(15).default(0) }),
        async execute({ command, game, waitForFocusSeconds }) {
          return games.run(command, { gameId: game, requireMatch: true, waitForFocusMs: waitForFocusSeconds * 1000 });
        }
      }),
      defineTool({
        name: "game.profile",
        description: "Switch the game's command set, such as Star Citizen's ship (flight) or fps (on foot).",
        capability: "games.control",
        input: z.object({ profile: z.string().min(1), game: z.string().optional() }),
        async execute({ profile, game }) {
          const found = await gameOrThrow(game);
          games.setProfile(found, profile);
          return { ok: true, game: found.name, profile };
        }
      }),
      defineTool({
        name: "game.keymap",
        description: "Star Citizen keybind files found on this PC, or choose which one Jarvis reads keys from (path, or 'none' for the default keys). Jarvis reads the newest by default.",
        capability: "games.manage",
        input: z.object({ use: z.string().optional(), game: z.string().default("star-citizen") }),
        async execute({ use, game }) {
          const found = await gameOrThrow(game);
          if (use !== undefined) games.setKeymap(found, use);
          const state = await games.state(found.id);
          return { using: state.keymap, boundFromKeymap: state.boundFromKeymap, files: findStarCitizenKeymaps().map((f) => ({ ...f, modified: new Date(f.modified).toISOString() })) };
        }
      }),
      defineTool({
        name: "game.command.save",
        description: "Teach a new voice command for a game ('when I say open the doors press K'), or change one. Keys use names like k, lalt+n, f1, numpad1, space.",
        capability: "games.manage",
        input: z.object({
          phrase: z.string().min(2).max(120),
          action: actionSchema,
          response: z.array(z.string().max(200)).max(6).default([]),
          aliases: z.array(z.string().max(120)).max(10).default([]),
          game: z.string().optional()
        }),
        async execute({ phrase, action, response, aliases, game }) {
          const found = await gameOrThrow(game);
          games.saveCommand(found, phrase, action, response, aliases);
          return { ok: true, game: found.name, phrase };
        }
      }),
      defineTool({
        name: "game.command.remove",
        description: "Remove a voice command you taught for a game.",
        capability: "games.manage",
        input: z.object({ phrase: z.string().min(1), game: z.string().optional() }),
        async execute({ phrase, game }) {
          const found = await gameOrThrow(game);
          return { removed: games.removeCommand(found, phrase) };
        }
      })
    ]
  };
}
