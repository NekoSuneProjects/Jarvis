import { XMLParser } from "fast-xml-parser";
import type { JarvisDatabase } from "../storage/database.js";
import type { SearchBackend } from "./web-search.js";

export interface Story {
  title: string;
  url: string;
  source: string;
  sourceUrl: string | null;
  publishedAt: string | null;
  summary: string | null;
  alsoReportedBy: string[];
}

export interface SourceRule {
  id: number;
  kind: "favourite" | "blocked";
  name: string | null;
  domain: string | null;
  feedUrl: string | null;
}

export const BUILT_IN_TOPICS = ["general", "world", "nation", "business", "technology", "science", "health", "sports", "entertainment", "gaming"] as const;

/** Google News sections for the built-in topics ("nation" is the region's own country). */
const SECTIONS: Partial<Record<(typeof BUILT_IN_TOPICS)[number], string>> = {
  world: "WORLD",
  nation: "NATION",
  business: "BUSINESS",
  technology: "TECHNOLOGY",
  science: "SCIENCE",
  health: "HEALTH",
  sports: "SPORTS",
  entertainment: "ENTERTAINMENT"
};

export interface NewsRegion {
  id: string;
  name: string;
  /** Google News language and country, such as en-GB. */
  locale: string;
  /** National outlets' own feeds, mixed into the region's top stories. */
  feeds: string[];
}

/** Regions to read news from, each with Google News in its language plus national outlets. */
export const NEWS_REGIONS: NewsRegion[] = [
  { id: "gb", name: "United Kingdom", locale: "en-GB", feeds: ["https://feeds.bbci.co.uk/news/rss.xml", "https://www.theguardian.com/uk/rss", "https://feeds.skynews.com/feeds/rss/uk.xml"] },
  { id: "us", name: "United States", locale: "en-US", feeds: ["https://feeds.npr.org/1001/rss.xml", "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml", "https://feeds.abcnews.com/abcnews/topstories"] },
  { id: "ie", name: "Ireland", locale: "en-IE", feeds: ["https://www.rte.ie/feeds/rss/?index=/news/", "https://www.irishtimes.com/arc/outboundfeeds/feed-irish-news/"] },
  { id: "ca", name: "Canada", locale: "en-CA", feeds: ["https://www.cbc.ca/webfeed/rss/rss-topstories", "https://globalnews.ca/feed/"] },
  { id: "au", name: "Australia", locale: "en-AU", feeds: ["https://www.abc.net.au/news/feed/51120/rss.xml", "https://www.theguardian.com/australia-news/rss"] },
  { id: "nz", name: "New Zealand", locale: "en-NZ", feeds: ["https://www.rnz.co.nz/rss/national.xml"] },
  { id: "in", name: "India", locale: "en-IN", feeds: ["https://www.thehindu.com/news/national/feeder/default.rss", "https://feeds.feedburner.com/ndtvnews-top-stories"] },
  { id: "za", name: "South Africa", locale: "en-ZA", feeds: ["https://feeds.news24.com/articles/news24/TopStories/rss"] },
  { id: "world", name: "World (English)", locale: "en-GB", feeds: ["https://feeds.bbci.co.uk/news/world/rss.xml", "https://www.aljazeera.com/xml/rss/all.xml", "https://www.theguardian.com/world/rss"] },
  { id: "de", name: "Germany (Deutsch)", locale: "de-DE", feeds: ["https://www.tagesschau.de/xml/rss2/", "https://www.spiegel.de/schlagzeilen/index.rss"] },
  { id: "fr", name: "France (Français)", locale: "fr-FR", feeds: ["https://www.francetvinfo.fr/titres.rss", "https://www.lemonde.fr/rss/une.xml"] },
  { id: "es", name: "Spain (Español)", locale: "es-ES", feeds: ["https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada"] },
  { id: "it", name: "Italy (Italiano)", locale: "it-IT", feeds: ["https://www.ansa.it/sito/notizie/topnews/topnews_rss.xml"] },
  { id: "nl", name: "Netherlands (Nederlands)", locale: "nl-NL", feeds: ["https://feeds.nos.nl/nosnieuwsalgemeen"] },
  { id: "jp", name: "Japan (English)", locale: "en-US", feeds: ["https://www3.nhk.or.jp/rss/news/cat0.xml"] },
  { id: "br", name: "Brazil (Português)", locale: "pt-BR", feeds: ["https://g1.globo.com/rss/g1/"] },
  { id: "mx", name: "Mexico (Español)", locale: "es-419", feeds: [] }
];

