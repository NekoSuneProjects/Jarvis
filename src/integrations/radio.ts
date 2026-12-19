import { randomUUID } from "node:crypto";
import type { JarvisDatabase } from "../storage/database.js";

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  homepage: string | null;
  favicon: string | null;
  country: string | null;
  countryCode: string | null;
  language: string | null;
  genres: string[];
  codec: string | null;
  bitrate: number | null;
  votes?: number;
  clicks?: number;
  custom?: boolean;
}

export interface RadioFilter {
  query?: string;
  country?: string;
  countryCode?: string;
  genre?: string;
  language?: string;
  limit?: number;
}

function station(raw: any): RadioStation {
  return {
    id: String(raw.stationuuid),
    name: String(raw.name ?? "").trim(),
    url: String(raw.url_resolved || raw.url),
    homepage: raw.homepage || null,
    favicon: raw.favicon || null,
    country: raw.country || null,
    countryCode: raw.countrycode || null,
    language: raw.language || null,
    genres: String(raw.tags ?? "")
      .split(",")
      .map((tag: string) => tag.trim())
      .filter(Boolean),
    codec: raw.codec || null,
    bitrate: raw.bitrate ? Number(raw.bitrate) : null,
    votes: raw.votes,
    clicks: raw.clickcount,
  };
}

/** Radio Browser (radio-browser.info), a free community station directory. */
export class RadioIntegration {
  constructor(
    private readonly baseUrl = "https://de1.api.radio-browser.info/json",
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async get(
    pathname: string,
    params: Record<string, string | undefined> = {},
  ): Promise<any> {
    const url = new URL(this.baseUrl + pathname);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") url.searchParams.set(key, value);
    }
    const response = await this.fetchImpl(url, {
      headers: { "user-agent": "NekoSuneJarvis/0.1" },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Radio Browser HTTP ${response.status}`);
    return response.json();
  }

  async search(filter: RadioFilter): Promise<RadioStation[]> {
    const rows = await this.get("/stations/search", {
      name: filter.query,
      country: filter.country,
      countrycode: filter.countryCode?.toUpperCase(),
      tag: filter.genre?.toLowerCase(),
      language: filter.language?.toLowerCase(),
      limit: String(filter.limit ?? 20),
      hidebroken: "true",
      order: "clickcount",
      reverse: "true",
    });
    return (rows as any[]).map(station);
  }

  async top(
    limit = 20,
    filter: Omit<RadioFilter, "query" | "limit"> = {},
  ): Promise<RadioStation[]> {
    if (
      filter.country ||
      filter.countryCode ||
      filter.genre ||
      filter.language
    ) {
      return this.search({ ...filter, limit });
    }
    return (
      (await this.get(`/stations/topclick/${limit}`, {
        hidebroken: "true",
      })) as any[]
    ).map(station);
  }

  async byId(id: string): Promise<RadioStation | undefined> {
    const rows = (await this.get(
      `/stations/byuuid/${encodeURIComponent(id)}`,
    )) as any[];
    return rows[0] ? station(rows[0]) : undefined;
  }

  async countries(query?: string, limit = 50) {
    const rows = (await this.get(
      query ? `/countries/${encodeURIComponent(query)}` : "/countries",
      {
        order: "stationcount",
        reverse: "true",
        hidebroken: "true",
      },
    )) as Array<{ name: string; iso_3166_1: string; stationcount: number }>;
    return rows.slice(0, limit).map((row) => ({
      name: row.name,
      code: row.iso_3166_1,
      stations: row.stationcount,
    }));
  }

  async genres(query?: string, limit = 50) {
    const rows = (await this.get(
      query ? `/tags/${encodeURIComponent(query)}` : "/tags",
      {
        order: "stationcount",
        reverse: "true",
        hidebroken: "true",
        limit: String(limit),
      },
    )) as Array<{ name: string; stationcount: number }>;
    return rows
      .slice(0, limit)
      .map((row) => ({ name: row.name, stations: row.stationcount }));
  }

  /** Radio Browser asks clients to report plays so its popularity ranking stays useful. */
  async countClick(id: string): Promise<void> {
    await this.get(`/url/${encodeURIComponent(id)}`).catch(() => {});
  }
}

export class RadioFavourites {
  constructor(private readonly database: JarvisDatabase) {}

  list(): RadioStation[] {
    return (
      this.database.db
        .prepare("SELECT * FROM radio_favourites ORDER BY name COLLATE NOCASE")
        .all() as any[]
    ).map((row) => ({
      id: row.id,
      name: row.name,
      url: row.url,
      homepage: row.homepage,
      favicon: row.favicon,
      country: row.country,
      countryCode: row.country_code,
      language: row.language,
      genres: JSON.parse(row.genres_json),
      codec: row.codec,
      bitrate: row.bitrate,
      custom: Boolean(row.custom),
    }));
  }

  find(nameOrId: string): RadioStation | undefined {
    const wanted = nameOrId.trim().toLowerCase();
    const all = this.list();
    return (
      all.find(
        (item) => item.id === nameOrId || item.name.toLowerCase() === wanted,
      ) ?? all.find((item) => item.name.toLowerCase().includes(wanted))
    );
  }

  save(item: Omit<RadioStation, "id"> & { id?: string }): RadioStation {
    let url: URL;
    try {
      url = new URL(item.url);
    } catch {
      throw new Error("Stream URL is not valid");
    }
    if (!["http:", "https:"].includes(url.protocol))
      throw new Error("Stream URL must use http or https");
    const saved: RadioStation = {
      ...item,
      id: item.id ?? `custom-${randomUUID()}`,
      url: url.toString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO radio_favourites
         (id,name,url,homepage,favicon,country,country_code,language,genres_json,codec,bitrate,custom,created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url,homepage=excluded.homepage,
           favicon=excluded.favicon,country=excluded.country,country_code=excluded.country_code,
           language=excluded.language,genres_json=excluded.genres_json,codec=excluded.codec,bitrate=excluded.bitrate`,
      )
      .run(
        saved.id,
        saved.name,
        saved.url,
        saved.homepage ?? null,
        saved.favicon ?? null,
        saved.country ?? null,
        saved.countryCode ?? null,
        saved.language ?? null,
        JSON.stringify(saved.genres ?? []),
        saved.codec ?? null,
        saved.bitrate ?? null,
        saved.custom ? 1 : 0,
        new Date().toISOString(),
      );
    return saved;
  }

  remove(nameOrId: string): boolean {
    const found = this.find(nameOrId);
    if (!found) return false;
    return (
      this.database.db
        .prepare("DELETE FROM radio_favourites WHERE id=?")
        .run(found.id).changes > 0
    );
  }
}
