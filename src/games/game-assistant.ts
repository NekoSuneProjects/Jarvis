import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { pressChord, SCAN_CODES, type WinDesktop } from "../computer/win-helper.js";

/**
 * Voice commands for games: say "landing gear" or "request landing" and the
 * matching key goes to the game, with a spoken reply. Command packs use the
 * CachePilot format (https://github.com/cachenetworks/CachePilot); for Star
 * Citizen, the player's own keybinds (actionmaps.xml or an exported mapping)
 * replace the defaults.
 */

export type GameAction =
  | { type: "key"; key: string }
  | { type: "hotkey"; keys: string[] }
  | { type: "hold"; key: string; duration?: number }
  | { type: "hold_combo"; keys: string[]; duration?: number }
  | { type: "mouse"; button?: "left" | "right" | "middle" }
  | { type: "scroll"; direction?: "up" | "down"; amount?: number }
  | { type: "multi_action"; actions: GameAction[] }
  | { type: "say" }
  | { type: "unbound"; note?: string }
  | { type: "profile_switch"; profile: string }
  | { type: "confirm_code"; code_length?: number; confirm_timeout?: number; deferred_type: string; key?: string; keys?: string[]; duration?: number; confirm_response?: string | string[] };

export interface GameCommand {
  phrase: string;
  category: string;
  action: GameAction & Record<string, unknown>;
  aliases: string[];
  response: string[];
  /** The game's own action name, such as v_atc_request_landing. */
  gameAction?: string;
  global: boolean;
  custom: boolean;
}

export interface GameDefinition {
  id: string;
  name: string;
  processes: string[];
  keymap?: string;
  defaultProfile?: string;
  profiles?: Record<string, string[]>;
  folder: string;
  /** What the game page says about it (how to use it, what it needs). */
  hint?: string;
  /** What Jarvis can do in it: voice-commands, profiles, keymap, atc... The page shows only these. */
  features?: string[];
  /** Names for the profiles, such as {"ship": "In a ship", "fps": "On foot"}. */
  profileLabels?: Record<string, string>;
}

/** A game being played that Jarvis has no commands for yet. */
export interface OtherGame {
  name: string;
  process: string;
  path: string;
}

/** Folders games install to, so a game Jarvis does not support yet is still recognised. */
const GAME_FOLDERS = /\\(steamapps\\common|epic games|gog galaxy\\games|gog games|riot games|ubisoft game launcher\\games|ea games|origin games|xboxgames|windowsapps\\[^\\]*(game|xbox)[^\\]*|roberts space industries|games)\\/i;
const LAUNCHERS = /^(steam|steamwebhelper|epicgameslauncher|galaxyclient|riotclientservices|upc|ubisoftconnect|eadesktop|origin|battle\.net|xboxapp|gamebar|explorer)$/i;

/** The game a foreground program belongs to, if it looks like one. */
export function otherGameFrom(fg: { process?: string; title?: string; path?: string }): OtherGame | null {
  const file = String(fg.path ?? "");
  const process = String(fg.process ?? "");
  if (!file || !GAME_FOLDERS.test(file) || LAUNCHERS.test(process)) return null;
  const steam = /\\steamapps\\common\\([^\\]+)/i.exec(file)?.[1];
  const title = String(fg.title ?? "").trim();
  return { name: steam ?? (title && title.length < 60 ? title : process), process, path: file };
}

// ------------------------------------------------------------ key names

