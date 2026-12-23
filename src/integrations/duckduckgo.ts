import { fetchWithRetry } from "../utils/http.js";
import type { SearxResult } from "./searxng.js";
import type { SearchBackend, SearchOptions } from "./web-search.js";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeHtml(text: string): string {
  return text
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") {
        const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** DuckDuckGo wraps result links in a redirect; the real address is in uddg. */
function realUrl(href: string): string {
  const decoded = decodeHtml(href);
  try {
    const url = new URL(decoded, "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    return target ?? url.toString();
  } catch {
    return decoded;
  }
}

export function parseDuckDuckGo(html: string): SearxResult[] {
  const results: SearxResult[] = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const block of blocks) {
    if (/result--ad\b/.test(block.slice(0, 200))) continue;
    const link = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
      ?? /<a[^>]+href="([^"]+)"[^>]+class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link) continue;
    const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(block);
    const url = realUrl(link[1]);
    if (!/^https?:\/\//.test(url) || url.includes("duckduckgo.com/y.js")) continue;
    results.push({
      title: decodeHtml(link[2]),
      url,
      content: snippet ? decodeHtml(snippet[1]) : undefined,
      engine: "duckduckgo"
    });
  }
  return results;
}

const REGIONS: Record<string, string> = { en: "uk-en", "en-GB": "uk-en", "en-US": "us-en", de: "de-de", fr: "fr-fr", es: "es-es" };

/**
 * A no-key fallback that reads DuckDuckGo's HTML results page. It takes only plain
 * web searches; news, image and video searches need SearXNG.
 */
export class DuckDuckGoSearch implements SearchBackend {
  readonly id = "duckduckgo";

  constructor(readonly configured: boolean, private readonly baseUrl = "https://html.duckduckgo.com/html/") {}

  async search(query: string, options: SearchOptions = {}): Promise<SearxResult[]> {
    if (options.categories && options.categories !== "general") {
      throw new Error(`DuckDuckGo fallback does not do ${options.categories} searches`);
    }
    const url = new URL(this.baseUrl);
    url.searchParams.set("q", query);
    const region = options.language ? REGIONS[options.language] : undefined;
    if (region) url.searchParams.set("kl", region);
    if (options.safesearch !== undefined) url.searchParams.set("kp", options.safesearch === 0 ? "-2" : options.safesearch === 2 ? "1" : "-1");
    if (options.timeRange) url.searchParams.set("df", { day: "d", month: "m", year: "y" }[options.timeRange]);

    const response = await fetchWithRetry(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; JarvisAssistant/1.0)", accept: "text/html" },
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(`DuckDuckGo HTTP ${response.status}`);
    return parseDuckDuckGo(await response.text()).slice(0, options.limit ?? 10);
  }
}
