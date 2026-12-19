export interface GeocodingResult {
  id?: number;
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
  timezone?: string;
}

import { offlineCache } from "../utils/offline-cache.js";

export class GeocodingIntegration {
  /** Places do not move, so a cached answer is used when the service is unreachable. */
  async search(name: string, count = 5): Promise<GeocodingResult[]> {
    return offlineCache.wrap(
      `geocoding:${name.trim().toLowerCase()}:${count}`,
      () => this.fetchSearch(name, count),
    );
  }

  private async fetchSearch(
    name: string,
    count: number,
  ): Promise<GeocodingResult[]> {
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.searchParams.set("name", name);
    url.searchParams.set("count", String(count));
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");

    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Geocoding HTTP ${response.status}`);
    const body = (await response.json()) as { results?: GeocodingResult[] };
    return body.results ?? [];
  }
}
