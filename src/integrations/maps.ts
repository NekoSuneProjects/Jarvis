import { offlineCache } from "../utils/offline-cache.js";

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface Place extends Coordinates {
  name: string;
}

export type TravelMode = "driving" | "walking" | "cycling";

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface Route {
  distanceMeters: number;
  durationSeconds: number;
  steps: RouteStep[];
}

/** Turns an address or place name into coordinates. */
export interface LocationProvider {
  readonly id: string;
  geocode(query: string, limit?: number): Promise<Place[]>;
}

/** Works out a route between two points. */
export interface RouteProvider {
  readonly id: string;
  route(from: Coordinates, to: Coordinates, mode: TravelMode, steps: boolean): Promise<Route>;
}

// Nominatim asks every app to identify itself; this names the software, not the user.
const USER_AGENT = "NekoSune-Jarvis/0.1 (self-hosted assistant)";

/** OpenStreetMap's Nominatim: free, addresses and places worldwide, one request a second. */
export class NominatimProvider implements LocationProvider {
  readonly id = "nominatim";
  private last = 0;

  constructor(private readonly baseUrl = "https://nominatim.openstreetmap.org", private readonly countryCodes = "") {}

  geocode(query: string, limit = 5): Promise<Place[]> {
    return offlineCache.wrap(`nominatim:${query.trim().toLowerCase()}:${limit}:${this.countryCodes}`, () => this.fetch(query, limit));
  }

  private async fetch(query: string, limit: number): Promise<Place[]> {
    const wait = this.last + 1100 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.last = Date.now();
    const url = new URL("/search", this.baseUrl);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", String(limit));
    if (this.countryCodes) url.searchParams.set("countrycodes", this.countryCodes);
    const response = await fetch(url, { headers: { "user-agent": USER_AGENT, "accept-language": "en" }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Address lookup HTTP ${response.status}`);
    const results = (await response.json()) as Array<{ display_name: string; lat: string; lon: string }>;
    return results.map((result) => ({ name: result.display_name, latitude: Number(result.lat), longitude: Number(result.lon) }));
  }
}

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];

/** A spoken-style instruction from an OSRM step. */
export function describeStep(step: any): string {
  const maneuver = step.maneuver ?? {};
  const road = step.name || step.ref || "";
  const onto = road ? ` onto ${road}` : "";
  const direction = maneuver.modifier ? String(maneuver.modifier) : "";
  switch (maneuver.type) {
    case "depart":
      return `Head ${["north", "east", "south", "west"][Math.round(((maneuver.bearing_after ?? 0) % 360) / 90) % 4]}${road ? ` on ${road}` : ""}`;
    case "arrive":
      return `Arrive at your destination${direction && direction !== "straight" ? ` on the ${direction}` : ""}`;
    case "roundabout":
    case "rotary":
      return `At the roundabout, take the ${ORDINAL[maneuver.exit] ?? `exit ${maneuver.exit}`} exit${onto}`;
    case "merge":
      return `Merge${direction ? ` ${direction}` : ""}${onto}`;
    case "on ramp":
      return `Take the slip road${onto}`;
    case "off ramp":
      return `Take the exit${onto}`;
    case "fork":
      return `Keep ${direction.replace("slight ", "") || "ahead"} at the fork${onto}`;
    case "end of road":
      return `At the end of the road, turn ${direction.replace("slight ", "")}${onto}`;
    case "continue":
    case "new name":
      return direction === "uturn" ? `Make a U-turn${onto}` : `Continue${direction && direction !== "straight" ? ` ${direction}` : ""}${onto}`;
    default:
      if (direction === "straight") return `Go straight on${onto}`;
      if (direction === "uturn") return `Make a U-turn${onto}`;
      return `Turn ${direction || "ahead"}${onto}`;
  }
}

/** OSRM, the OpenStreetMap router. The default server has car, foot and bike routing. */
export class OsrmProvider implements RouteProvider {
  readonly id = "osrm";

  constructor(private readonly baseUrl = "https://routing.openstreetmap.de") {}

  private url(mode: TravelMode) {
    const base = this.baseUrl.replace(/\/$/, "");
    // routing.openstreetmap.de runs one server per mode; a self-hosted OSRM has one profile.
    if (/routing\.openstreetmap\.de/.test(base)) {
      return `${base}/${{ driving: "routed-car", walking: "routed-foot", cycling: "routed-bike" }[mode]}/route/v1/${mode}`;
    }
    return `${base}/route/v1/${mode}`;
  }

  async route(from: Coordinates, to: Coordinates, mode: TravelMode, steps: boolean): Promise<Route> {
    const url = `${this.url(mode)}/${from.longitude},${from.latitude};${to.longitude},${to.latitude}?overview=false&steps=${steps}`;
    const response = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`Routing HTTP ${response.status}`);
    const body = (await response.json()) as any;
    if (body.code !== "Ok" || !body.routes?.length) throw new Error(body.message || "No route found between those places");
    const route = body.routes[0];
    return {
      distanceMeters: route.distance,
      durationSeconds: route.duration,
      steps: steps
        ? route.legs.flatMap((leg: any) => leg.steps).map((step: any) => ({ instruction: describeStep(step), distanceMeters: step.distance, durationSeconds: step.duration }))
        : []
    };
  }
}

/** Straight-line distance in metres. */
export function haversine(a: Coordinates, b: Coordinates): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

export function formatDistance(meters: number, unit: "mi" | "km"): string {
  if (unit === "mi") {
    const miles = meters / 1609.344;
    return miles < 0.2 ? `${Math.round(meters * 1.0936 / 10) * 10} yards` : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} miles`;
  }
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${meters < 10000 ? (meters / 1000).toFixed(1) : Math.round(meters / 1000)} km`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** A link that opens the route in a maps app or site. */
export function routeLink(app: "google" | "osm" | "apple", from: Place | undefined, to: Place, mode: TravelMode): string {
  const point = (place: Coordinates) => `${place.latitude},${place.longitude}`;
  if (app === "google") {
    const url = new URL("https://www.google.com/maps/dir/");
    url.searchParams.set("api", "1");
    if (from) url.searchParams.set("origin", point(from));
    url.searchParams.set("destination", point(to));
    url.searchParams.set("travelmode", { driving: "driving", walking: "walking", cycling: "bicycling" }[mode]);
    return url.toString();
  }
  if (app === "apple") {
    const url = new URL("https://maps.apple.com/");
    if (from) url.searchParams.set("saddr", point(from));
    url.searchParams.set("daddr", point(to));
    url.searchParams.set("dirflg", { driving: "d", walking: "w", cycling: "c" }[mode]);
    return url.toString();
  }
  const engine = { driving: "fossgis_osrm_car", walking: "fossgis_osrm_foot", cycling: "fossgis_osrm_bike" }[mode];
  return `https://www.openstreetmap.org/directions?engine=${engine}&route=${from ? point(from) : ""}%3B${point(to)}`;
}

/** "51.5, -0.12" as coordinates, else undefined. */
export function parseCoordinates(text: string): Coordinates | undefined {
  const match = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!match) return undefined;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : undefined;
}
