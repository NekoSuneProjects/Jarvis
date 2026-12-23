/**
 * "Play X" / "queue X" requests, sent straight to Spotify (the Spicetify integration)
 * so a small AI model cannot answer "I found it, let's play it" without playing anything.
 */
export interface MusicIntent {
  query: string;
  kind: "track" | "album" | "artist" | "playlist" | "my-playlist";
  queue: boolean;
}

const NOT_MUSIC = /\b(video|youtube|game|radio|podcast|episode|movie|film|netflix|twitch|kick|news|alarm|timer|sound effect)\b/i;

/** Words that only say when or where: "play it now", "play Bangarang straight away on Spotify". */
const FILLER = /\s+(now|right now|immediately|straight away|straightaway|right away|instantly|for me|please)$/i;

/** "Play it", "play that song now": the song the conversation was just about. */
export function playsPrevious(text: string): { queue: boolean } | null {
  let clean = text.trim().replace(/[.!?]+$/, "").replace(/^(hey\s+)?jarvis[,\s]+/i, "").replace(/^(can you|could you|will you|would you|please|ok|okay|yes|yeah|yep)[,\s]+/i, "").replace(/^(can you|could you|please)\s+/i, "");
  for (let i = 0; i < 3; i++) clean = clean.replace(/\s+(on|in|with) spotify$/i, "").replace(FILLER, "");
  const match = /^(play|queue|q|cue|put on)\s+(it|that|this|that one|this one|that song|this song|the song|that track|the first one|the top one)$/i.exec(clean);
  if (!match) return /^(yes|yeah|yep|ok|okay|sure)?[,\s]*(play it|do it)$/i.test(clean) ? { queue: false } : null;
  return { queue: !/^play|^put on/i.test(match[1]) };
}

export function musicIntent(text: string): MusicIntent | null {
  const clean = text.trim().replace(/[.!?]+$/, "").replace(/^(hey\s+)?jarvis[,\s]+/i, "").replace(/^(can you|could you|will you|would you|please)\s+/i, "").replace(/^please\s+/i, "");
  const match = /^(play|queue|q|cue|put on|add)\s+(.+)$/i.exec(clean);
  if (!match) return null;
  // Speech recognition often writes "queue" as "Q" or "cue".
  const verb = ["q", "cue"].includes(match[1].toLowerCase()) ? "queue" : match[1].toLowerCase();
  let rest = match[2].replace(/\s+please$/i, "").trim();
  const queue = verb === "queue" || (verb === "add" && /\b(to|in) (the |my )?queue\b/i.test(rest));
  if (verb === "add" && !queue) return null;
  rest = rest.replace(/\s+(to|in|on) (the |my )?queue$/i, "").replace(/\s+(next|after this( one| song)?)$/i, "");
  for (let i = 0; i < 3; i++) rest = rest.replace(/\s+(on|in|from|with) spotify$/i, "").replace(FILLER, "");
  if (/^(it|that|this|that one|this one|that song|this song|the song)$/i.test(rest)) return null;
  if (NOT_MUSIC.test(rest) && !/\bspotify\b/i.test(rest)) return null;
  rest = rest.replace(/\s+(on|in|from|with) spotify$/i, "").trim();
  if (/^(something|some music|music|anything|it|this|that|again|the next( song)?|next( song)?|previous|resume)$/i.test(rest)) return null;

  let kind: MusicIntent["kind"] = "track";
  const mine = /^my\s+(.+?)(\s+playlist)?$/i.exec(rest);
  if (mine) {
    kind = "my-playlist";
    rest = mine[1];
  } else if (/\s+playlist$/i.test(rest) || /^(the\s+)?playlist\s+/i.test(rest)) {
    kind = "playlist";
    rest = rest.replace(/\s+playlist$/i, "").replace(/^(the\s+)?playlist\s+/i, "");
  } else if (/\s+album$/i.test(rest) || /^(the\s+)?album\s+/i.test(rest)) {
    kind = "album";
    rest = rest.replace(/\s+album$/i, "").replace(/^(the\s+)?album\s+/i, "");
  } else if (/^(songs|music|tracks) by\s+/i.test(rest) || /^(some|the artist)\s+/i.test(rest)) {
    kind = "artist";
    rest = rest.replace(/^(songs|music|tracks) by\s+/i, "").replace(/^(some|the artist)\s+/i, "");
  }
  // "Bangarang by Skrillex" searches better as "Bangarang Skrillex".
  const query = rest.replace(/\s+by\s+/i, " ").replace(/\s*[-–]\s*/g, " ").replace(/\s+/g, " ").trim();
  if (!query || query.split(" ").length > 12) return null;
  if (kind === "artist" && queue) kind = "track";
  return { query, kind, queue };
}
