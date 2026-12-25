// Stream titles and game names: keep !commands, join parts with " | ", fit each platform's
// limit, and match a game however it is written ("GTA 6", "GTA VI", "Grand Theft Auto VI").

/** Longest title each platform takes. Twitch documents 140; Kick documents none, so a safe default is used. */
export const TITLE_LIMITS = { twitch: 140, kick: 100 } as const;
export const SEPARATOR = " | ";

/** Chat commands in a title, such as !lurk or !discord, in order and without repeats. */
export function titleCommands(title: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of title.matchAll(/(?:^|\s)(![\p{L}\p{N}_-]+)/gu)) {
    const key = match[1].toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(match[1]);
    }
  }
  return out;
}

/** A title's parts (split at "|") and its commands. */
export function splitTitle(title: string): { parts: string[]; commands: string[] } {
  const commands = titleCommands(title);
  const withoutCommands = title.replace(/(?:^|\s)![\p{L}\p{N}_-]+/gu, " ");
  const parts = withoutCommands
    .split("|")
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return { parts, commands };
}

/** Cuts text at a word boundary to fit, ending with an ellipsis. */
function cut(text: string, room: number): string {
  if (text.length <= room) return text;
  if (room <= 1) return "";
  const slice = text.slice(0, room - 1);
  const space = slice.lastIndexOf(" ");
  return `${(space > room * 0.5 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

export interface ComposedTitle {
  title: string;
  commands: string[];
  trimmed: boolean;
  limit: number;
}

/**
 * The new title: the given parts joined with " | ", then the commands (the current title's, unless
 * keepCommands is false, plus any in the new text). Parts are dropped from the end, then the last one
 * shortened, until it fits; commands are kept whenever they fit.
 */
export function composeTitle(text: string, options: { current?: string; limit: number; keepCommands?: boolean }): ComposedTitle {
  const fresh = splitTitle(text);
  const kept = options.keepCommands === false ? [] : titleCommands(options.current ?? "");
  const commands = [...kept];
  for (const command of fresh.commands) if (!commands.some((c) => c.toLowerCase() === command.toLowerCase())) commands.push(command);

  const limit = options.limit;
  let tail = commands.join(" ");
  while (tail.length > limit && commands.length) {
    commands.pop();
    tail = commands.join(" ");
  }
  const parts = [...fresh.parts];
  const build = () => [parts.join(SEPARATOR), tail].filter(Boolean).join(SEPARATOR);
  let title = build();
  let trimmed = false;
  while (title.length > limit && parts.length > 1) {
    parts.pop();
    trimmed = true;
    title = build();
  }
  if (title.length > limit && parts.length) {
    const room = limit - (tail ? tail.length + SEPARATOR.length : 0);
    parts[0] = cut(parts[0], room);
    trimmed = true;
    title = build();
  }
  return { title: title.slice(0, limit), commands, trimmed, limit };
}

// ------------------------------------------------------------------ game names

const ROMAN: Array<[number, string]> = [
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"]
];

export function toRoman(n: number): string {
  let out = "";
  for (const [value, letters] of ROMAN) {
    while (n >= value) {
      out += letters;
      n -= value;
    }
  }
  return out;
}

export function fromRoman(text: string): number | null {
  const s = text.toUpperCase();
  if (!/^(X{0,3})(IX|IV|V?I{0,3})$/.test(s) || !s) return null;
  const values: Record<string, number> = { I: 1, V: 5, X: 10 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = values[s[i]];
    total += v < (values[s[i + 1]] ?? 0) ? -v : v;
  }
  return total;
}

/** Short names people say, and the full names platforms use. */
const SHORT_NAMES: Record<string, string> = {
  gta: "Grand Theft Auto",
  rdr: "Red Dead Redemption",
  cod: "Call of Duty",
  mw: "Modern Warfare",
  bf: "Battlefield",
  cs: "Counter-Strike",
  cs2: "Counter-Strike 2",
  csgo: "Counter-Strike: Global Offensive",
  lol: "League of Legends",
  wow: "World of Warcraft",
  ff: "Final Fantasy",
  botw: "The Legend of Zelda: Breath of the Wild",
  totk: "The Legend of Zelda: Tears of the Kingdom",
  pubg: "PUBG: Battlegrounds",
  r6: "Tom Clancy's Rainbow Six Siege",
  ow: "Overwatch",
  ow2: "Overwatch 2",
  apex: "Apex Legends",
  mc: "Minecraft",
  sc: "Star Citizen",
  ac: "Assassin's Creed",
  dbd: "Dead by Daylight",
  ets2: "Euro Truck Simulator 2",
  vrc: "VRChat"
};

const WORD = /[\p{L}\p{N}]+/gu;

/** A name for comparing: lower case, no punctuation, numerals as digits, short names expanded. */
export function normalizeGame(name: string): string {
  // Apostrophes join words ("No Man's Sky" is "no mans sky"); trademark signs go.
  const words = (name.toLowerCase().replace(/['’`]/g, "").replace(/[™®©]/g, "").replace(/&/g, " and ").match(WORD) ?? []).flatMap((word) => {
    const full = SHORT_NAMES[word];
    return full ? (full.toLowerCase().match(WORD) ?? []) : [word];
  });
  return words
    .map((word) => {
      const n = fromRoman(word);
      // "i" is a word as often as a numeral, so only longer numerals and numerals after a word count.
      return n !== null && (word.length > 1 || words.length > 1) ? String(n) : word;
    })
    .join(" ")
    .replace(/^the /, "");
}

/** Ways a platform may write the game: as given, with short names expanded, and numbers as digits or numerals. */
export function gameNameVariants(name: string): string[] {
  const base = name.trim().replace(/\s+/g, " ");
  const expanded = base.replace(/[\p{L}\p{N}]+/gu, (word) => SHORT_NAMES[word.toLowerCase()] ?? word);
  const out = new Set<string>();
  for (const form of [base, expanded]) {
    out.add(form);
    out.add(form.replace(/\b(\d{1,2})\b/g, (_m, d: string) => (Number(d) >= 1 && Number(d) <= 39 ? toRoman(Number(d)) : d)));
    out.add(form.replace(/\b([IVX]{1,6})\b/g, (m: string) => String(fromRoman(m) ?? m)));
  }
  return [...out].filter(Boolean);
}

/** The result that is the same game, or one that starts with it; null when none is. */
export function matchGame<T extends { name: string }>(results: T[], wanted: string): T | null {
  const target = normalizeGame(wanted);
  if (!target) return null;
  return (
    results.find((r) => normalizeGame(r.name) === target) ??
    results.find((r) => normalizeGame(r.name).startsWith(`${target} `)) ??
    null
  );
}

/** Used when the platform does not list the game. */
export const FALLBACK_CATEGORIES = ["Just Chatting", "Chatting", "Other"];

/** Tags both platforms take: letters and digits only, 25 characters at most, 10 at most, no repeats. */
export function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of tags) {
    const clean = tag.normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "").slice(0, 25);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length === 10) break;
  }
  return out;
}
