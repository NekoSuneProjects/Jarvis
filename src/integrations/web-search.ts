import type { SearxResult } from "./searxng.js";

export interface SearchOptions {
  categories?: string;
  language?: string;
  safesearch?: 0 | 1 | 2;
  limit?: number;
  timeRange?: "day" | "month" | "year";
}

export interface SearchBackend {
  readonly id: string;
  readonly configured: boolean;
  search(query: string, options?: SearchOptions): Promise<SearxResult[]>;
}

/**
 * Web search over one or more backends (SearXNG, OmniRoute). The preferred
 * backend goes first and the others take over when it fails. Category
 * searches (news, images, videos) go to SearXNG first, because OmniRoute's
 * search endpoint takes only a query.
 */
export class WebSearch implements SearchBackend {
  readonly id = "web";

  constructor(private readonly backends: SearchBackend[]) {}

  get configured(): boolean {
    return this.backends.some((backend) => backend.configured);
  }

  private order(options: SearchOptions): SearchBackend[] {
    const ready = this.backends.filter((backend) => backend.configured);
    if (!options.categories) return ready;
    return [
      ...ready.filter((backend) => backend.id === "searxng"),
      ...ready.filter((backend) => backend.id !== "searxng"),
    ];
  }

  async search(
    query: string,
    options: SearchOptions = {},
  ): Promise<SearxResult[]> {
    const backends = this.order(options);
    if (!backends.length)
      throw new Error(
        "No web search is configured. Set SEARXNG_URL, or OMNIROUTE_URL and OMNIROUTE_API_KEY.",
      );
    const failures: string[] = [];
    for (const backend of backends) {
      try {
        return await backend.search(query, options);
      } catch (error) {
        failures.push(
          `${backend.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    throw new Error(`Web search failed. ${failures.join("; ")}`);
  }
}
