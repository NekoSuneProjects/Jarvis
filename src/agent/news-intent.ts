import { NEWS_REGIONS, findRegion } from "../integrations/news.js";

/**
 * Spots requests for news, so Jarvis fetches real, current stories itself and
 * hands them to the AI. Small models often skip the news tools and make up
 * links instead; with the stories already in front of them they summarise
 * what is actually in the news.
 */

export interface NewsIntent {
  kind: "headlines" | "search" | "again";
  topic?: string;
  query?: string;
  region?: string;
}

export interface LastNews {
  region?: string;
  label: string;
  stories: Array<{ title: string; source: string; url: string; publishedAt: string | null; summary: string | null }>;
  at: number;
}

const TOPIC_WORDS: Array<[RegExp, string]> = [
  [/\b(tech|technology)\b/i, "technology"],
  [/\b(business|economy|markets?|stocks?|finance)\b/i, "business"],
  [/\b(sport|sports|football|soccer|cricket|rugby|f1|formula 1)\b/i, "sports"],
  [/\b(science|space)\b/i, "science"],
  [/\b(health|medical|nhs)\b/i, "health"],
  [/\b(entertainment|celebrity|celebrities|film|films|movies|tv|music)\b/i, "entertainment"],
  [/\b(gaming|video ?games?|games)\b/i, "gaming"],
  [/\b(world|international|global)\b/i, "world"]
];

const NEWS_WORDS = /\b(news|headlines?|what'?s happening|going on in the world|latest stories|top stories|breaking)\b/i;

function regionIn(text: string): string | undefined {
  const lower = text.toLowerCase();
  const names = [
    ...NEWS_REGIONS.map((r) => r.name.toLowerCase().replace(/\s*\(.*\)$/, "")),
    "uk", "u.k.", "britain", "great britain", "england", "scotland", "wales", "northern ireland", "usa", "u.s.", "america", "united states of america"
  ].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const pattern = new RegExp(`(^|[^a-z])${name.replace(/[.]/g, "\\.")}('?s)?([^a-z]|$)`, "i");
    if (pattern.test(lower)) return findRegion(name.replace(/\./g, ""))?.id;
  }
  if (/\b(british|uk's)\b/i.test(lower)) return "gb";
  if (/\b(in|from|for) the us\b|\bus (news|headlines)\b/i.test(lower)) return "us";
  if (/\bamerican\b/i.test(lower)) return "us";
  return undefined;
}

/** What news, if any, a message asks for. `last` is the news this conversation just had. */
export function newsIntent(text: string, last?: LastNews): NewsIntent | null {
  const message = text.trim();
  const recent = last && Date.now() - last.at < 15 * 60_000 ? last : undefined;
  // "Read them", "tell me more", "read the first one": the stories just found.
  if (recent && /^\W*(please\s+)?(read|tell me|say|go through)\b.*\b(them|those|it|these|the (stories|articles|headlines|news)|more|first|all)\b/i.test(message)) {
    return { kind: "again" };
  }
  const region = regionIn(message);
  if (!NEWS_WORDS.test(message)) {
    // A short follow-up after news ("I want to know about AI", "what about sport?") is a news search there.
    if (recent && message.split(/\s+/).length <= 12) {
      const about = /\b(?:about|on|regarding|for)\s+(.+?)[?.!]*$/i.exec(message)?.[1] ?? /^\W*what about\s+(.+?)[?.!]*$/i.exec(message)?.[1];
      if (about && !/^(it|them|that|this)$/i.test(about.trim())) return searchOrTopic(about, region ?? recent.region);
    }
    return null;
  }
  // "news about X" / "X news" / "UK news".
  const about = /\bnews\s+(?:about|on|regarding|for)\s+(.+?)[?.!]*$/i.exec(message)?.[1];
  if (about) {
    const cleaned = stripRegion(about);
    if (cleaned) return searchOrTopic(cleaned, region);
  }
  for (const [pattern, topic] of TOPIC_WORDS) if (pattern.test(message)) return { kind: "headlines", topic, region };
  // Whatever is left before "news" once the asking words and the place are taken out: "Bon Jovi news", "Ukraine news".
  const before = message.split(/\b(news|headlines?|top stories|latest stories|breaking)\b/i)[0] ?? "";
  const subject = stripRegion(before)
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\b(hey|jarvis|can|could|would|will|you|please|search|searching|look|up|for|find|get|show|me|give|tell|read|what'?s|whats|what|is|are|the|a|an|latest|today'?s|todays|current|recent|some|top|any|of|on|about|i|want|to|know|need|hear|us|in|from|this|morning|evening|tonight|today|news|headlines?|happening|going|happened|there|been)\b/gi, " ")
    .replace(/'s\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (subject && subject.split(/\s+/).length <= 5) return { kind: "search", query: subject, region };
  return { kind: "headlines", topic: region ? "general" : "general", region };
}

function stripRegion(text: string) {
  return text
    .replace(/\b(in|from|for)\s+(the\s+)?(uk|u\.k\.|united kingdom|britain|england|us|usa|united states|america|ireland|canada|australia)('?s)?\b/gi, "")
    .replace(/\b(the\s+)?(united kingdoms?|uk|britain|usa|united states)('?s)?\b/gi, "")
    .replace(/\b(in|from|for) the us\b/gi, "")
    .replace(/[?.!]+$/, "")
    .trim();
}

function searchOrTopic(subject: string, region?: string): NewsIntent {
  const cleaned = stripRegion(subject);
  for (const [pattern, topic] of TOPIC_WORDS) if (pattern.test(cleaned) && cleaned.split(/\s+/).length <= 2) return { kind: "headlines", topic, region };
  return { kind: "search", query: cleaned || subject, region };
}

/** The stories, written for the AI to summarise from (and nothing else). */
export function newsBrief(label: string, stories: LastNews["stories"], readOut = false): string {
  const lines = stories.slice(0, 8).map((story, index) => {
    const when = story.publishedAt ? new Date(story.publishedAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
    const summary = story.summary ? ` - ${story.summary.replace(/\s+/g, " ").slice(0, 220)}` : "";
    return `${index + 1}. ${story.title} (${story.source}${when ? `, ${when}` : ""})${summary}`;
  });
  return (
    `Jarvis fetched the latest ${label} just now. Answer ONLY from these stories: ` +
    (readOut
      ? "read out each headline in turn with its source and a sentence of what it is about. "
      : "give the main headlines in plain sentences, naming each source, and offer to read them or search a topic. ") +
    "Do not mention tools or a tool response. Do not invent stories or links, and do not list website links; the full stories are shown on screen.\n" +
    lines.join("\n")
  );
}