/** CachePilot (pydirectinput) and Star Citizen key names, in Jarvis's chord names. */
const KEY_ALIASES: Record<string, string> = {
  leftalt: "lalt", altleft: "lalt", rightalt: "ralt", altright: "ralt",
  leftctrl: "lctrl", ctrlleft: "lctrl", rightctrl: "rctrl", ctrlright: "rctrl",
  leftshift: "lshift", shiftleft: "lshift", rightshift: "rshift", shiftright: "rshift",
  multiply: "numpad*", add: "numpadplus", subtract: "numpad-", divide: "numpad/", decimal: "numpad.",
  num0: "numpad0", num1: "numpad1", num2: "numpad2", num3: "numpad3", num4: "numpad4",
  num5: "numpad5", num6: "numpad6", num7: "numpad7", num8: "numpad8", num9: "numpad9",
  np_0: "numpad0", np_1: "numpad1", np_2: "numpad2", np_3: "numpad3", np_4: "numpad4",
  np_5: "numpad5", np_6: "numpad6", np_7: "numpad7", np_8: "numpad8", np_9: "numpad9",
  np_add: "numpadplus", np_subtract: "numpad-", np_multiply: "numpad*", np_divide: "numpad/",
  np_decimal: "numpad.", np_enter: "numpadenter", tilde: "`", grave: "`", lbracket: "[",
  rbracket: "]", semicolon: ";", apostrophe: "'", quote: "'", comma: ",", period: ".",
  slash: "/", backslash: "\\", pageup: "pgup", pagedown: "pgdn", esc: "esc", del: "delete", ins: "insert"
};

export function gameKey(name: string): string {
  const key = name.trim().toLowerCase();
  return KEY_ALIASES[key] ?? key;
}

/**
 * A Star Citizen input such as "kb1_lalt+n" or "mo1_wheel_up" as a command
 * action; null for joystick, gamepad or deliberately empty binds.
 */
export function parseStarCitizenInput(spec: string): GameAction | null {
  const raw = (spec ?? "").trim().toLowerCase();
  if (!raw) return null;
  const parts = raw.split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length || /^(js\d|gp\d)_/.test(parts[0])) return null;
  if (/^mo\d_/.test(parts[0])) {
    const token = parts[0].slice(4);
    if (/^wheel_?up$/.test(token)) return { type: "scroll", direction: "up", amount: 3 };
    if (/^wheel_?down$/.test(token)) return { type: "scroll", direction: "down", amount: 3 };
    const button = ({ mouse1: "left", left: "left", mouse2: "right", right: "right", mouse3: "middle", middle: "middle" } as const)[token as "left"];
    return button ? { type: "mouse", button } : null;
  }
  const keys = parts.map((part) => gameKey(part.replace(/^kb\d_/, "")));
  if (keys.some((k) => !SCAN_CODES[k])) return null;
  return keys.length === 1 ? { type: "key", key: keys[0] } : { type: "hotkey", keys };
}

