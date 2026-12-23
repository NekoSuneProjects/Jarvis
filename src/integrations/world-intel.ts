import fs from "node:fs/promises";
import path from "node:path";
import * as satellite from "satellite.js";

/**
 * Live public signals for the World View: aircraft, satellites, earthquakes,
 * weather, ocean buoys, ships, radio repeaters, ATC frequencies and live TV.
 * Every source here is public and needs no key, apart from ships (aisstream.io).
 */

const USER_AGENT = "NekoSune-Jarvis/0.1 (self-hosted assistant)";

export interface Point {
  lat: number;
  lon: number;
}

export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in kilometres. */
export function distanceKm(a: Point, b: Point): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing from a to b, in degrees. */
export function bearing(a: Point, b: Point): number {
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function inBounds(point: Point, bounds: Bounds): boolean {
  if (point.lat < bounds.south || point.lat > bounds.north) return false;
  return bounds.west <= bounds.east
    ? point.lon >= bounds.west && point.lon <= bounds.east
    : point.lon >= bounds.west || point.lon <= bounds.east; // crosses the antimeridian
}

export function boundsAround(center: Point, radiusKm: number): Bounds {
  const dLat = radiusKm / 111;
  const dLon = radiusKm / (111 * Math.max(0.1, Math.cos(toRad(center.lat))));
  return {
    south: Math.max(-90, center.lat - dLat),
    north: Math.min(90, center.lat + dLat),
    west: ((center.lon - dLon + 540) % 360) - 180,
    east: ((center.lon + dLon + 540) % 360) - 180
  };
}

/** A small time-based cache, with one fetch at a time per key. */
class Cache {
  private entries = new Map<string, { at: number; value: unknown }>();
  private pending = new Map<string, Promise<unknown>>();

  async get<T>(key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.value as T;
    const running = this.pending.get(key);
    if (running) return running as Promise<T>;
    const next = load()
      .then((value) => {
        this.entries.set(key, { at: Date.now(), value });
        return value;
      })
      .catch((error) => {
        // A stale answer beats none when a feed is briefly down.
        if (hit) return hit.value as T;
        throw error;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, next);
    return next;
  }
}

type Fetch = typeof fetch;

export interface WorldIntelOptions {
  dataDir: string;
  fetch?: Fetch;
  /** A local dump1090 / readsb / tar1090 aircraft.json URL. */
  adsbLocalUrl?: string;
  aisApiKey?: string;
  now?: () => Date;
}

// ------------------------------------------------------------ aircraft

export interface Aircraft {
  id: string;
  callsign: string | null;
  registration: string | null;
  type: string | null;
  lat: number;
  lon: number;
  /** Feet; null on the ground or unknown. */
  altitude: number | null;
  onGround: boolean;
  /** Knots. */
  speed: number | null;
  track: number | null;
  verticalRate: number | null;
  squawk: string | null;
  emergency: string | null;
  military: boolean;
  category: string | null;
  source: "adsb.lol" | "opensky" | "local";
  seenSeconds: number | null;
  distanceKm?: number;
  bearing?: number;
}

const EMERGENCY_SQUAWKS: Record<string, string> = {
  "7500": "hijack",
  "7600": "radio failure",
  "7700": "emergency"
};

/** One aircraft from the readsb JSON used by adsb.lol, dump1090, readsb and tar1090. */
export function parseReadsb(item: any, source: Aircraft["source"]): Aircraft | undefined {
  const lat = Number(item.lat ?? item.lastPosition?.lat);
  const lon = Number(item.lon ?? item.lastPosition?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  const ground = item.alt_baro === "ground";
  const squawk = item.squawk ? String(item.squawk) : null;
  const emergency =
    item.emergency && item.emergency !== "none" ? String(item.emergency) : squawk ? EMERGENCY_SQUAWKS[squawk] ?? null : null;
  return {
    id: String(item.hex ?? "").replace(/^~/, ""),
    callsign: item.flight ? String(item.flight).trim() || null : null,
    registration: item.r ?? null,
    type: item.t ?? null,
    lat,
    lon,
    altitude: ground ? 0 : Number.isFinite(Number(item.alt_baro)) ? Number(item.alt_baro) : Number.isFinite(Number(item.alt_geom)) ? Number(item.alt_geom) : null,
    onGround: ground,
    speed: Number.isFinite(Number(item.gs)) ? Number(item.gs) : null,
    track: Number.isFinite(Number(item.track ?? item.true_heading)) ? Number(item.track ?? item.true_heading) : null,
    verticalRate: Number.isFinite(Number(item.baro_rate ?? item.geom_rate)) ? Number(item.baro_rate ?? item.geom_rate) : null,
    squawk,
    emergency,
    military: Boolean((Number(item.dbFlags) || 0) & 1),
    category: item.category ?? null,
    source,
    seenSeconds: Number.isFinite(Number(item.seen_pos ?? item.seen)) ? Number(item.seen_pos ?? item.seen) : null
  };
}

/** One state vector from the OpenSky REST API. */
export function parseOpenSky(state: any[]): Aircraft | undefined {
  const [icao24, callsign, , , lastContact, lon, lat, baroAltitude, onGround, velocity, track, verticalRate, , geoAltitude, squawk] =
    state;
  if (typeof lat !== "number" || typeof lon !== "number") return undefined;
  const metres = typeof baroAltitude === "number" ? baroAltitude : typeof geoAltitude === "number" ? geoAltitude : null;
  return {
    id: String(icao24),
    callsign: callsign ? String(callsign).trim() || null : null,
    registration: null,
    type: null,
    lat,
    lon,
    altitude: onGround ? 0 : metres === null ? null : Math.round(metres * 3.28084),
    onGround: Boolean(onGround),
    speed: typeof velocity === "number" ? Math.round(velocity * 1.94384) : null,
    track: typeof track === "number" ? track : null,
    verticalRate: typeof verticalRate === "number" ? Math.round(verticalRate * 196.85) : null,
    squawk: squawk ?? null,
    emergency: squawk ? EMERGENCY_SQUAWKS[squawk] ?? null : null,
    military: false,
    category: null,
    source: "opensky",
    seenSeconds: typeof lastContact === "number" ? Math.max(0, Date.now() / 1000 - lastContact) : null
  };
}

// ------------------------------------------------------------ satellites

export interface OrbitalElements {
  OBJECT_NAME: string;
  OBJECT_ID: string;
  NORAD_CAT_ID: number;
  EPOCH: string;
  [key: string]: unknown;
}

export interface SatellitePosition {
  id: number;
  name: string;
  group: string;
  lat: number;
  lon: number;
  /** Kilometres above the surface. */
  altitudeKm: number;
  /** Kilometres per second. */
  speedKms: number;
  elevation?: number;
  azimuth?: number;
  rangeKm?: number;
}

export interface SatellitePass {
  name: string;
  id: number;
  rise: string;
  peak: string;
  set: string;
  maxElevation: number;
  riseAzimuth: number;
  setAzimuth: number;
  /** The satellite is sunlit while the sky is dark at the observer: it can be seen by eye. */
  visible: boolean;
}

export const SATELLITE_GROUPS: Record<string, string> = {
  stations: "Space stations",
  visual: "Brightest satellites",
  starlink: "Starlink",
  "gps-ops": "GPS",
  "glo-ops": "GLONASS",
  galileo: "Galileo",
  weather: "Weather satellites",
  geo: "Geostationary",
  science: "Science",
  "last-30-days": "Launched in the last 30 days"
};

/** The Sun's position as a unit vector in the ECI frame (low-precision, about 0.01°). */
export function sunEci(date: Date): { x: number; y: number; z: number } {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const meanLongitude = toRad((280.46 + 0.9856474 * n) % 360);
  const meanAnomaly = toRad((357.528 + 0.9856003 * n) % 360);
  const eclipticLongitude = meanLongitude + toRad(1.915) * Math.sin(meanAnomaly) + toRad(0.02) * Math.sin(2 * meanAnomaly);
  const obliquity = toRad(23.439 - 0.0000004 * n);
  return {
    x: Math.cos(eclipticLongitude),
    y: Math.cos(obliquity) * Math.sin(eclipticLongitude),
    z: Math.sin(obliquity) * Math.sin(eclipticLongitude)
  };
}

/** True when a satellite at this ECI position (km) is in sunlight, using a cylindrical shadow. */
export function sunlit(position: { x: number; y: number; z: number }, date: Date): boolean {
  const sun = sunEci(date);
  const along = position.x * sun.x + position.y * sun.y + position.z * sun.z;
  if (along > 0) return true;
  const perpendicular = Math.sqrt(Math.max(0, position.x ** 2 + position.y ** 2 + position.z ** 2 - along ** 2));
  return perpendicular > 6371;
}

/** The Sun's elevation in degrees at a place. */
export function sunElevation(place: Point, date: Date): number {
  const sun = sunEci(date);
  const gmst = satellite.gstime(date);
  const ecf = satellite.eciToEcf({ x: sun.x * 1.496e8, y: sun.y * 1.496e8, z: sun.z * 1.496e8 }, gmst);
  const look = satellite.ecfToLookAngles(
    { longitude: toRad(place.lon), latitude: toRad(place.lat), height: 0 },
    ecf
  );
  return toDeg(look.elevation);
}

// ------------------------------------------------------------ earthquakes, storms, buoys

export interface Earthquake {
  id: string;
  magnitude: number;
  place: string;
  time: string;
  lat: number;
  lon: number;
  depthKm: number;
  tsunami: boolean;
  alert: string | null;
  url: string;
}

export interface OceanStation {
  id: string;
  lat: number;
  lon: number;
  time: string | null;
  windDirection: number | null;
  /** Metres per second. */
  windSpeed: number | null;
  gust: number | null;
  /** Metres. */
  waveHeight: number | null;
  wavePeriod: number | null;
  /** Hectopascals. */
  pressure: number | null;
  airTemperature: number | null;
  waterTemperature: number | null;
  url: string;
}

/** NDBC latest_obs.txt: a fixed-width table where MM means missing. */
export function parseNdbcLatest(text: string): OceanStation[] {
  const value = (raw: string | undefined) => (raw === undefined || raw === "MM" || raw === "" ? null : Number(raw));
  const stations: OceanStation[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const c = line.trim().split(/\s+/);
    const lat = Number(c[1]);
    const lon = Number(c[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const [yyyy, mm, dd, hh, mi] = c.slice(3, 8);
    stations.push({
      id: c[0],
      lat,
      lon,
      time: yyyy && mm ? `${yyyy}-${mm}-${dd}T${hh}:${mi}:00Z` : null,
      windDirection: value(c[8]),
      windSpeed: value(c[9]),
      gust: value(c[10]),
      waveHeight: value(c[11]),
      wavePeriod: value(c[12]),
      pressure: value(c[15]),
      airTemperature: value(c[17]),
      waterTemperature: value(c[18]),
      url: `https://www.ndbc.noaa.gov/station_page.php?station=${encodeURIComponent(c[0].toLowerCase())}`
    });
  }
  return stations;
}

export interface StormReport {
  kind: "tornado" | "wind" | "hail";
  time: string;
  /** EF/F scale for tornadoes, knots (or UNK) for wind, inches for hail. */
  magnitude: string;
  location: string;
  county: string;
  state: string;
  lat: number;
  lon: number;
  comments: string;
  derecho: boolean;
}

/** One RFC 4180 CSV line. */
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(field);
      field = "";
    } else field += ch;
  }
  out.push(field);
  return out;
}

/** SPC daily storm reports: three CSV sections (tornado, wind, hail), each with its own header. */
export function parseSpcReports(text: string, date: string): StormReport[] {
  const reports: StormReport[] = [];
  let kind: StormReport["kind"] | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("Time,")) {
      kind = /F[_-]Scale/i.test(line) ? "tornado" : line.includes("Speed") ? "wind" : line.includes("Size") ? "hail" : undefined;
      continue;
    }
    if (!kind) continue;
    // Comments may hold commas without quotes, so the first seven fields are split off and the rest is the comment.
    const parts = line.split(",");
    if (parts.length < 7) continue;
    const [time, magnitude, location, county, state, lat, lon] = parts;
    const comments = parts.slice(7).join(",").trim();
    const latN = Number(lat);
    const lonN = Number(lon);
    if (!Number.isFinite(latN) || !Number.isFinite(lonN)) continue;
    reports.push({
      kind,
      // SPC days run 12Z to 12Z, so reports before 1200 UTC belong to the next calendar day.
      time: `${date} ${time.slice(0, 2)}:${time.slice(2, 4)} UTC`,
      magnitude: kind === "hail" && /^\d+$/.test(magnitude) ? `${(Number(magnitude) / 100).toFixed(2)} in` : kind === "wind" && /^\d+$/.test(magnitude) ? `${magnitude} kt` : magnitude,
      location,
      county,
      state,
      lat: latN,
      lon: lonN,
      comments,
      derecho: /derecho/i.test(comments)
    });
  }
  return reports;
}

