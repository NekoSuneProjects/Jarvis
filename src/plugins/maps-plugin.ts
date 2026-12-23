import { z } from "zod";
import {
  formatDistance,
  formatDuration,
  haversine,
  parseCoordinates,
  routeLink,
  type LocationProvider,
  type Place,
  type RouteProvider
} from "../integrations/maps.js";
import { openUrl } from "../utils/launch.js";
import type { WeatherPlaces } from "./weather-plugin.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface MapsOptions {
  places: WeatherPlaces;
  locations: LocationProvider;
  routes: RouteProvider;
  unit: "mi" | "km";
  open?: (url: string) => Promise<unknown>;
}

const mode = z.enum(["driving", "walking", "cycling"]).default("driving");
const from = z.string().optional().describe('Where from: a saved place (home, work), an address or "lat,lon". Leave out for home.');
const to = z.string().min(1).describe('Where to: a saved place, an address, a place name or "lat,lon"');

export function createMapsPlugin(options: MapsOptions): JarvisPlugin {
  const { places, locations, routes, unit } = options;
  const open = options.open ?? openUrl;

  /** A saved place, coordinates, or the best address match. */
  async function resolve(text: string | undefined, role: "from" | "to"): Promise<Place> {
    if (!text) {
      const home = places.home();
      if (!home) throw new Error(`Say where ${role === "from" ? "from" : "to"}, or save a home location with maps.location.save and home: true`);
      return { name: home.name, latitude: home.latitude, longitude: home.longitude };
    }
    const saved = places.find(text);
    if (saved) return { name: saved.name, latitude: saved.latitude, longitude: saved.longitude };
    const coordinates = parseCoordinates(text);
    if (coordinates) return { name: text.trim(), ...coordinates };
    const [found] = await locations.geocode(text, 1);
    if (!found) throw new Error(`Could not find "${text}"`);
    return found;
  }

  async function plan(value: { from?: string; to: string; mode: "driving" | "walking" | "cycling" }, steps: boolean) {
    const [start, end] = await Promise.all([resolve(value.from, "from"), resolve(value.to, "to")]);
    const route = await routes.route(start, end, value.mode, steps);
    return { start, end, route };
  }

  return {
    id: "maps",
    name: "Maps",
    version: "0.1.0",
    description: "Directions, travel times and distances, saved locations such as home and work, and links to open a route in a maps app.",
    tools: [
      defineTool({
        name: "maps.directions",
        description: "Turn-by-turn directions between two places, with distance and travel time.",
        capability: "utility.read",
        input: z.object({ from, to, mode, maxSteps: z.number().int().min(1).max(200).default(40) }),
        async execute(value) {
          const { start, end, route } = await plan(value, true);
          return {
            from: start.name,
            to: end.name,
            mode: value.mode,
            distance: formatDistance(route.distanceMeters, unit),
            duration: formatDuration(route.durationSeconds),
            steps: route.steps.slice(0, value.maxSteps).map((step) => `${step.instruction}${step.distanceMeters > 0 ? ` (${formatDistance(step.distanceMeters, unit)})` : ""}`),
            ...(route.steps.length > value.maxSteps ? { moreSteps: route.steps.length - value.maxSteps } : {}),
            link: routeLink("google", start, end, value.mode)
          };
        }
      }),
      defineTool({
        name: "maps.travel_time",
        description: "How long it takes to get somewhere, without traffic, and the arrival time if leaving now.",
        capability: "utility.read",
        input: z.object({ from, to, mode }),
        async execute(value) {
          const { start, end, route } = await plan(value, false);
          const arrive = new Date(Date.now() + route.durationSeconds * 1000);
          return {
            from: start.name,
            to: end.name,
            mode: value.mode,
            duration: formatDuration(route.durationSeconds),
            minutes: Math.round(route.durationSeconds / 60),
            distance: formatDistance(route.distanceMeters, unit),
            arriveIfLeavingNow: arrive.toTimeString().slice(0, 5),
            note: "Typical time without live traffic."
          };
        }
      }),
      defineTool({
        name: "maps.distance",
        description: "How far apart two places are: in a straight line, and by road when a route exists.",
        capability: "utility.read",
        input: z.object({ from, to, mode }),
        async execute(value) {
          const [start, end] = await Promise.all([resolve(value.from, "from"), resolve(value.to, "to")]);
          const straight = haversine(start, end);
          const route = await routes.route(start, end, value.mode, false).catch(() => undefined);
          return {
            from: start.name,
            to: end.name,
            straightLine: formatDistance(straight, unit),
            ...(route ? { byRoute: formatDistance(route.distanceMeters, unit), mode: value.mode } : {})
          };
        }
      }),
      defineTool({
        name: "maps.open",
        description: "Open a route in Google Maps, OpenStreetMap or Apple Maps, or just give the link.",
        capability: "browser.navigate",
        input: z.object({ from, to, mode, app: z.enum(["google", "osm", "apple"]).default("google"), open: z.boolean().default(true) }),
        async execute(value) {
          const [start, end] = await Promise.all([resolve(value.from, "from"), resolve(value.to, "to")]);
          const url = routeLink(value.app, start, end, value.mode);
          if (value.open) await open(url);
          return { url, opened: value.open, from: start.name, to: end.name };
        }
      }),
      defineTool({
        name: "maps.geocode",
        description: "Look up an address or place and get its coordinates.",
        capability: "utility.read",
        input: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(10).default(3) }),
        async execute(value) {
          return locations.geocode(value.query, value.limit);
        }
      }),
      defineTool({
        name: "maps.locations",
        description: "List saved locations (home, work, college and others). These are shared with weather.",
        capability: "utility.read",
        input: z.object({}),
        async execute() {
          return places.list().map(({ name, latitude, longitude, home }) => ({ name, latitude, longitude, home }));
        }
      }),
      defineTool({
        name: "maps.location.save",
        description: "Save a location by name, such as home, work or college, from an address or coordinates.",
        capability: "weather.settings",
        input: z.object({
          name: z.string().min(1).max(60),
          address: z.string().optional().describe("Leave out to look up the name itself"),
          latitude: z.number().min(-90).max(90).optional(),
          longitude: z.number().min(-180).max(180).optional(),
          home: z.boolean().optional()
        }),
        async execute(value) {
          let point = value.latitude !== undefined && value.longitude !== undefined ? { latitude: value.latitude, longitude: value.longitude } : undefined;
          let found: string | undefined;
          if (!point) {
            const [match] = await locations.geocode(value.address ?? value.name, 1);
            if (!match) throw new Error(`Could not find "${value.address ?? value.name}"`);
            point = { latitude: match.latitude, longitude: match.longitude };
            found = match.name;
          }
          const saved = await places.save({ name: value.name, ...point, home: value.home ?? value.name.toLowerCase() === "home" });
          return { ...saved, ...(found ? { found } : {}) };
        }
      }),
      defineTool({
        name: "maps.location.remove",
        description: "Delete a saved location.",
        capability: "weather.settings",
        input: z.object({ name: z.string().min(1) }),
        async execute(value) {
          return { ok: places.remove(value.name) };
        }
      })
    ]
  };
}
