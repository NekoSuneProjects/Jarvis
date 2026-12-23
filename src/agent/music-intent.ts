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