/** AWC gives observation times as ISO text, older feeds as epoch seconds. */
export function pirepTime(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = typeof value === "number" || /^\d+$/.test(String(value)) ? new Date(Number(value) * 1000) : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// ------------------------------------------------------------ repeaters, ATC

export interface Repeater {
  id: number;
  callsign: string;
  lat: number;
  lon: number;
  city: string;
  mode: string;
  /** Output frequency in MHz. */
  frequencyMhz: number;
  /** Input offset in MHz. */
  offsetMhz: number;
  tone: string | null;
  group: string | null;
  description: string;
  distanceKm?: number;
}

/** Hz from HearHam as MHz, the way the PR displays them (145270000 -> 145.27). */
export function hzToMhz(hz: number): number {
  return Math.round((hz / 1e6) * 100000) / 100000;
}

export interface AtcChannel {
  airport: string;
  airportName: string;
  type: string;
  description: string;
  frequencyMhz: number;
  lat: number;
  lon: number;
  distanceKm?: number;
}

/**
 * Reads the two-decimal shorthand pilots use for 25 kHz channels: 118.72 means
 * 118.725 and 118.77 means 118.775. Full values pass through.
 */
export function normaliseAtcFrequency(input: number | string): number {
  const text = String(input).trim();
  const value = Number(text);
  if (!Number.isFinite(value)) throw new Error(`"${input}" is not a frequency`);
  if (value < 108 || value > 137) throw new Error("Airband frequencies are 108 to 137 MHz");
  const decimals = text.split(".")[1] ?? "";
  if (decimals.length === 2 && (decimals.endsWith("2") || decimals.endsWith("7"))) return Number((value + 0.005).toFixed(3));
  return Number(value.toFixed(3));
}

// ------------------------------------------------------------ live TV

export interface TvChannel {
  id: string;
  name: string;
  country: string | null;
  categories: string[];
  network: string | null;
  website: string | null;
  streams: Array<{ url: string; quality: string | null; title: string | null; referrer: string | null; userAgent: string | null }>;
}

// ------------------------------------------------------------ the service

export class WorldIntel {
  private readonly cache = new Cache();
  private readonly fetchImpl: Fetch;
  private readonly now: () => Date;

  constructor(private readonly options: WorldIntelOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  private async get(url: string, timeoutMs = 20000): Promise<Response> {
    const response = await this.fetchImpl(url, {
      headers: { "user-agent": USER_AGENT, accept: "application/json, text/plain, */*" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
    return response;
  }

  private async json<T>(url: string, timeoutMs?: number): Promise<T> {
    return (await (await this.get(url, timeoutMs)).json()) as T;
  }

  private async text(url: string, timeoutMs?: number): Promise<string> {
    return (await this.get(url, timeoutMs)).text();
  }

  /** Large reference files are kept on disk for a day, so a restart does not fetch them again. */
  private async fileCache(name: string, url: string, maxAgeMs: number, timeoutMs = 60000): Promise<string> {
    const file = path.join(this.options.dataDir, "world-cache", name);
    try {
      const stat = await fs.stat(file);
      if (Date.now() - stat.mtimeMs < maxAgeMs) return await fs.readFile(file, "utf8");
    } catch {
      // Not cached yet.
    }
    try {
      const body = await this.text(url, timeoutMs);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
      return body;
    } catch (error) {
      // An old copy is better than nothing.
      try {
        return await fs.readFile(file, "utf8");
      } catch {
        throw error;
      }
    }
  }

  // ---------------------------------------------------------- aircraft

  /** Aircraft within [radiusKm] (at most 460 km) of a point. */
  async aircraft(center: Point, radiusKm = 100): Promise<{ source: string; aircraft: Aircraft[] }> {
    const radius = Math.min(Math.max(radiusKm, 1), 460);
    const key = `aircraft:${center.lat.toFixed(2)},${center.lon.toFixed(2)},${Math.round(radius)}`;
    return this.cache.get(key, 5000, async () => {
      let list: Aircraft[] = [];
      let source = "adsb.lol";
      const local = await this.localAircraft().catch(() => [] as Aircraft[]);
      try {
        const nm = Math.ceil(radius / 1.852);
        const json = await this.json<{ ac?: unknown[] }>(
          `https://api.adsb.lol/v2/point/${center.lat.toFixed(4)}/${center.lon.toFixed(4)}/${Math.min(nm, 250)}`
        );
        list = (json.ac ?? []).map((item) => parseReadsb(item, "adsb.lol")).filter((a): a is Aircraft => Boolean(a));
      } catch {
        source = "opensky";
        const b = boundsAround(center, radius);
        const json = await this.json<{ states?: any[][] }>(
          `https://opensky-network.org/api/states/all?lamin=${b.south}&lomin=${b.west}&lamax=${b.north}&lomax=${b.east}`
        );
        list = (json.states ?? []).map(parseOpenSky).filter((a): a is Aircraft => Boolean(a));
      }
      // A local receiver's view wins for the aircraft it can hear.
      const merged = new Map(list.map((a) => [a.id, a]));
      for (const a of local) merged.set(a.id, a);
      if (local.length) source = `${source}+local`;
      const result = [...merged.values()]
        .map((a) => ({ ...a, distanceKm: Math.round(distanceKm(center, a) * 10) / 10, bearing: Math.round(bearing(center, a)) }))
        .filter((a) => a.distanceKm! <= radius)
        .sort((a, b) => a.distanceKm! - b.distanceKm!);
      return { source, aircraft: result };
    });
  }

  /** Aircraft heard by a local dump1090/readsb receiver, if one is set. */
  async localAircraft(): Promise<Aircraft[]> {
    if (!this.options.adsbLocalUrl) return [];
    return this.cache.get("aircraft:local", 2000, async () => {
      const json = await this.json<{ aircraft?: unknown[] }>(this.options.adsbLocalUrl!, 5000);
      return (json.aircraft ?? []).map((item) => parseReadsb(item, "local")).filter((a): a is Aircraft => Boolean(a));
    });
  }

  /** Aircraft squawking 7500, 7600 or 7700 anywhere in the world. */
  async emergencies(): Promise<Aircraft[]> {
    return this.cache.get("aircraft:emergency", 15000, async () => {
      const lists = await Promise.all(
        ["7500", "7600", "7700"].map((code) =>
          this.json<{ ac?: unknown[] }>(`https://api.adsb.lol/v2/sqk/${code}`).catch(() => ({ ac: [] }))
        )
      );
      return lists.flatMap((json) => (json.ac ?? []).map((item) => parseReadsb(item, "adsb.lol")).filter((a): a is Aircraft => Boolean(a)));
    });
  }

  /** Military aircraft broadcasting ADS-B, worldwide. */
  async military(): Promise<Aircraft[]> {
    return this.cache.get("aircraft:mil", 15000, async () => {
      const json = await this.json<{ ac?: unknown[] }>("https://api.adsb.lol/v2/mil");
      return (json.ac ?? []).map((item) => parseReadsb(item, "adsb.lol")).filter((a): a is Aircraft => Boolean(a)).map((a) => ({ ...a, military: true }));
    });
  }

  /** Find an aircraft by callsign, registration or ICAO hex. */
  async findAircraft(query: string): Promise<Aircraft[]> {
    const q = query.trim().toUpperCase().replace(/\s+/g, "");
    if (!q) return [];
    const route = /^[0-9A-F]{6}$/.test(q) ? `hex/${q.toLowerCase()}` : /^[A-Z]{1,2}-?[A-Z0-9]{1,5}$/.test(q) && q.includes("-") ? `reg/${q}` : `callsign/${q}`;
    const json = await this.json<{ ac?: unknown[] }>(`https://api.adsb.lol/v2/${route}`);
    return (json.ac ?? []).map((item) => parseReadsb(item, "adsb.lol")).filter((a): a is Aircraft => Boolean(a));
  }

  // ---------------------------------------------------------- satellites

  async orbitalElements(group: string): Promise<OrbitalElements[]> {
    if (!SATELLITE_GROUPS[group]) throw new Error(`Unknown satellite group. Use one of: ${Object.keys(SATELLITE_GROUPS).join(", ")}`);
    // CelesTrak asks clients not to download the same group more than every two hours.
    const text = await this.fileCache(
      `celestrak-${group}.json`,
      `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`,
      2 * 3600_000
    );
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error(`CelesTrak returned no elements for ${group}`);
    return parsed as OrbitalElements[];
  }

  private records = new Map<string, { at: number; list: Array<{ elements: OrbitalElements; record: satellite.SatRec }> }>();

  private async satrecs(group: string) {
    const hit = this.records.get(group);
    if (hit && Date.now() - hit.at < 3600_000) return hit.list;
    const elements = await this.orbitalElements(group);
    const list = elements.flatMap((e) => {
      try {
        return [{ elements: e, record: satellite.json2satrec(e as unknown as satellite.OMMJsonObject) }];
      } catch {
        return [];
      }
    });
    this.records.set(group, { at: Date.now(), list });
    return list;
  }

  /** Where each satellite of a group is now, and how it looks from [observer]. */
  async satellites(group = "stations", observer?: Point, limit = 2000, when = this.now()): Promise<SatellitePosition[]> {
    const gmst = satellite.gstime(when);
    const out: SatellitePosition[] = [];
    for (const { elements, record } of await this.satrecs(group)) {
      const state = satellite.propagate(record, when);
      if (!state || typeof state.position !== "object" || !state.position) continue;
      const geo = satellite.eciToGeodetic(state.position, gmst);
      const v = state.velocity as satellite.EciVec3<number>;
      const position: SatellitePosition = {
        id: Number(elements.NORAD_CAT_ID),
        name: elements.OBJECT_NAME,
        group,
        lat: toDeg(geo.latitude),
        lon: toDeg(geo.longitude),
        altitudeKm: Math.round(geo.height),
        speedKms: Math.round(Math.sqrt(v.x ** 2 + v.y ** 2 + v.z ** 2) * 100) / 100
      };
      if (observer) {
        const look = satellite.ecfToLookAngles(
          { longitude: toRad(observer.lon), latitude: toRad(observer.lat), height: 0 },
          satellite.eciToEcf(state.position, gmst)
        );
        position.elevation = Math.round(toDeg(look.elevation) * 10) / 10;
        position.azimuth = Math.round(toDeg(look.azimuth));
        position.rangeKm = Math.round(look.rangeSat);
      }
      out.push(position);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** The ground track of one satellite, from [minutesBefore] to [minutesAfter]. */
  async orbit(group: string, id: number, minutesBefore = 45, minutesAfter = 90): Promise<Array<[number, number]>> {
    const found = (await this.satrecs(group)).find((s) => Number(s.elements.NORAD_CAT_ID) === id);
    if (!found) throw new Error(`Satellite ${id} is not in ${group}`);
    const track: Array<[number, number]> = [];
    const start = this.now().getTime();
    for (let m = -minutesBefore; m <= minutesAfter; m += 1) {
      const date = new Date(start + m * 60_000);
      const state = satellite.propagate(found.record, date);
      if (!state || typeof state.position !== "object" || !state.position) continue;
      const geo = satellite.eciToGeodetic(state.position, satellite.gstime(date));
      track.push([Math.round(toDeg(geo.longitude) * 1000) / 1000, Math.round(toDeg(geo.latitude) * 1000) / 1000]);
    }
    return track;
  }

  /** The next passes of satellites over [observer] above [minElevation] degrees. */
  async passes(
    observer: Point,
    options: { group?: string; name?: string; hours?: number; minElevation?: number; limit?: number } = {}
  ): Promise<SatellitePass[]> {
    const group = options.group ?? "stations";
    const wanted = options.name?.toLowerCase();
    const sats = (await this.satrecs(group)).filter((s) => !wanted || s.elements.OBJECT_NAME.toLowerCase().includes(wanted)).slice(0, 60);
    const hours = Math.min(Math.max(options.hours ?? 24, 1), 72);
    const minElevation = options.minElevation ?? 10;
    const site = { longitude: toRad(observer.lon), latitude: toRad(observer.lat), height: 0 };
    const start = this.now().getTime();
    const passes: SatellitePass[] = [];

    const look = (record: satellite.SatRec, date: Date) => {
      const state = satellite.propagate(record, date);
      if (!state || typeof state.position !== "object" || !state.position) return undefined;
      const angles = satellite.ecfToLookAngles(site, satellite.eciToEcf(state.position, satellite.gstime(date)));
      return { elevation: toDeg(angles.elevation), azimuth: toDeg(angles.azimuth), position: state.position };
    };

    for (const { elements, record } of sats) {
      let inPass: { rise: Date; riseAz: number; peak: Date; max: number; visible: boolean } | undefined;
      for (let t = 0; t <= hours * 3600; t += 30) {
        const date = new Date(start + t * 1000);
        const l = look(record, date);
        if (!l) continue;
        if (l.elevation > 0) {
          if (!inPass) inPass = { rise: date, riseAz: l.azimuth, peak: date, max: l.elevation, visible: false };
          if (l.elevation > inPass.max) {
            inPass.max = l.elevation;
            inPass.peak = date;
          }
          if (l.elevation > 10 && sunlit(l.position as { x: number; y: number; z: number }, date) && sunElevation(observer, date) < -6) {
            inPass.visible = true;
          }
        } else if (inPass) {
          if (inPass.max >= minElevation) {
            passes.push({
              name: elements.OBJECT_NAME,
              id: Number(elements.NORAD_CAT_ID),
              rise: inPass.rise.toISOString(),
              peak: inPass.peak.toISOString(),
              set: date.toISOString(),
              maxElevation: Math.round(inPass.max),
              riseAzimuth: Math.round(inPass.riseAz),
              setAzimuth: Math.round(l.azimuth),
              visible: inPass.visible
            });
          }
          inPass = undefined;
        }
      }
    }
    // Modules of one station (ISS Zarya, Nauka, Poisk) share an orbit: keep one pass each.
    const seen = new Set<string>();
    return passes
      .sort((a, b) => a.rise.localeCompare(b.rise))
      .filter((pass) => {
        const key = `${pass.rise.slice(0, 16)}:${pass.maxElevation}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, options.limit ?? 20);
  }

  // ---------------------------------------------------------- earth and weather

  async earthquakes(minMagnitude = 2.5, period: "hour" | "day" | "week" | "month" = "day"): Promise<Earthquake[]> {
    const feed = minMagnitude >= 4.5 ? "4.5" : minMagnitude >= 2.5 ? "2.5" : minMagnitude >= 1 ? "1.0" : "all";
    const json = await this.cache.get(`quakes:${feed}:${period}`, 60_000, () =>
      this.json<{ features: any[] }>(`https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/${feed}_${period}.geojson`)
    );
    return json.features
      .map((f) => ({
        id: String(f.id),
        magnitude: Number(f.properties.mag),
        place: String(f.properties.place ?? ""),
        time: new Date(f.properties.time).toISOString(),
        lon: f.geometry.coordinates[0],
        lat: f.geometry.coordinates[1],
        depthKm: f.geometry.coordinates[2],
        tsunami: f.properties.tsunami === 1,
        alert: f.properties.alert ?? null,
        url: String(f.properties.url ?? "")
      }))
      .filter((q) => q.magnitude >= minMagnitude)
      .sort((a, b) => b.time.localeCompare(a.time));
  }

  /** RainViewer radar frames: past observations and a short nowcast, as tile URL templates. */
  async radarFrames(): Promise<{ generated: string; frames: Array<{ time: string; tiles: string; nowcast: boolean }>; attribution: string }> {
    const json = await this.cache.get("radar", 120_000, () =>
      this.json<{ host: string; generated: number; radar: { past: Array<{ time: number; path: string }>; nowcast?: Array<{ time: number; path: string }> } }>(
        "https://api.rainviewer.com/public/weather-maps.json"
      )
    );
    const frame = (f: { time: number; path: string }, nowcast: boolean) => ({
      time: new Date(f.time * 1000).toISOString(),
      // Colour scheme 2 (universal blue), smoothed, with snow.
      tiles: `${json.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`,
      nowcast
    });
    return {
      generated: new Date(json.generated * 1000).toISOString(),
      frames: [...json.radar.past.map((f) => frame(f, false)), ...(json.radar.nowcast ?? []).map((f) => frame(f, true))],
      attribution: "Radar © RainViewer"
    };
  }

  /** Active tropical cyclones from the US National Hurricane Center. */
  async cyclones(): Promise<Array<{ id: string; name: string; classification: string; intensityKt: number | null; pressureMb: number | null; lat: number; lon: number; movement: string; advisoryUrl: string | null }>> {
    const json = await this.cache.get("cyclones", 10 * 60_000, () =>
      this.json<{ activeStorms?: any[] }>("https://www.nhc.noaa.gov/CurrentStorms.json")
    );
    return (json.activeStorms ?? []).map((s) => ({
      id: String(s.id),
      name: String(s.name),
      classification: String(s.classification ?? ""),
      intensityKt: s.intensity ? Number(s.intensity) : null,
      pressureMb: s.pressure ? Number(s.pressure) : null,
      lat: Number(s.latitudeNumeric ?? s.latitude),
      lon: Number(s.longitudeNumeric ?? s.longitude),
      movement: `${s.movementDir ?? "?"}° at ${s.movementSpeed ?? "?"} mph`,
      advisoryUrl: s.publicAdvisory?.url ?? null
    }));
  }

  /** PR #1130: NOAA NDBC buoys and coastal stations. */
  async oceanStations(bounds?: Bounds): Promise<OceanStation[]> {
    const stations = await this.cache.get("ndbc", 10 * 60_000, async () =>
      parseNdbcLatest(await this.text("https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt"))
    );
    return bounds ? stations.filter((s) => inBounds(s, bounds)) : stations;
  }

  /** PR #2308: SPC storm reports (tornado, wind, hail) for one day or a span of up to seven days. */
  async stormReports(date: string, days = 1): Promise<StormReport[]> {
    const start = new Date(`${date}T12:00:00Z`);
    if (Number.isNaN(start.getTime())) throw new Error("Give the date as YYYY-MM-DD");
    if (start.getUTCFullYear() < 2004) throw new Error("SPC daily reports in this format start in 2004");
    const span = Math.min(Math.max(Math.round(days), 1), 7);
    const all: StormReport[] = [];
    for (let i = 0; i < span; i++) {
      const day = new Date(start.getTime() + i * 86400_000);
      const iso = day.toISOString().slice(0, 10);
      const code = iso.slice(2).replaceAll("-", "");
      // Recent days have a filtered file (duplicates removed); older ones only the raw list.
      const reports = await this.cache.get(`spc:${code}`, 3600_000, async () => {
        const text = await this.text(`https://www.spc.noaa.gov/climo/reports/${code}_rpts_filtered.csv`).catch(() =>
          this.text(`https://www.spc.noaa.gov/climo/reports/${code}_rpts.csv`)
        );
        return parseSpcReports(text, iso);
      }).catch(() => [] as StormReport[]);
      all.push(...reports);
    }
    return all;
  }

  /** PR #2577: pilot reports of moderate or worse turbulence or icing in the last three hours. */
  async pilotReports(bounds: Bounds): Promise<Array<{ id: string; lat: number; lon: number; aircraft: string | null; flightLevel: number | null; turbulence: string | null; icing: string | null; time: string | null; raw: string }>> {
    const bbox = `${bounds.south.toFixed(2)},${bounds.west.toFixed(2)},${bounds.north.toFixed(2)},${bounds.east.toFixed(2)}`;
    const json = await this.cache.get(`pirep:${bbox}`, 5 * 60_000, () =>
      this.json<{ features?: any[] }>(`https://aviationweather.gov/api/data/pirep?format=geojson&age=3&inten=mod&bbox=${bbox}`)
    );
    return (json.features ?? []).map((f, i) => ({
      id: String(f.id ?? f.properties?.pirepId ?? i),
      lon: f.geometry?.coordinates?.[0],
      lat: f.geometry?.coordinates?.[1],
      aircraft: f.properties?.acType ?? null,
      flightLevel: f.properties?.fltlvl ?? null,
      turbulence: f.properties?.tbInt1 ?? null,
      icing: f.properties?.icgInt1 ?? null,
      time: pirepTime(f.properties?.obsTime ?? f.properties?.receiptTime),
      raw: String(f.properties?.rawOb ?? "")
    })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  }

  // ---------------------------------------------------------- radio

  private repeaterList?: Promise<Repeater[]>;

  /** PR #2181: operational amateur radio repeaters from HearHam. */
  async repeaters(options: { near?: Point; radiusKm?: number; bounds?: Bounds; band?: string; limit?: number } = {}): Promise<Repeater[]> {
    this.repeaterList ??= this.fileCache("hearham-repeaters.json", "https://hearham.com/api/repeaters/v1", 24 * 3600_000, 120_000)
      .then((text) =>
        (JSON.parse(text) as any[])
          .filter((r) => Number(r.operational) === 1 && Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)))
          .map((r) => ({
            id: Number(r.id),
            callsign: String(r.callsign ?? ""),
            lat: Number(r.latitude),
            lon: Number(r.longitude),
            city: String(r.city ?? ""),
            mode: String(r.mode ?? ""),
            frequencyMhz: hzToMhz(Number(r.frequency)),
            offsetMhz: hzToMhz(Number(r.offset ?? 0)),
            tone: r.encode ? String(r.encode) : null,
            group: r.group ? String(r.group) : null,
            description: String(r.description ?? "")
          }))
      )
      .catch((error) => {
        this.repeaterList = undefined;
        throw error;
      });
    let list = await this.repeaterList;
    if (options.band) {
      const band = options.band.toLowerCase();
      const ranges: Record<string, [number, number]> = { "10m": [28, 29.7], "6m": [50, 54], "2m": [144, 148], "1.25m": [219, 225], "70cm": [420, 450], "33cm": [902, 928], "23cm": [1240, 1300] };
      const range = ranges[band];
      if (range) list = list.filter((r) => r.frequencyMhz >= range[0] && r.frequencyMhz <= range[1]);
    }
    if (options.bounds) list = list.filter((r) => inBounds(r, options.bounds!));
    if (options.near) {
      const near = options.near;
      list = list
        .map((r) => ({ ...r, distanceKm: Math.round(distanceKm(near, r) * 10) / 10 }))
        .filter((r) => r.distanceKm! <= (options.radiusKm ?? 50))
        .sort((a, b) => a.distanceKm! - b.distanceKm!);
    }
    return list.slice(0, options.limit ?? 500);
  }

  private airports?: Promise<{ airports: Map<string, { ident: string; name: string; lat: number; lon: number; type: string }>; channels: AtcChannel[] }>;

  private loadAirports() {
    this.airports ??= (async () => {
      const [airportsCsv, frequenciesCsv] = await Promise.all([
        this.fileCache("ourairports-airports.csv", "https://davidmegginson.github.io/ourairports-data/airports.csv", 7 * 86400_000, 120_000),
        this.fileCache("ourairports-frequencies.csv", "https://davidmegginson.github.io/ourairports-data/airport-frequencies.csv", 7 * 86400_000, 120_000)
      ]);
      const airports = new Map<string, { ident: string; name: string; lat: number; lon: number; type: string }>();
      for (const line of airportsCsv.split(/\r?\n/).slice(1)) {
        if (!line) continue;
        const c = parseCsvLine(line);
        // Only places with a tower or approach are worth listening to.
        if (!["large_airport", "medium_airport", "small_airport"].includes(c[2])) continue;
        airports.set(c[1], { ident: c[1], name: c[3], lat: Number(c[4]), lon: Number(c[5]), type: c[2] });
      }
      const channels: AtcChannel[] = [];
      for (const line of frequenciesCsv.split(/\r?\n/).slice(1)) {
        if (!line) continue;
        const c = parseCsvLine(line);
        const airport = airports.get(c[2]);
        const mhz = Number(c[5]);
        if (!airport || !Number.isFinite(mhz) || mhz < 108 || mhz > 137) continue;
        channels.push({ airport: airport.ident, airportName: airport.name, type: c[3], description: c[4], frequencyMhz: mhz, lat: airport.lat, lon: airport.lon });
      }
      return { airports, channels };
    })().catch((error) => {
      this.airports = undefined;
      throw error;
    });
    return this.airports;
  }

  /** PR #2353: tower, approach, ground and ATIS channels for an airport or near a point. */
  async atcChannels(options: { airport?: string; near?: Point; radiusKm?: number; limit?: number }): Promise<AtcChannel[]> {
    const { channels } = await this.loadAirports();
    const order = ["TWR", "APP", "DEP", "GND", "ATIS", "CTAF", "UNIC", "CLD", "DEL"];
    const rank = (type: string) => {
      const i = order.findIndex((t) => type.toUpperCase().startsWith(t));
      return i < 0 ? order.length : i;
    };
    let list = channels;
    if (options.airport) {
      const code = options.airport.trim().toUpperCase();
      list = list.filter((c) => c.airport === code || c.airport === `K${code}`);
    } else if (options.near) {
      const near = options.near;
      list = list
        .map((c) => ({ ...c, distanceKm: Math.round(distanceKm(near, c) * 10) / 10 }))
        .filter((c) => c.distanceKm! <= (options.radiusKm ?? 40));
    }
    return list
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0) || a.airport.localeCompare(b.airport) || rank(a.type) - rank(b.type))
      .slice(0, options.limit ?? 60);
  }

  // ---------------------------------------------------------- live TV

  private tv?: Promise<TvChannel[]>;

  /** PR #2439: free-to-air live TV channels from the iptv-org catalogue. */
  async tvChannels(options: { query?: string; country?: string; category?: string; limit?: number } = {}): Promise<TvChannel[]> {
    this.tv ??= (async () => {
      const [channels, streams] = await Promise.all([
        this.fileCache("iptv-channels.json", "https://iptv-org.github.io/api/channels.json", 24 * 3600_000, 120_000),
        this.fileCache("iptv-streams.json", "https://iptv-org.github.io/api/streams.json", 24 * 3600_000, 120_000)
      ]);
      const byChannel = new Map<string, TvChannel["streams"]>();
      for (const s of JSON.parse(streams) as any[]) {
        if (!s.channel || !s.url) continue;
        const list = byChannel.get(s.channel) ?? [];
        list.push({ url: s.url, quality: s.quality ?? null, title: s.title ?? null, referrer: s.referrer ?? null, userAgent: s.user_agent ?? null });
        byChannel.set(s.channel, list);
      }
      return (JSON.parse(channels) as any[])
        .filter((c) => !c.is_nsfw && !c.closed && byChannel.has(c.id))
        .map((c) => ({
          id: String(c.id),
          name: String(c.name),
          country: c.country ?? null,
          categories: c.categories ?? [],
          network: c.network ?? null,
          website: c.website ?? null,
          // HLS first: browsers can play it with hls.js, unlike DASH or RTMP.
          streams: [...byChannel.get(c.id)!].sort((a, b) => Number(b.url.includes(".m3u8")) - Number(a.url.includes(".m3u8")))
        }));
    })().catch((error) => {
      this.tv = undefined;
      throw error;
    });
    let list = await this.tv;
    if (options.country) {
      // iptv-org uses UK for the United Kingdom.
      const code = options.country.toUpperCase() === "GB" ? "UK" : options.country.toUpperCase();
      list = list.filter((c) => c.country === code);
    }
    if (options.category) list = list.filter((c) => c.categories.includes(options.category!.toLowerCase()));
    if (options.query) {
      const q = options.query.toLowerCase();
      list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.network ?? "").toLowerCase().includes(q));
    }
    return list.slice(0, options.limit ?? 50);
  }

  // ---------------------------------------------------------- ships

  /**
   * Ships seen in [bounds] during [seconds] of the aisstream.io live feed.
   * aisstream.io needs a free API key (AISSTREAM_API_KEY).
   */
  async ships(bounds: Bounds, seconds = 8): Promise<Array<{ mmsi: string; name: string | null; lat: number; lon: number; speed: number | null; course: number | null; heading: number | null; type: number | null; destination: string | null }>> {
    const key = this.options.aisApiKey;
    if (!key) throw new Error("Ships need a free aisstream.io key: set AISSTREAM_API_KEY");
    const cacheKey = `ships:${[bounds.south, bounds.west, bounds.north, bounds.east].map((n) => n.toFixed(1)).join(",")}`;
    return this.cache.get(cacheKey, 60_000, () =>
      new Promise((resolve, reject) => {
        const ships = new Map<string, any>();
        const socket = new WebSocket("wss://stream.aisstream.io/v0/stream");
        const done = () => {
          try {
            socket.close();
          } catch {
            // Already closed.
          }
          resolve([...ships.values()].filter((s) => Number.isFinite(s.lat)));
        };
        const timer = setTimeout(done, Math.min(Math.max(seconds, 2), 30) * 1000);
        socket.addEventListener("open", () =>
          socket.send(
            JSON.stringify({
              APIKey: key,
              BoundingBoxes: [[[bounds.south, bounds.west], [bounds.north, bounds.east]]],
              FilterMessageTypes: ["PositionReport", "ShipStaticData", "StandardClassBPositionReport"]
            })
          )
        );
        socket.addEventListener("message", async (event) => {
          try {
            const raw = typeof event.data === "string" ? event.data : await (event.data as Blob).text();
            const message = JSON.parse(raw);
            if (message.error) {
              clearTimeout(timer);
              reject(new Error(`aisstream.io: ${message.error}`));
              return;
            }
            const meta = message.MetaData ?? {};
            const mmsi = String(meta.MMSI ?? "");
            if (!mmsi) return;
            const ship = ships.get(mmsi) ?? { mmsi, name: null, lat: NaN, lon: NaN, speed: null, course: null, heading: null, type: null, destination: null };
            ship.name = String(meta.ShipName ?? ship.name ?? "").trim() || ship.name;
            const report = message.Message?.PositionReport ?? message.Message?.StandardClassBPositionReport;
            if (report) {
              ship.lat = Number(report.Latitude);
              ship.lon = Number(report.Longitude);
              ship.speed = report.Sog ?? null;
              ship.course = report.Cog ?? null;
              ship.heading = report.TrueHeading === 511 ? null : report.TrueHeading ?? null;
            }
            const data = message.Message?.ShipStaticData;
            if (data) {
              ship.type = data.Type ?? null;
              ship.destination = String(data.Destination ?? "").trim() || null;
            }
            ships.set(mmsi, ship);
          } catch {
            // Ignore a message that cannot be read.
          }
        });
        socket.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("Could not connect to aisstream.io"));
        });
      })
    );
  }
}