/** A region by id or name ("uk", "United Kingdom", "gb", "britain"...). */
export function findRegion(value: string | undefined | null): NewsRegion | undefined {
  if (!value) return undefined;
  const text = value.trim().toLowerCase();
  const aliases: Record<string, string> = { uk: "gb", britain: "gb", "great britain": "gb", england: "gb", scotland: "gb", wales: "gb", "northern ireland": "gb", usa: "us", america: "us", "united states of america": "us", global: "world", international: "world" };
  const id = aliases[text] ?? text;
  return NEWS_REGIONS.find((r) => r.id === id || r.name.toLowerCase() === text || r.name.toLowerCase().startsWith(text) || r.locale.toLowerCase() === text);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  htmlEntities: true,
  isArray: (name) => ["item", "entry", "link"].includes(name)
});

const text = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === "object" && "#text" in (value as object)) return text((value as any)["#text"]);
  return "";
};

const stripHtml = (value: string) =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const hostname = (value: string | null | undefined) => {
  try {
    return value ? new URL(value).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

const isoDate = (value: string) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

/** Reads RSS 2.0, RSS 1.0 (RDF) and Atom feeds. */
export function parseFeed(xml: string): Story[] {
  const doc = parser.parse(xml);
  const channel = doc.rss?.channel ?? doc["rdf:RDF"]?.channel;
  const feedTitle = text(channel?.title ?? doc.feed?.title).trim();
  const feedLink = text(channel?.link) || null;
  const items: any[] = doc.rss?.channel?.item ?? doc["rdf:RDF"]?.item ?? doc.feed?.entry ?? [];

  return items
    .map((item) => {
      const links: any[] = Array.isArray(item.link) ? item.link : item.link ? [item.link] : [];
      const atomLink = links.find((link) => typeof link === "object" && (link["@_rel"] ?? "alternate") === "alternate");
      const url = String(atomLink?.["@_href"] || text(links[0]) || text(item.guid)).trim();
      const source = item.source;
      const sourceName = text(source).trim() || feedTitle || hostname(url) || "Unknown";
      let title = stripHtml(text(item.title));
      // Google News appends " - Source" to every headline.
      if (sourceName && title.endsWith(` - ${sourceName}`)) title = title.slice(0, -(sourceName.length + 3)).trim();
      const summary = stripHtml(text(item.description ?? item.summary ?? item.content)).slice(0, 400) || null;
      return {
        title,
        url,
        source: sourceName,
        sourceUrl: (typeof source === "object" && source?.["@_url"]) || feedLink,
        publishedAt: isoDate(text(item.pubDate ?? item.published ?? item.updated ?? item["dc:date"])),
        summary: summary === title ? null : summary,
        alsoReportedBy: []
      } satisfies Story;
    })
    .filter((story) => story.title && story.url);
}

const STOP_WORDS = new Set(
  "the a an and or of to in on for with at by from is are was were be as after over says say said new its it this that his her their into than more will".split(" ")
);

export function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
  );
}

/** Two headlines about the same story usually share most of their words. */
export function sameStory(a: string, b: string): boolean {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  const jaccard = shared / (x.size + y.size - shared);
  const overlap = shared / Math.min(x.size, y.size);
  return jaccard >= 0.5 || (overlap >= 0.8 && Math.min(x.size, y.size) >= 4);
}

export function dedupe(stories: Story[]): Story[] {
  const kept: Story[] = [];
  for (const story of stories) {
    const match = kept.find((other) => sameStory(other.title, story.title));
    if (!match) {
      kept.push({ ...story, alsoReportedBy: [...story.alsoReportedBy] });
    } else if (story.source !== match.source && !match.alsoReportedBy.includes(story.source)) {
      match.alsoReportedBy.push(story.source);
    }
  }
  return kept;
}

const seenKey = (title: string) => [...titleWords(title)].sort().slice(0, 10).join(" ");

export function matchesRule(story: Story, rule: Pick<SourceRule, "name" | "domain">): boolean {
  if (rule.name && story.source.toLowerCase() === rule.name.toLowerCase()) return true;
  if (rule.domain) {
    const domain = rule.domain.toLowerCase().replace(/^www\./, "");
    return [hostname(story.sourceUrl), hostname(story.url)].some((host) => host === domain || host?.endsWith(`.${domain}`));
  }
  return false;
}

export interface NewsOptions {
  /** Such as en-CA; decides the country and language of Google News feeds. */
  locale: string;
  searx?: SearchBackend;
  cacheMs?: number;
  /** The region chosen in the app (a NEWS_REGIONS id), read each time. */
  regionSetting?: () => string | undefined;
}

export class NewsService {
  private readonly cache = new Map<string, { at: number; stories: Story[] }>();
  private readonly hl: string;
  private readonly gl: string;
  private readonly lang: string;

  constructor(
    private readonly database: JarvisDatabase,
    private readonly options: NewsOptions
  ) {
    const [language = "en", region = "US"] = options.locale.replace("_", "-").split("-");
    this.lang = language.toLowerCase();
    this.gl = region.toUpperCase();
    this.hl = `${this.lang}-${this.gl}`;
  }

