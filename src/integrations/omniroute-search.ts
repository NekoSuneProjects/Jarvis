import type { SearxResult } from "./searxng.js";

export interface OmniRouteSettings {
  /** https://omni.example.com, https://omni.example.com/v1, or a full .../search URL. */
  url: string;
  apiKey: () => string;
  /** Search provider OmniRoute should use, such as searxng-search. */
  provider: string;
}

const first = (...values: unknown[]) =>
  values.find((value) => typeof value === "string" && value.trim()) as
    string | undefined;

/** The result list, wherever the gateway puts it. */
function resultList(body: any): any[] | undefined {
  const candidates = [
    body?.results,
    body?.data?.results,
    body?.data,
    body?.items,
    body?.organic_results,
    body?.web?.results,
    body,
  ];
  return candidates.find(Array.isArray);
}

export function parseOmniRouteResults(
  body: any,
  fallbackEngine: string,
): SearxResult[] {
  const list = resultList(body);
  if (!list) {
    const message = first(body?.error?.message, body?.error, body?.message);
    if (message) throw new Error(`OmniRoute: ${message}`);
    const keys =
      body && typeof body === "object"
        ? Object.keys(body).join(", ")
        : typeof body;
    throw new Error(
      `OmniRoute answered in an unexpected format (fields: ${keys})`,
    );
  }
  return list
    .map((item: any) => ({
      title: first(item?.title, item?.name) ?? "",
      url: first(item?.url, item?.link, item?.href) ?? "",
      content: first(
        item?.content,
        item?.snippet,
        item?.description,
        item?.text,
        item?.summary,
      ),
      engine:
        first(item?.engine, item?.source, body?.provider) ?? fallbackEngine,
      score: typeof item?.score === "number" ? item.score : undefined,
      publishedDate: first(
        item?.publishedDate,
        item?.published_date,
        item?.date,
        item?.published,
      ),
      img_src: first(item?.img_src, item?.image, item?.image_url),
      thumbnail_src: first(item?.thumbnail_src, item?.thumbnail),
    }))
    .filter((item) => item.url);
}

/** Web search through an OmniRoute gateway's /api/v1/search endpoint. */
export class OmniRouteSearch {
  readonly id = "omniroute";

  constructor(private readonly settings: OmniRouteSettings) {}

  get configured(): boolean {
    return Boolean(this.settings.url && this.settings.apiKey());
  }

  private endpoint(): string {
    const base = this.settings.url.replace(/\/+$/, "");
    if (/\/search$/.test(base)) return base;
    // The same base URL as OmniRoute's OpenAI-compatible API (…/v1) works too.
    return /\/v1$/.test(base) ? `${base}/search` : `${base}/v1/search`;
  }

  async search(
    query: string,
    options: { limit?: number } = {},
  ): Promise<SearxResult[]> {
    if (!this.settings.url) throw new Error("OMNIROUTE_URL is not configured");
    const key = this.settings.apiKey();
    if (!key) throw new Error("OMNIROUTE_API_KEY is not configured");
    const limit = options.limit ?? 10;
    const response = await fetch(this.endpoint(), {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        query,
        max_results: limit,
        provider: this.settings.provider,
      }),
      signal: AbortSignal.timeout(30000),
    });
    const text = await response.text();
    let body: any;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new Error(
        `OmniRoute HTTP ${response.status}: ${text.slice(0, 200)}`,
      );
    }
    if (!response.ok) {
      const message =
        first(body?.error?.message, body?.error, body?.message) ??
        text.slice(0, 200);
      throw new Error(`OmniRoute HTTP ${response.status}: ${message}`);
    }
    return parseOmniRouteResults(body, this.settings.provider).slice(0, limit);
  }
}
