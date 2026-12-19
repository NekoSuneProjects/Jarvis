import { z } from "zod";
import type { SearchBackend } from "../integrations/web-search.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";
import type { AiProvider } from "../ai/types.js";

const common = z.object({
  query: z.string().min(1),
  language: z.string().optional(),
  safesearch: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  limit: z.number().int().min(1).max(50).default(10),
  timeRange: z.enum(["day", "month", "year"]).optional(),
});

export function createSearchPlugin(
  search: SearchBackend,
  ai?: AiProvider,
): JarvisPlugin {
  const run = (category?: string) => async (value: z.output<typeof common>) => {
    return search.search(value.query, {
      categories: category,
      language: value.language,
      safesearch: value.safesearch,
      limit: value.limit,
      timeRange: value.timeRange,
    });
  };

  return {
    id: "search",
    name: "Web Search",
    version: "0.2.0",
    description:
      "Real-time web, news, image and video search through SearXNG or OmniRoute.",
    configured: () => search.configured,
    tools: [
      defineTool({
        name: "web.search",
        description: "Search the general web.",
        capability: "web.search",
        input: common,
        execute: run(),
      }),
      defineTool({
        name: "web.search.news",
        description: "Search recent news sources.",
        capability: "web.search",
        input: common,
        execute: run("news"),
      }),
      defineTool({
        name: "web.search.images",
        description:
          "Search images and return image/thumbnail metadata when available.",
        capability: "web.search",
        input: common,
        execute: run("images"),
      }),
      defineTool({
        name: "web.search.videos",
        description: "Search video sources.",
        capability: "web.search",
        input: common,
        execute: run("videos"),
      }),
      defineTool({
        name: "web.search.summarize",
        description:
          "Search the web and summarise the results with the AI, keeping source links.",
        capability: "web.search",
        input: common.extend({
          prompt: z
            .string()
            .default("Summarise the key findings with source URLs."),
        }),
        async execute(value) {
          if (!ai)
            throw new Error("No AI provider is available to summarise with");
          const results = await search.search(value.query, {
            language: value.language,
            safesearch: value.safesearch,
            limit: value.limit,
            timeRange: value.timeRange,
          });
          const response = await ai.chat({
            messages: [
              {
                role: "user",
                content: `${value.prompt}\n\n${results.map((item, i) => `[${i + 1}] ${item.title}\n${item.url}\n${item.content ?? ""}`).join("\n\n")}`,
              },
            ],
          });
          return { summary: response.content, results };
        },
      }),
      defineTool({
        name: "web.search.site",
        description: "Search within a specific site/domain.",
        capability: "web.search",
        input: common.extend({ site: z.string().min(1) }),
        async execute(value) {
          return search.search(`site:${value.site} ${value.query}`, {
            language: value.language,
            safesearch: value.safesearch,
            limit: value.limit,
            timeRange: value.timeRange,
          });
        },
      }),
    ],
  };
}