  private google(path: string, query?: string, region?: NewsRegion): string {
    const url = new URL(`https://news.google.com/rss${path}`);
    if (query) url.searchParams.set("q", query);
    let { hl, gl, lang } = this;
    if (region) {
      const [language = "en", country = "US"] = region.locale.split("-");
      lang = language.toLowerCase();
      gl = region.id === "world" ? "GB" : /^\d+$/.test(country) ? "MX" : country.toUpperCase();
      hl = region.locale.includes("419") ? "es-419" : `${lang}-${gl}`;
    }
    url.searchParams.set("hl", hl);
    url.searchParams.set("gl", gl);
    url.searchParams.set("ceid", `${gl}:${hl.includes("419") ? "es-419" : lang}`);
    return url.toString();
  }

  /** The region used when none is named: the one chosen in the app, else the PC's own country. */
  region(): NewsRegion {
    const chosen = findRegion(this.options.regionSetting?.());
    return chosen ?? NEWS_REGIONS.find((r) => r.locale.toUpperCase().endsWith(`-${this.gl}`)) ?? NEWS_REGIONS[0];
  }

  feedsFor(topic: (typeof BUILT_IN_TOPICS)[number], region: NewsRegion = this.region()): string[] {
    const section = SECTIONS[topic];
    if (section) {
      // The region's own outlets help most for its national news.
      const national = topic === "nation" ? region.feeds : [];
      return [this.google(`/headlines/section/topic/${section}`, undefined, region), ...national];
    }
    const favourites = this.sources()
      .filter((rule) => rule.kind === "favourite" && rule.feedUrl)
      .map((rule) => rule.feedUrl!);
    switch (topic) {
      case "gaming":
        return [
          this.google("/search", "video games", region),
          "https://www.polygon.com/rss/index.xml",
          "https://www.eurogamer.net/feed",
          "https://www.gamespot.com/feeds/news/"
        ];
      default:
        return [this.google("", undefined, region), ...region.feeds, ...favourites];
    }
  }