/** Every bound action in a Star Citizen keybind file (actionmaps.xml or an exported mapping). */
export function parseStarCitizenKeymap(xml: string): Map<string, GameAction> {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", isArray: (name) => ["actionmap", "action", "rebind", "ActionProfiles"].includes(name) });
  const out = new Map<string, GameAction>();
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    for (const map of node.actionmap ?? []) {
      for (const action of map.action ?? []) {
        // A keyboard bind wins; a joystick-only action is left on its default.
        for (const rebind of action.rebind ?? []) {
          const parsed = parseStarCitizenInput(String(rebind.input ?? ""));
          if (parsed && action.name) {
            out.set(String(action.name), parsed);
            break;
          }
        }
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(parser.parse(xml));
  return out;
}

/** Star Citizen keybind files, newest first: the live actionmaps.xml and exported mappings. */
export function findStarCitizenKeymaps(env: NodeJS.ProcessEnv = process.env): Array<{ path: string; label: string; modified: number }> {
  const roots = [
    env.USERPROFILE && path.join(env.USERPROFILE, "Roberts Space Industries", "StarCitizen"),
    ...["C", "D", "E", "F", "G"].flatMap((drive) => [
      `${drive}:\\Program Files\\Roberts Space Industries\\StarCitizen`,
      `${drive}:\\Roberts Space Industries\\StarCitizen`,
      `${drive}:\\Games\\Roberts Space Industries\\StarCitizen`
    ])
  ].filter(Boolean) as string[];
  const found: Array<{ path: string; label: string; modified: number }> = [];
  for (const root of roots) {
    let channels: string[] = [];
    try {
      channels = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const channel of channels) {
      const client = path.join(root, channel, "user", "client", "0");
      const files = [path.join(client, "Profiles", "default", "actionmaps.xml")];
      try {
        for (const name of fs.readdirSync(path.join(client, "controls", "mappings"))) {
          if (name.toLowerCase().endsWith(".xml")) files.push(path.join(client, "controls", "mappings", name));
        }
      } catch {
        // No exported mappings.
      }
      for (const file of files) {
        try {
          const stat = fs.statSync(file);
          found.push({ path: file, label: `${channel}: ${path.basename(file)}`, modified: stat.mtimeMs });
        } catch {
          // Missing.
        }
      }
    }
  }
  return found.sort((a, b) => b.modified - a.modified);
}

// ------------------------------------------------------------ matching

export function normalisePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/^\W*(hey\s+)?jarvis\W+/, "")
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .replace(/\b(please|now|thanks|thank you)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Similarity from 0 to 1 by edit distance. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return 1 - row[b.length] / Math.max(a.length, b.length);
}

const pick = (lines: string[]) => lines[Math.floor(Math.random() * lines.length)] ?? "";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------ loading

function loadCommandFile(file: string, custom: boolean): GameCommand[] {
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, any>;
  const category = String(data._meta?.category ?? path.basename(file, ".json").replace(/^_/, ""));
  const commands: GameCommand[] = [];
  for (const [phrase, value] of Object.entries(data)) {
    if (phrase === "_meta" || !value || typeof value !== "object" || !value.type) continue;
    const response = Array.isArray(value.response) ? value.response.map(String) : value.response ? [String(value.response)] : [];
    commands.push({
      phrase: normalisePhrase(phrase),
      category,
      action: value,
      aliases: (Array.isArray(value.aliases) ? value.aliases : []).map((a: unknown) => normalisePhrase(String(a))).filter(Boolean),
      response,
      gameAction: typeof value.action === "string" ? value.action : undefined,
      global: Boolean(value.global) || category === "global",
      custom
    });
  }
  return commands;
}

export function loadGames(folders: string[]): Map<string, GameDefinition> {
  const games = new Map<string, GameDefinition>();
  for (const folder of folders) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(folder);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const dir = path.join(folder, entry);
      const file = path.join(dir, "game.json");
      if (!fs.existsSync(file)) continue;
      try {
        const def = JSON.parse(fs.readFileSync(file, "utf8"));
        const id = String(def.id ?? entry);
        // A user folder with the same id adds to the built-in game rather than replacing it.
        if (!games.has(id)) games.set(id, { ...def, id, folder: dir, processes: (def.processes ?? []).map(String) });
      } catch {
        // A broken game.json is skipped.
      }
    }
  }
  return games;
}

// ------------------------------------------------------------ the assistant

export interface GameState {
  game: GameDefinition | null;
  /** True when that game is running now (not just picked). */
  isRunning?: boolean;
  /** A game being played that has no commands in Jarvis yet. */
  other?: OtherGame | null;
  profile: string;
  running: string[];
  keymap: string | null;
  boundFromKeymap: number;
}

export interface GameResult {
  ok: boolean;
  command?: string;
  reply: string;
  pressed?: string;
  error?: string;
}

export class GameAssistant {
  private games = new Map<string, GameDefinition>();
  private commands = new Map<string, GameCommand[]>();
  private keymaps = new Map<string, { path: string; binds: Map<string, GameAction> }>();
  private profile = new Map<string, string>();
  private running: string[] = [];
  private runningAt = 0;
  private lastFired = 0;
  private pendingCode?: { command: GameCommand; code: string; expires: number };

