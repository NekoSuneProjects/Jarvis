import { z } from "zod";
import type { EventBus } from "../events/event-bus.js";
import { parseCoordinates, type LocationProvider } from "../integrations/maps.js";
import type { AtcReceiver } from "../integrations/sdr.js";
import { boundsAround, distanceKm, SATELLITE_GROUPS, type Point, type WorldIntel } from "../integrations/world-intel.js";
import type { WeatherPlaces } from "./weather-plugin.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface WorldPluginOptions {
  intel: WorldIntel;
  receiver: AtcReceiver;
  places: WeatherPlaces;
  locations: LocationProvider;
  events: EventBus;
  /** Set when an aisstream.io key is configured. */
  ships: boolean;
}

export type NamedPoint = Point & { name: string };

const place = z
  .string()
  .optional()
  .describe('A saved place (home, work), a place name, an airport, or "lat,lon". Leave out for home.');
const radiusKm = (fallback: number, max: number) => z.number().min(1).max(max).default(fallback).describe("Search radius in kilometres");

/** Resolves a place for the World View tools: home, a saved place, coordinates or a name. */
export function placeResolver(places: WeatherPlaces, locations: LocationProvider) {
  return async (text?: string): Promise<NamedPoint> => {
    if (!text || text.trim().toLowerCase() === "home" || text.trim().toLowerCase() === "here") {
      const home = places.home();
      if (!home) throw new Error('Save a home location first (maps.location.save with home: true), or say where, such as "London" or "51.5,-0.12"');
      return { name: home.name, lat: home.latitude, lon: home.longitude };
    }
    const saved = places.find(text);
    if (saved) return { name: saved.name, lat: saved.latitude, lon: saved.longitude };
    const coordinates = parseCoordinates(text);
    if (coordinates) return { name: text.trim(), lat: coordinates.latitude, lon: coordinates.longitude };
    const [found] = await locations.geocode(text, 1);
    if (!found) throw new Error(`Could not find "${text}"`);
    return { name: found.name, lat: found.latitude, lon: found.longitude };
  };
}