  private async fetchFeed(url: string): Promise<Story[]> {
    const cached = this.cache.get(url);
    if (cached && Date.now() - cached.at < (this.options.cacheMs ?? 10 * 60 * 1000)) return cached.stories;
    const response = await fetch(url, {
      headers: { "user-agent": "NekoSuneJarvis/0.1", accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`Feed HTTP ${response.status}`);
    const stories = parseFeed(await response.text());
    this.cache.set(url, { at: Date.now(), stories });
    return stories;
  }

  /** Fetches feeds, drops blocked sources and duplicates, and puts favourite sources first. */
  async collect(urls: string[], limit: number, extra: Story[] = []) {
    const results = await Promise.allSettled(urls.map((url) => this.fetchFeed(url)));
    const failed = results
      .map((result, index) => (result.status === "rejected" ? `${hostname(urls[index])}: ${result.reason?.message ?? result.reason}` : null))
      .filter(Boolean) as string[];
    const rules = this.sources();
    const blocked = rules.filter((rule) => rule.kind === "blocked");
    const favourite = rules.filter((rule) => rule.kind === "favourite");
    const all = [...extra, ...results.flatMap((result) => (result.status === "fulfilled" ? result.value : []))]
      .filter((story) => !blocked.some((rule) => matchesRule(story, rule)))
      .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    const isFavourite = (story: Story) => favourite.some((rule) => matchesRule(story, rule));
    const stories = dedupe(all)
      .map((story, index) => ({ story, index, favourite: isFavourite(story) }))
      .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.index - b.index)
      .map(({ story }) => story)
      .slice(0, limit);
    if (!stories.length && failed.length) throw new Error(`No news could be fetched: ${failed.join("; ")}`);
    return { stories, failedFeeds: failed };
  }

  async headlines(topic: string, limit = 10, regionName?: string) {
    const region = findRegion(regionName) ?? this.region();
    const name = topic.toLowerCase() === "top" ? "general" : topic.toLowerCase();
    const builtIn = BUILT_IN_TOPICS.find((item) => item === name);
    if (builtIn) return { topic: builtIn, region: region.name, ...(await this.collect(this.feedsFor(builtIn, region), limit)) };
    const custom = this.topics().find((item) => item.name.toLowerCase() === name);
    return { topic: custom?.name ?? topic, region: region.name, ...(await this.search(custom?.query ?? topic, { limit, region: region.id })) };
  }

  async search(query: string, options: { limit?: number; timeRange?: "day" | "week" | "month"; region?: string } = {}) {
    const region = findRegion(options.region) ?? this.region();
    const when = { day: " when:1d", week: " when:7d", month: " when:30d" }[options.timeRange ?? "week"];
    const extra: Story[] = [];
    if (this.options.searx?.configured) {
      try {
        const results = await this.options.searx.search(query, {
          categories: "news",
          limit: options.limit ?? 10,
          timeRange: options.timeRange === "week" ? "month" : (options.timeRange as "day" | "month" | undefined)
        });
        extra.push(
          ...results.map((result) => ({
            title: result.title,
            url: result.url,
            source: hostname(result.url) ?? "Web",
            sourceUrl: result.url,
            publishedAt: result.publishedDate ? isoDate(result.publishedDate) : null,
            summary: result.content ?? null,
            alsoReportedBy: []
          }))
        );
      } catch {
        // Google News still answers.
      }
    }
    return this.collect([this.google("/search", query + when, region)], options.limit ?? 10, extra);
  }

  // Custom topics

  topics(): Array<{ id: number; name: string; query: string }> {
    return this.database.db.prepare("SELECT id,name,query FROM news_topics ORDER BY name COLLATE NOCASE").all() as any[];
  }

  addTopic(name: string, query?: string) {
    if (BUILT_IN_TOPICS.includes(name.toLowerCase() as any)) throw new Error(`${name} is already a built-in topic`);
    this.database.db
      .prepare("INSERT INTO news_topics (name,query,created_at) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET query=excluded.query")
      .run(name.trim(), (query ?? name).trim(), new Date().toISOString());
    return this.topics().find((topic) => topic.name.toLowerCase() === name.trim().toLowerCase());
  }

  removeTopic(name: string): boolean {
    return this.database.db.prepare("DELETE FROM news_topics WHERE name=? COLLATE NOCASE").run(name.trim()).changes > 0;
  }

  // Favourite and blocked sources

  sources(): SourceRule[] {
    return (this.database.db.prepare("SELECT * FROM news_sources ORDER BY kind, COALESCE(name,domain)").all() as any[]).map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      domain: row.domain,
      feedUrl: row.feed_url
    }));
  }

  addSource(rule: { kind: "favourite" | "blocked"; name?: string; domain?: string; feedUrl?: string }): SourceRule {
    let domain = rule.domain?.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "") || null;
    if (rule.feedUrl) {
      try {
        const url = new URL(rule.feedUrl);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error();
        domain ??= url.hostname.replace(/^www\./, "");
      } catch {
        throw new Error("Feed URL is not valid");
      }
    }
    if (!rule.name && !domain) throw new Error("Give a source name or a website domain");
    const result = this.database.db
      .prepare("INSERT INTO news_sources (kind,name,domain,feed_url,created_at) VALUES (?,?,?,?,?)")
      .run(rule.kind, rule.name?.trim() || null, domain, rule.feedUrl ?? null, new Date().toISOString());
    return this.sources().find((item) => item.id === Number(result.lastInsertRowid))!;
  }

  removeSource(value: string): number {
    const wanted = value.trim().toLowerCase();
    const matches = this.sources().filter(
      (rule) => String(rule.id) === wanted || rule.name?.toLowerCase() === wanted || rule.domain === wanted.replace(/^www\./, "")
    );
    const remove = this.database.db.prepare("DELETE FROM news_sources WHERE id=?");
    for (const rule of matches) remove.run(rule.id);
    return matches.length;
  }

  // Stories already told, so a briefing does not repeat yesterday's news.

  unseen(stories: Story[]): Story[] {
    const has = this.database.db.prepare("SELECT 1 FROM news_seen WHERE key=?");
    return stories.filter((story) => !has.get(seenKey(story.title)));
  }

  markSeen(stories: Story[]): void {
    const db = this.database.db;
    const insert = db.prepare("INSERT OR IGNORE INTO news_seen (key,title,seen_at) VALUES (?,?,?)");
    const at = new Date().toISOString();
    db.transaction(() => {
      for (const story of stories) insert.run(seenKey(story.title), story.title, at);
      db.prepare("DELETE FROM news_seen WHERE seen_at < ?").run(new Date(Date.now() - 14 * 86400000).toISOString());
    })();
  }
}

/** Numbered sources, so answers can cite where each story came from. */
export function citations(stories: Story[]) {
  return stories.map((story, index) => `[${index + 1}] ${story.source}: ${story.title} <${story.url}>`);
}

export function spokenHeadlines(label: string, stories: Story[]): string {
  if (!stories.length) return `There are no new ${label} headlines.`;
  const lines = stories.map((story) => `From ${story.source}: ${story.title.replace(/[.!?]*$/, "")}.`);
  return `Here ${stories.length === 1 ? "is the latest" : `are the latest ${stories.length}`} ${label} headline${stories.length === 1 ? "" : "s"}. ${lines.join(" ")}`;
}
