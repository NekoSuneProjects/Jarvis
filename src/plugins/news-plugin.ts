import { z } from "zod";
import { announce } from "../assistant/alerts.js";
import type { EventBus } from "../events/event-bus.js";
import { BUILT_IN_TOPICS, NEWS_REGIONS, citations, findRegion, spokenHeadlines, type NewsService, type Story } from "../integrations/news.js";
import { WeatherIntegration } from "../integrations/weather.js";
import type { Settings } from "../storage/settings.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";
import type { WeatherPlaces } from "./weather-plugin.js";

const limit = z.number().int().min(1).max(50).default(10);
const region = z
  .string()
  .optional()
  .describe(`Country or region: ${NEWS_REGIONS.map((r) => r.name).join(", ")} (or uk, us...). Leave out for the chosen region`);
const topic = z
  .string()
  .default("general")
  .describe(`One of ${BUILT_IN_TOPICS.join(", ")}, or a saved custom topic`);

const brief = (stories: Story[]) =>
  stories.map((story, index) => ({
    ref: index + 1,
    title: story.title,
    source: story.source,
    url: story.url,
    publishedAt: story.publishedAt,
    summary: story.summary,
    alsoReportedBy: story.alsoReportedBy
  }));

export function createNewsPlugin(
  news: NewsService,
  settings: Settings,
  events: EventBus,
  places: WeatherPlaces,
  weather = new WeatherIntegration()
): JarvisPlugin {
  async function localStories(place: string | undefined, count: number) {
    const name = place ?? places.home()?.name;
    if (!name) throw new Error("Say which place, or save a home location with weather.location.save");
    return { place: name, ...(await news.search(name, { limit: count, timeRange: "day" })) };
  }

  async function briefing(value: { topics?: string[]; perTopic: number }) {
    const topics = value.topics?.length ? value.topics : settings.get<string[]>("news.briefingTopics", ["general"]);
    const sections: string[] = [];
    const told: Story[] = [];
    const home = places.home();

    if (home) {
      try {
        const [now, forecast, alerts] = await Promise.all([
          weather.current(home.latitude, home.longitude, places.units()),
          weather.forecast(home.latitude, home.longitude, { hours: 0, days: 1, units: places.units() }),
          weather.alerts(home.latitude, home.longitude)
        ]);
        const today = forecast.daily[0];
        const unit = forecast.units.temperature;
        sections.push(
          `Weather in ${home.name}: ${now.conditions ?? "unknown"}, ${Math.round(now.temperature ?? 0)}${unit}` +
            (today ? `, high ${Math.round(today.high ?? 0)}${unit}, low ${Math.round(today.low ?? 0)}${unit}, ${today.rainChance ?? 0}% chance of rain.` : ".")
        );
        for (const alert of alerts.alerts.slice(0, 3)) sections.push(`Weather alert: ${alert.title}.`);
      } catch (error) {
        sections.push(`Weather is unavailable (${error instanceof Error ? error.message : error}).`);
      }
    }

    for (const name of topics) {
      try {
        const { stories } = await news.headlines(name, value.perTopic * 3);
        const fresh = news.unseen(stories);
        const chosen = (fresh.length ? fresh : stories).slice(0, value.perTopic);
        told.push(...chosen);
        sections.push(spokenHeadlines(name === "general" ? "top" : name, chosen));
      } catch (error) {
        sections.push(`${name} news is unavailable (${error instanceof Error ? error.message : error}).`);
      }
    }
    news.markSeen(told);
    const date = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    return { text: [`Good day. It is ${date}.`, ...sections].join(" "), stories: brief(told), citations: citations(told) };
  }

  return {
    id: "news",
    name: "News",
    version: "0.1.0",
    description: "Headlines, news search, local news and a daily briefing from RSS feeds and Google News.",
    tools: [
      defineTool({
        name: "news.region.set",
        description: "Choose the country or region news comes from by default (United Kingdom, United States, Ireland, Canada, Australia, Germany...).",
        capability: "news.read",
        input: z.object({ region: z.string().min(2) }),
        async execute(value) {
          const found = findRegion(value.region);
          if (!found) throw new Error(`Regions: ${NEWS_REGIONS.map((r) => r.name).join(", ")}`);
          settings.set("news.region", found.id);
          return { ok: true, region: found.name };
        }
      }),
      defineTool({
        name: "news.headlines",
        description: "Latest news headlines for a region and topic (general = top stories, world, nation = that country's own news, business, technology, science, health, sports, entertainment, gaming, or a saved topic). \"UK news\" is region uk; use this rather than a web search for news. Cite the sources.",
        capability: "news.read",
        input: z.object({ topic, region, limit }),
        async execute(value) {
          const result = await news.headlines(value.topic, value.limit, value.region);
          return { topic: result.topic, region: result.region, stories: brief(result.stories), citations: citations(result.stories), failedFeeds: result.failedFeeds };
        }
      }),
      defineTool({
        name: "news.search",
        description: "Search recent news about anything. Cite the sources.",
        capability: "news.read",
        input: z.object({ query: z.string().min(1), timeRange: z.enum(["day", "week", "month"]).default("week"), region, limit }),
        async execute(value) {
          const result = await news.search(value.query, { limit: value.limit, timeRange: value.timeRange, region: value.region });
          return { stories: brief(result.stories), citations: citations(result.stories), failedFeeds: result.failedFeeds };
        }
      }),
      defineTool({
        name: "news.local",
        description: "Local news for the home location or a named place.",
        capability: "news.read",
        input: z.object({ place: z.string().optional(), limit }),
        async execute(value) {
          const result = await localStories(value.place, value.limit);
          return { place: result.place, stories: brief(result.stories), citations: citations(result.stories) };
        }
      }),
      defineTool({
        name: "news.read_aloud",
        description: "Read the latest headlines aloud on the voice satellites.",
        capability: "notifications.send",
        input: z.object({ topic, region, limit: z.number().int().min(1).max(10).default(5), device: z.string().optional() }),
        async execute(value) {
          const result = await news.headlines(value.topic, value.limit, value.region);
          const text = spokenHeadlines(value.topic === "general" ? "top" : value.topic, result.stories);
          announce(events, { text, device: value.device ?? null, chime: true });
          news.markSeen(result.stories);
          return { spoken: text, citations: citations(result.stories) };
        }
      }),
      defineTool({
        name: "briefing.daily",
        description: "Daily briefing: today's weather, weather alerts and new headlines from the chosen topics. Can be read aloud.",
        capability: "news.read",
        input: z.object({
          topics: z.array(z.string()).optional().describe("Leave out for the saved briefing topics"),
          perTopic: z.number().int().min(1).max(10).default(3),
          readAloud: z.boolean().default(false),
          device: z.string().optional()
        }),
        async execute(value) {
          const result = await briefing(value);
          if (value.readAloud) announce(events, { text: result.text, device: value.device ?? null, chime: true });
          return result;
        }
      }),
      defineTool({
        name: "news.topics",
        description: "List news topics: the built-in ones, saved custom topics and the daily briefing topics.",
        capability: "news.read",
        input: z.object({}),
        async execute() {
          return {
            builtIn: BUILT_IN_TOPICS,
            custom: news.topics(),
            briefing: settings.get<string[]>("news.briefingTopics", ["general"])
          };
        }
      }),
      defineTool({
        name: "news.topic.save",
        description: "Save a custom news topic, such as 'Formula 1' or 'local elections'.",
        capability: "news.settings",
        input: z.object({ name: z.string().min(1), query: z.string().optional().describe("Search words if different from the name") }),
        async execute(value) {
          return news.addTopic(value.name, value.query);
        }
      }),
      defineTool({
        name: "news.topic.remove",
        description: "Remove a custom news topic.",
        capability: "news.settings",
        input: z.object({ name: z.string().min(1) }),
        async execute(value) {
          if (!news.removeTopic(value.name)) throw new Error(`No custom topic called "${value.name}"`);
          return { ok: true };
        }
      }),
      defineTool({
        name: "news.briefing.topics",
        description: "Choose which news topics the daily briefing covers.",
        capability: "news.settings",
        input: z.object({ topics: z.array(z.string().min(1)).min(1) }),
        async execute(value) {
          settings.set("news.briefingTopics", value.topics);
          return { briefing: value.topics };
        }
      }),
      defineTool({
        name: "news.sources",
        description: "List favourite and blocked news sources.",
        capability: "news.read",
        input: z.object({}),
        async execute() {
          return news.sources();
        }
      }),
      defineTool({
        name: "news.source.add",
        description: "Mark a news source as a favourite (shown first; its feed is added to headlines) or block it.",
        capability: "news.settings",
        input: z.object({
          kind: z.enum(["favourite", "blocked"]),
          name: z.string().optional().describe("Source name as shown in results, such as CBC News"),
          domain: z.string().optional().describe("Website, such as cbc.ca"),
          feedUrl: z.string().optional().describe("RSS or Atom feed of a favourite source")
        }),
        async execute(value) {
          return news.addSource(value);
        }
      }),
      defineTool({
        name: "news.source.remove",
        description: "Remove a favourite or blocked news source by name, domain or id.",
        capability: "news.settings",
        input: z.object({ source: z.string().min(1) }),
        async execute(value) {
          const removed = news.removeSource(value.source);
          if (!removed) throw new Error(`No favourite or blocked source matches "${value.source}"`);
          return { removed };
        }
      })
    ]
  };
}