export function createWorldPlugin(options: WorldPluginOptions): JarvisPlugin {
  const { intel, receiver, events } = options;
  const resolve = placeResolver(options.places, options.locations);

  /** Moves the 3D globe, for "show me" answers. */
  const focus = (target: NamedPoint, extra: Record<string, unknown> = {}) =>
    events.publish("world.focus", { lat: target.lat, lon: target.lon, label: target.name, ...extra });

  return {
    id: "world",
    name: "World View",
    version: "0.1.0",
    description:
      "Live public signals on a 3D globe: aircraft (ADS-B), satellites and passes, earthquakes, weather radar, cyclones, historic storms, ocean buoys, ships, ham repeaters, ATC frequencies and local SDR listening, turbulence reports and live TV.",
    configured: (tool) => tool.name !== "world.ships" || options.ships,
    tools: [
      defineTool({
        name: "world.flights.nearby",
        description: "Aircraft flying near a place right now, from ADS-B, nearest first.",
        capability: "world.read",
        input: z.object({ place, radiusKm: radiusKm(50, 460), limit: z.number().int().min(1).max(200).default(20) }),
        async execute(value) {
          const at = await resolve(value.place);
          const result = await intel.aircraft(at, value.radiusKm);
          focus(at, { layer: "flights", zoom: 8 });
          return {
            place: at.name,
            source: result.source,
            total: result.aircraft.length,
            aircraft: result.aircraft.slice(0, value.limit)
          };
        }
      }),
      defineTool({
        name: "world.flights.find",
        description: "Find a flight anywhere by callsign (BAW123), registration (G-EUPT) or ICAO hex code, and follow it on the globe.",
        capability: "world.read",
        input: z.object({ query: z.string().min(2) }),
        async execute(value) {
          const found = await intel.findAircraft(value.query);
          if (found[0]) events.publish("world.track", { kind: "aircraft", id: found[0].id, lat: found[0].lat, lon: found[0].lon, label: found[0].callsign ?? found[0].id });
          return { found: found.length, aircraft: found };
        }
      }),
      defineTool({
        name: "world.flights.emergencies",
        description: "Aircraft anywhere squawking an emergency code (7500 hijack, 7600 radio failure, 7700 emergency).",
        capability: "world.read",
        input: z.object({}),
        async execute() {
          const list = await intel.emergencies();
          return { total: list.length, aircraft: list };
        }
      }),
      defineTool({
        name: "world.flights.military",
        description: "Military aircraft broadcasting ADS-B, worldwide or near a place.",
        capability: "world.read",
        input: z.object({ place: z.string().optional().describe("Leave out for the whole world"), radiusKm: radiusKm(500, 5000) }),
        async execute(value) {
          let list = await intel.military();
          if (value.place) {
            const at = await resolve(value.place);
            list = list
              .map((a) => ({ ...a, distanceKm: Math.round(distanceKm(at, a)) }))
              .filter((a) => a.distanceKm! <= value.radiusKm)
              .sort((a, b) => a.distanceKm! - b.distanceKm!);
          }
          return { total: list.length, aircraft: list.slice(0, 100) };
        }
      }),
      defineTool({
        name: "world.satellites",
        description: `Where satellites are now, and which are above the horizon at a place. Groups: ${Object.entries(SATELLITE_GROUPS)
          .map(([id, label]) => `${id} (${label})`)
          .join(", ")}.`,
        capability: "world.read",
        input: z.object({
          group: z.enum(Object.keys(SATELLITE_GROUPS) as [string, ...string[]]).default("stations"),
          place,
          overheadOnly: z.boolean().default(false).describe("Only satellites above the horizon at the place")
        }),
        async execute(value) {
          const at = await resolve(value.place).catch(() => undefined);
          let list = await intel.satellites(value.group, at);
          if (value.overheadOnly && at) list = list.filter((s) => (s.elevation ?? -90) > 0).sort((a, b) => b.elevation! - a.elevation!);
          return { group: SATELLITE_GROUPS[value.group], total: list.length, satellites: list.slice(0, 100) };
        }
      }),
      defineTool({
        name: "world.satellites.passes",
        description: "When satellites next pass over a place: rise, peak and set times, highest elevation and whether the pass is visible to the eye (sunlit satellite in a dark sky). Good for 'when can I see the ISS?'.",
        capability: "world.read",
        input: z.object({
          name: z.string().optional().describe("Part of the satellite name, such as ISS or TIANGONG"),
          group: z.enum(Object.keys(SATELLITE_GROUPS) as [string, ...string[]]).default("stations"),
          place,
          hours: z.number().min(1).max(72).default(24),
          minElevation: z.number().min(0).max(80).default(10),
          visibleOnly: z.boolean().default(false)
        }),
        async execute(value) {
          const at = await resolve(value.place);
          let passes = await intel.passes(at, { group: value.group, name: value.name, hours: value.hours, minElevation: value.minElevation, limit: 40 });
          if (value.visibleOnly) passes = passes.filter((p) => p.visible);
          return { place: at.name, passes: passes.slice(0, 15) };
        }
      }),
      defineTool({
        name: "world.earthquakes",
        description: "Recent earthquakes from the USGS, worldwide or near a place.",
        capability: "world.read",
        input: z.object({
          minMagnitude: z.number().min(0).max(9).default(2.5),
          period: z.enum(["hour", "day", "week", "month"]).default("day"),
          place: z.string().optional().describe("Leave out for the whole world"),
          radiusKm: radiusKm(1000, 20000)
        }),
        async execute(value) {
          let quakes = await intel.earthquakes(value.minMagnitude, value.period);
          if (value.place) {
            const at = await resolve(value.place);
            quakes = quakes.filter((q) => distanceKm(at, q) <= value.radiusKm);
          }
          if (quakes[0]) events.publish("world.layers", { enable: ["quakes"] });
          return { total: quakes.length, strongest: [...quakes].sort((a, b) => b.magnitude - a.magnitude)[0] ?? null, earthquakes: quakes.slice(0, 30) };
        }
      }),
      defineTool({
        name: "world.weather.radar",
        description: "Rain radar for the last two hours and the next 30 minutes, shown on the globe.",
        capability: "world.read",
        input: z.object({ place }),
        async execute(value) {
          const frames = await intel.radarFrames();
          const at = await resolve(value.place).catch(() => undefined);
          events.publish("world.layers", { enable: ["radar"] });
          if (at) focus(at, { zoom: 6 });
          return { frames: frames.frames.length, latest: frames.frames.at(-1)?.time, attribution: frames.attribution };
        }
      }),
      defineTool({
        name: "world.cyclones",
        description: "Active hurricanes, tropical storms and depressions from the US National Hurricane Center.",
        capability: "world.read",
        input: z.object({}),
        async execute() {
          const storms = await intel.cyclones();
          if (storms.length) events.publish("world.layers", { enable: ["cyclones"] });
          return { total: storms.length, storms };
        }
      }),
      defineTool({
        name: "world.weather.history",
        description: "Historic severe weather: US tornado, hail and damaging wind reports (NOAA SPC) for a past day or up to seven days, such as the 3 May 1999 Oklahoma outbreak.",
        capability: "world.read",
        input: z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD (from 2004)"),
          days: z.number().int().min(1).max(7).default(1),
          kind: z.enum(["all", "tornado", "wind", "hail"]).default("all"),
          state: z.string().length(2).optional().describe("Two-letter US state code")
        }),
        async execute(value) {
          let reports = await intel.stormReports(value.date, value.days);
          if (value.kind !== "all") reports = reports.filter((r) => r.kind === value.kind);
          if (value.state) reports = reports.filter((r) => r.state.toUpperCase() === value.state!.toUpperCase());
          events.publish("world.history", { date: value.date, days: value.days });
          const count = (kind: string) => reports.filter((r) => r.kind === kind).length;
          return {
            date: value.date,
            days: value.days,
            tornadoes: count("tornado"),
            wind: count("wind"),
            hail: count("hail"),
            derecho: reports.some((r) => r.derecho),
            reports: reports.slice(0, 60)
          };
        }
      }),
      defineTool({
        name: "world.ocean.stations",
        description: "Ocean buoys and coastal stations (NOAA NDBC) near a place: wave height, water temperature, wind and pressure.",
        capability: "world.read",
        input: z.object({ place, radiusKm: radiusKm(300, 3000) }),
        async execute(value) {
          const at = await resolve(value.place);
          const stations = (await intel.oceanStations(boundsAround(at, value.radiusKm)))
            .map((s) => ({ ...s, distanceKm: Math.round(distanceKm(at, s)) }))
            .filter((s) => s.distanceKm <= value.radiusKm)
            .sort((a, b) => a.distanceKm - b.distanceKm);
          events.publish("world.layers", { enable: ["buoys"] });
          return { place: at.name, total: stations.length, stations: stations.slice(0, 25), note: "Not for navigation." };
        }
      }),
      defineTool({
        name: "world.pireps",
        description: "Pilot reports of moderate or worse turbulence or icing in the last three hours (NOAA Aviation Weather Center), near a place.",
        capability: "world.read",
        input: z.object({ place, radiusKm: radiusKm(800, 3000) }),
        async execute(value) {
          const at = await resolve(value.place);
          const reports = await intel.pilotReports(boundsAround(at, value.radiusKm));
          events.publish("world.layers", { enable: ["pireps"] });
          return { place: at.name, total: reports.length, reports: reports.slice(0, 40) };
        }
      }),
      defineTool({
        name: "world.repeaters",
        description: "Amateur radio repeaters near a place (HearHam): callsign, output frequency, offset and tone.",
        capability: "world.read",
        input: z.object({ place, radiusKm: radiusKm(50, 500), band: z.enum(["any", "10m", "6m", "2m", "1.25m", "70cm", "33cm", "23cm"]).default("any") }),
        async execute(value) {
          const at = await resolve(value.place);
          const list = await intel.repeaters({ near: at, radiusKm: value.radiusKm, band: value.band === "any" ? undefined : value.band, limit: 40 });
          events.publish("world.layers", { enable: ["repeaters"] });
          return { place: at.name, total: list.length, repeaters: list };
        }
      }),
      defineTool({
        name: "world.atc.channels",
        description: "Air traffic control channels (tower, approach, ground, ATIS) for an airport (ICAO code such as EGLL or KJFK), near a place, or near a tracked flight.",
        capability: "world.read",
        input: z.object({
          airport: z.string().optional().describe("ICAO airport code"),
          place: z.string().optional(),
          flight: z.string().optional().describe("A callsign, registration or hex: channels near where it is now"),
          radiusKm: radiusKm(40, 300)
        }),
        async execute(value) {
          if (value.airport) return { channels: await intel.atcChannels({ airport: value.airport }) };
          let at: NamedPoint;
          if (value.flight) {
            const [aircraft] = await intel.findAircraft(value.flight);
            if (!aircraft) throw new Error(`Could not find ${value.flight} in the air`);
            at = { name: aircraft.callsign ?? aircraft.id, lat: aircraft.lat, lon: aircraft.lon };
          } else {
            at = await resolve(value.place);
          }
          return { near: at.name, channels: await intel.atcChannels({ near: at, radiusKm: value.radiusKm }) };
        }
      }),
      defineTool({
        name: "world.atc.listen",
        description: "Listen to an airband ATC channel live through a local RTL-SDR or HackRF One (needs rtl_fm or rx_fm, and ffplay). Accepts shorthand such as 118.72 for 118.725.",
        capability: "radio.sdr",
        input: z.object({
          frequency: z.union([z.number(), z.string()]).describe("MHz, 108 to 137"),
          device: z.enum(["rtlsdr", "hackrf"]).optional(),
          squelch: z.number().min(0).max(200).default(20).describe("Higher mutes more noise between transmissions"),
          gain: z.number().min(0).max(60).optional(),
          label: z.string().optional().describe("Such as 'Heathrow Tower'")
        }),
        async execute(value) {
          const status = await receiver.listen(value);
          events.publish("world.sdr", status);
          return status;
        }
      }),
      defineTool({
        name: "world.atc.stop",
        description: "Stop listening to ATC on the local SDR.",
        capability: "world.read",
        input: z.object({}),
        async execute() {
          const stopped = receiver.stop();
          events.publish("world.sdr", await receiver.status());
          return { stopped };
        }
      }),
      defineTool({
        name: "world.sdr.status",
        description: "Whether the local SDR is listening, and which SDR and audio tools are installed.",
        capability: "world.read",
        input: z.object({}),
        async execute() {
          return receiver.status();
        }
      }),
      defineTool({
        name: "world.tv.search",
        description: "Find free live TV channels (iptv-org catalogue) by name, country code (GB, US, JP) or category (news, sports, weather, music...).",
        capability: "world.read",
        input: z.object({ query: z.string().optional(), country: z.string().length(2).optional(), category: z.string().optional(), limit: z.number().int().min(1).max(100).default(20) }),
        async execute(value) {
          const channels = await intel.tvChannels(value);
          return { total: channels.length, channels: channels.map((c) => ({ ...c, streams: c.streams.slice(0, 2) })) };
        }
      }),
      defineTool({
        name: "world.tv.watch",
        description: "Play a live TV channel in the World View window.",
        capability: "media.control",
        input: z.object({ channel: z.string().min(1).describe("Channel name or id from world.tv.search") }),
        async execute(value) {
          const [channel] = await intel.tvChannels({ query: value.channel, limit: 1 });
          if (!channel) throw new Error(`No live channel called "${value.channel}"`);
          events.publish("world.tv", { id: channel.id, name: channel.name, url: channel.streams[0].url, country: channel.country });
          return { playing: channel.name, url: channel.streams[0].url };
        }
      }),
      defineTool({
        name: "world.ships",
        description: "Ships near a place, from the live AIS feed (aisstream.io).",
        capability: "world.read",
        input: z.object({ place, radiusKm: radiusKm(30, 300) }),
        async execute(value) {
          const at = await resolve(value.place);
          const ships = await intel.ships(boundsAround(at, value.radiusKm));
          events.publish("world.layers", { enable: ["ships"] });
          return { place: at.name, total: ships.length, ships: ships.slice(0, 60) };
        }
      }),
      defineTool({
        name: "world.show",
        description: "Fly the 3D globe to a place and mark it, optionally turning on layers. Use it to answer 'show me...' questions on the map.",
        capability: "world.read",
        input: z.object({
          place: z.string().min(1),
          label: z.string().optional(),
          zoom: z.number().min(1).max(18).default(9),
          layers: z
            .array(z.enum(["flights", "satellites", "quakes", "radar", "clouds", "cyclones", "buoys", "repeaters", "pireps", "ships", "history"]))
            .default([])
        }),
        async execute(value) {
          const at = await resolve(value.place);
          focus({ ...at, name: value.label ?? at.name }, { zoom: value.zoom, marker: true });
          if (value.layers.length) events.publish("world.layers", { enable: value.layers });
          return { shown: at.name, lat: at.lat, lon: at.lon };
        }
      })
    ]
  };
}