  constructor(
    private readonly options: {
      builtInFolder: string;
      userFolder: string;
      desk: WinDesktop;
      settings: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
      cooldownMs?: number;
      threshold?: number;
    }
  ) {
    this.reload();
  }

  reload() {
    this.games = loadGames([this.options.builtInFolder, this.options.userFolder]);
    this.commands.clear();
    this.keymaps.clear();
    for (const game of this.games.values()) {
      const files: Array<[string, boolean]> = [];
      for (const [dir, custom] of [
        [path.join(game.folder, "commands"), false],
        [path.join(this.options.userFolder, game.id, "commands"), true]
      ] as Array<[string, boolean]>) {
        try {
          for (const name of fs.readdirSync(dir)) if (name.endsWith(".json")) files.push([path.join(dir, name), custom]);
        } catch {
          // No folder.
        }
      }
      const list: GameCommand[] = [];
      for (const [file, custom] of files) {
        try {
          // A custom command with the same phrase replaces the pack's.
          for (const command of loadCommandFile(file, custom)) {
            const at = list.findIndex((c) => c.phrase === command.phrase);
            if (at >= 0) list[at] = command;
            else list.push(command);
          }
        } catch {
          // A broken pack is skipped.
        }
      }
      this.commands.set(game.id, list);
    }
  }

  listGames() {
    return [...this.games.values()].map((g) => ({ id: g.id, name: g.name, processes: g.processes, commands: this.commands.get(g.id)?.length ?? 0, profiles: Object.keys(g.profiles ?? {}), profileLabels: g.profileLabels ?? {}, hint: g.hint ?? null, features: g.features ?? ["voice-commands"] }));
  }

  /** Running process names, refreshed at most every 10 seconds. */
  private async processes(): Promise<string[]> {
    if (Date.now() - this.runningAt < 10_000) return this.running;
    const list = await new Promise<string[]>((resolve) => {
      if (process.platform !== "win32") {
        execFile("ps", ["-eo", "comm="], { timeout: 5000 }, (error, stdout) => resolve(error ? [] : String(stdout).split("\n").map((l) => path.basename(l.trim()))));
        return;
      }
      execFile("tasklist", ["/fo", "csv", "/nh"], { timeout: 8000, windowsHide: true, maxBuffer: 8 << 20 }, (error, stdout) =>
        resolve(error ? [] : String(stdout).split(/\r?\n/).map((line) => line.split('","')[0]?.replace(/^"/, "").replace(/\.exe$/i, "")).filter(Boolean))
      );
    });
    this.running = [...new Set(list)];
    this.runningAt = Date.now();
    return this.running;
  }

  /** The game running now (the first one found), or the one named. */
  async activeGame(id?: string): Promise<GameDefinition | null> {
    if (id) return this.games.get(id) ?? null;
    const running = (await this.processes()).map((p) => p.toLowerCase());
    for (const game of this.games.values()) {
      if (game.processes.some((p) => running.includes(p.toLowerCase().replace(/\.exe$/, "")))) return game;
    }
    return null;
  }

  profileOf(game: GameDefinition): string {
    return this.profile.get(game.id) ?? this.options.settings.get(`games.${game.id}.profile`, game.defaultProfile ?? "") ?? "";
  }

  setProfile(game: GameDefinition, profile: string) {
    if (game.profiles && !game.profiles[profile]) throw new Error(`${game.name} profiles: ${Object.keys(game.profiles).join(", ")}`);
    this.profile.set(game.id, profile);
    this.options.settings.set(`games.${game.id}.profile`, profile);
  }

  /** The player's keybinds for this game, from the chosen file or the newest one found. */
  private keymap(game: GameDefinition): { path: string; binds: Map<string, GameAction> } | null {
    if (game.keymap !== "star-citizen") return null;
    const chosen = this.options.settings.get<string>(`games.${game.id}.keymap`, "");
    if (chosen === "none") return null;
    const file = chosen || findStarCitizenKeymaps()[0]?.path;
    if (!file) return null;
    const cached = this.keymaps.get(game.id);
    if (cached?.path === file) return cached;
    try {
      const loaded = { path: file, binds: parseStarCitizenKeymap(fs.readFileSync(file, "utf8")) };
      this.keymaps.set(game.id, loaded);
      return loaded;
    } catch {
      return null;
    }
  }

  setKeymap(game: GameDefinition, file: string) {
    if (file && file !== "none") parseStarCitizenKeymap(fs.readFileSync(file, "utf8"));
    this.options.settings.set(`games.${game.id}.keymap`, file);
    this.keymaps.delete(game.id);
  }

  private lastOther: { game: OtherGame; at: number } | null = null;

  /**
   * A game being played that Jarvis does not support: the program in front, if it
   * lives in a games folder. Remembered for two minutes, so switching to Jarvis to
   * look does not lose it.
   */
  async otherGame(): Promise<OtherGame | null> {
    try {
      const fg = await this.options.desk.call<{ process: string; title: string; path: string }>("foreground");
      const supported = [...this.games.values()].some((g) => g.processes.some((p) => p.toLowerCase().replace(/\.exe$/, "") === String(fg.process).toLowerCase()));
      const found = supported ? null : otherGameFrom(fg);
      if (found) this.lastOther = { game: found, at: Date.now() };
    } catch {
      // No desktop helper: nothing to add.
    }
    if (this.lastOther && Date.now() - this.lastOther.at > 120_000) this.lastOther = null;
    if (this.lastOther && !(await this.processes()).some((p) => p.toLowerCase() === this.lastOther!.game.process.toLowerCase())) this.lastOther = null;
    return this.lastOther?.game ?? null;
  }

  async state(id?: string): Promise<GameState> {
    const runningGame = await this.activeGame();
    const game = id ? this.games.get(id) ?? null : runningGame;
    const keymap = game ? this.keymap(game) : null;
    const other = runningGame ? null : await this.otherGame();
    return { game, isRunning: Boolean(game && runningGame && game.id === runningGame.id), other, profile: game ? this.profileOf(game) : "", running: game ? game.processes : [], keymap: keymap?.path ?? null, boundFromKeymap: keymap?.binds.size ?? 0 };
  }

  /** Commands usable now: global ones, plus those in the active profile. */
  available(game: GameDefinition): GameCommand[] {
    const all = this.commands.get(game.id) ?? [];
    const allowed = game.profiles?.[this.profileOf(game)];
    return all.filter((c) => c.global || c.custom || !allowed || allowed.includes(c.category));
  }

  /** The command a phrase means, if any: exact, then close, then contained. */
  match(game: GameDefinition, text: string): GameCommand | null {
    const said = normalisePhrase(text);
    if (!said) return null;
    const commands = this.available(game);
    for (const command of commands) if (command.phrase === said || command.aliases.includes(said)) return command;
    let best: { command: GameCommand; score: number } | null = null;
    for (const command of commands) {
      for (const phrase of [command.phrase, ...command.aliases]) {
        const score = similarity(said, phrase);
        if (score >= (this.options.threshold ?? 0.82) && (!best || score > best.score)) best = { command, score };
      }
    }
    if (best) return best.command;
    // "put the landing gear down please" contains "landing gear"; longest phrase wins.
    const padded = ` ${said} `;
    let contained: { command: GameCommand; length: number } | null = null;
    for (const command of commands) {
      for (const phrase of [command.phrase, ...command.aliases]) {
        if (phrase.split(" ").length >= 2 && padded.includes(` ${phrase} `) && (!contained || phrase.length > contained.length)) contained = { command, length: phrase.length };
      }
    }
    return contained?.command ?? null;
  }

  /** The action with the player's own bind, when their keybinds have one. */
  resolved(game: GameDefinition, command: GameCommand): GameAction {
    const bind = command.gameAction ? this.keymap(game)?.binds.get(command.gameAction) : undefined;
    if (!bind) return command.action;
    const original = command.action as any;
    // Keep how long a hold lasts; take the key from the player's binds.
    if ((original.type === "hold" || original.type === "hold_combo") && (bind.type === "key" || bind.type === "hotkey")) {
      return bind.type === "key"
        ? { type: "hold", key: bind.key, duration: original.duration }
        : { type: "hold_combo", keys: bind.keys, duration: original.duration };
    }
    if (original.type === "confirm_code") return { ...original, ...(bind.type === "key" ? { key: bind.key } : bind.type === "hotkey" ? { keys: bind.keys } : {}) };
    return bind;
  }

  private describe(action: GameAction): string {
    const a = action as any;
    switch (a.type) {
      case "key": return gameKey(a.key);
      case "hotkey": return a.keys.map(gameKey).join("+");
      case "hold": return `hold ${gameKey(a.key)} ${a.duration ?? 1}s`;
      case "hold_combo": return `hold ${a.keys.map(gameKey).join("+")} ${a.duration ?? 1}s`;
      case "mouse": return `${a.button ?? "left"} click`;
      case "scroll": return `scroll ${a.direction ?? "up"} ${a.amount ?? 1}`;
      case "multi_action": return a.actions.map((x: GameAction) => this.describe(x)).join(", ");
      default: return a.type;
    }
  }

  private async perform(action: GameAction): Promise<void> {
    const desk = this.options.desk;
    const a = action as any;
    switch (a.type) {
      case "key":
        return pressChord(desk, gameKey(a.key), 70);
      case "hotkey":
        return pressChord(desk, a.keys.map(gameKey).join("+"), 70);
      case "hold":
        return pressChord(desk, gameKey(a.key), Math.round((Number(a.duration) || 1) * 1000));
      case "hold_combo":
        return pressChord(desk, a.keys.map(gameKey).join("+"), Math.round((Number(a.duration) || 1) * 1000));
      case "mouse":
        await desk.call("button", { button: a.button ?? "left", down: true });
        await sleep(60);
        await desk.call("button", { button: a.button ?? "left", down: false });
        return;
      case "scroll":
        for (let i = 0; i < Math.min(Number(a.amount) || 1, 20); i++) {
          await desk.call("scroll", { notches: a.direction === "down" ? -1 : 1 });
          await sleep(40);
        }
        return;
      case "multi_action":
        for (const step of a.actions ?? []) {
          await this.perform(step);
          await sleep(250);
        }
        return;
      default:
        return;
    }
  }

  /** Keys go only to the game, never to whatever else has the focus. */
  private async gameHasFocus(game: GameDefinition): Promise<boolean> {
    try {
      const fg = await this.options.desk.call<{ process: string }>("foreground");
      return game.processes.some((p) => p.toLowerCase().replace(/\.exe$/, "") === String(fg.process).toLowerCase());
    } catch {
      return false;
    }
  }

  /** Runs a command for the game: the fast path voice uses, and the game.run tool. */
  async run(text: string, options: { gameId?: string; requireMatch?: boolean; waitForFocusMs?: number } = {}): Promise<GameResult | null> {
    const game = await this.activeGame(options.gameId);
    if (!game) return options.requireMatch ? { ok: false, reply: "No supported game is running.", error: "no game" } : null;

    // A pending self-destruct style code: "4 2 7 1".
    if (this.pendingCode && Date.now() < this.pendingCode.expires) {
      const digits = text.replace(/\bzero\b/gi, "0").replace(/\bone\b/gi, "1").replace(/\btwo\b/gi, "2").replace(/\bthree\b/gi, "3").replace(/\bfour\b/gi, "4").replace(/\bfive\b/gi, "5").replace(/\bsix\b/gi, "6").replace(/\bseven\b/gi, "7").replace(/\beight\b/gi, "8").replace(/\bnine\b/gi, "9").replace(/\D/g, "");
      if (digits.length >= this.pendingCode.code.length) {
        const { command, code } = this.pendingCode;
        this.pendingCode = undefined;
        if (digits !== code) return { ok: false, command: command.phrase, reply: "Code rejected. Cancelled." };
        const action = this.resolved(game, command) as any;
        const deferred = { ...action, type: action.deferred_type } as GameAction;
        if (!(await this.gameHasFocus(game))) return { ok: false, command: command.phrase, reply: `${game.name} is not the active window.`, error: "focus" };
        await this.perform(deferred);
        const lines = Array.isArray(action.confirm_response) ? action.confirm_response : [action.confirm_response ?? "Confirmed."];
        return { ok: true, command: command.phrase, reply: pick(lines), pressed: this.describe(deferred) };
      }
    }

    const command = this.match(game, text);
    if (!command) return options.requireMatch ? { ok: false, reply: `No ${game.name} command matches "${text}".`, error: "no match" } : null;
    const action = this.resolved(game, command) as any;
    const reply = pick(command.response) || "Done.";
    if ((command.action as any).clears_pending) this.pendingCode = undefined;

    if (action.type === "profile_switch") {
      this.setProfile(game, action.profile);
      return { ok: true, command: command.phrase, reply };
    }
    if (action.type === "say") return { ok: true, command: command.phrase, reply };
    if (action.type === "unbound") return { ok: false, command: command.phrase, reply: `${command.phrase} has no key yet. Bind it in game, or tell me which key to use.`, error: "unbound" };
    if (action.type === "confirm_code") {
      const code = Array.from({ length: Number(action.code_length) || 4 }, () => Math.floor(Math.random() * 10)).join("");
      this.pendingCode = { command, code, expires: Date.now() + (Number(action.confirm_timeout) || 25) * 1000 };
      return { ok: true, command: command.phrase, reply: `Confirm with code ${code.split("").join(" ")}.` };
    }

    if (Date.now() - this.lastFired < (this.options.cooldownMs ?? 1500)) return { ok: false, command: command.phrase, reply: "Standing by.", error: "cooldown" };
    // From a button or another screen: give the player a moment to switch to the game.
    const until = Date.now() + Math.min(options.waitForFocusMs ?? 0, 15_000);
    while (!(await this.gameHasFocus(game)) && Date.now() < until) await sleep(250);
    if (!(await this.gameHasFocus(game))) {
      return { ok: false, command: command.phrase, reply: `${game.name} is not the active window, so I did not press anything.`, error: "focus" };
    }
    this.lastFired = Date.now();
    await this.perform(action);
    return { ok: true, command: command.phrase, reply, pressed: this.describe(action) };
  }

  /** Saves a command of the player's own ("when I say X press Y"). */
  saveCommand(game: GameDefinition, phrase: string, action: GameAction, response: string[] = [], aliases: string[] = []) {
    const dir = path.join(this.options.userFolder, game.id, "commands");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "custom.json");
    const data = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { _meta: { category: "custom" } };
    data[phrase.toLowerCase().trim()] = { ...action, response: response.length ? response : ["Done."], aliases };
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    this.reload();
  }

  removeCommand(game: GameDefinition, phrase: string): boolean {
    const file = path.join(this.options.userFolder, game.id, "commands", "custom.json");
    if (!fs.existsSync(file)) return false;
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const key = Object.keys(data).find((k) => normalisePhrase(k) === normalisePhrase(phrase));
    if (!key) return false;
    delete data[key];
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    this.reload();
    return true;
  }

  commandList(game: GameDefinition) {
    return this.available(game).map((c) => ({ phrase: c.phrase, category: c.category, aliases: c.aliases, keys: this.describe(this.resolved(game, c)), custom: c.custom, fromKeymap: Boolean(c.gameAction && this.keymap(game)?.binds.has(c.gameAction)) }));
  }
}
