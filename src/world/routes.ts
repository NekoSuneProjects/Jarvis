import fs from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import type { AtcReceiver } from "../integrations/sdr.js";
import { boundsAround, SATELLITE_GROUPS, type Bounds, type Point, type WorldIntel } from "../integrations/world-intel.js";
import type { NamedPoint } from "../plugins/world-plugin.js";

export interface WorldRouteOptions {
  intel: WorldIntel;
  receiver: AtcReceiver;
  resolve: (text?: string) => Promise<NamedPoint>;
  ships: boolean;
}

/** The World View page lives outside src so tsc does not need to copy it. */
const PAGE = new URL("../../web/world/index.html", import.meta.url);

type Query = Record<string, string | undefined>;

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) ? n : fallback;
};

function pointOf(query: Query): Point | undefined {
  const lat = Number(query.lat);
  const lon = Number(query.lon);
  return query.lat !== undefined && query.lon !== undefined && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : undefined;
}

/** south,west,north,east from ?bbox=, or a box around ?lat=&lon=. */
function boundsOf(query: Query, radiusKm = 300): Bounds | undefined {
  if (query.bbox) {
    const [south, west, north, east] = query.bbox.split(",").map(Number);
    if ([south, west, north, east].every(Number.isFinite)) return { south, west, north, east };
  }
  const point = pointOf(query);
  return point ? boundsAround(point, num(query.radiusKm, radiusKm)) : undefined;
}

export function registerWorldRoutes(app: FastifyInstance, options: WorldRouteOptions) {
  const { intel, receiver, resolve } = options;

  app.get("/world", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(await fs.readFile(PAGE, "utf8"));
  });

  app.get("/api/v1/world/config", async () => {
    const home = await resolve().catch(() => undefined);
    return {
      home: home ?? null,
      ships: options.ships,
      satelliteGroups: SATELLITE_GROUPS,
      sdr: await receiver.status()
    };
  });

  app.get<{ Querystring: Query }>("/api/v1/world/search", async (request, reply) => {
    try {
      return await resolve(request.query.q);
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : "Not found" });
    }
  });

  app.get<{ Querystring: Query }>("/api/v1/world/flights", async (request, reply) => {
    const point = pointOf(request.query) ?? (await resolve().catch(() => undefined));
    if (!point) return reply.code(400).send({ error: "Give lat and lon, or save a home location" });
    return intel.aircraft(point, num(request.query.radiusKm, 150));
  });

  app.get("/api/v1/world/flights/emergencies", async () => ({ aircraft: await intel.emergencies() }));
  app.get("/api/v1/world/flights/military", async () => ({ aircraft: await intel.military() }));
  app.get<{ Querystring: Query }>("/api/v1/world/flights/find", async (request) => ({ aircraft: await intel.findAircraft(request.query.q ?? "") }));

  app.get<{ Querystring: Query }>("/api/v1/world/satellites", async (request) => {
    const group = request.query.group ?? "stations";
    return { group, satellites: await intel.satellites(group, pointOf(request.query), num(request.query.limit, 3000)) };
  });

  app.get<{ Querystring: Query }>("/api/v1/world/orbit", async (request) => ({
    track: await intel.orbit(request.query.group ?? "stations", num(request.query.id, 25544))
  }));

  app.get<{ Querystring: Query }>("/api/v1/world/passes", async (request, reply) => {
    const point = pointOf(request.query) ?? (await resolve().catch(() => undefined));
    if (!point) return reply.code(400).send({ error: "Give lat and lon, or save a home location" });
    return {
      passes: await intel.passes(point, {
        group: request.query.group,
        name: request.query.name,
        hours: num(request.query.hours, 24),
        minElevation: num(request.query.minElevation, 10)
      })
    };
  });

  app.get<{ Querystring: Query }>("/api/v1/world/quakes", async (request) => ({
    earthquakes: await intel.earthquakes(num(request.query.min, 2.5), (request.query.period as "hour" | "day" | "week" | "month") ?? "day")
  }));

  app.get("/api/v1/world/radar", async () => intel.radarFrames());
  app.get("/api/v1/world/cyclones", async () => ({ storms: await intel.cyclones() }));

  app.get<{ Querystring: Query }>("/api/v1/world/buoys", async (request) => ({
    stations: await intel.oceanStations(boundsOf(request.query))
  }));

  app.get<{ Querystring: Query }>("/api/v1/world/history", async (request, reply) => {
    if (!request.query.date) return reply.code(400).send({ error: "Give date=YYYY-MM-DD" });
    return { reports: await intel.stormReports(request.query.date, num(request.query.days, 1)) };
  });

  app.get<{ Querystring: Query }>("/api/v1/world/pireps", async (request, reply) => {
    const bounds = boundsOf(request.query, 1500);
    if (!bounds) return reply.code(400).send({ error: "Give bbox or lat and lon" });
    return { reports: await intel.pilotReports(bounds) };
  });

  app.get<{ Querystring: Query }>("/api/v1/world/repeaters", async (request) => ({
    repeaters: await intel.repeaters({ bounds: boundsOf(request.query), band: request.query.band, limit: num(request.query.limit, 3000) })
  }));

  app.get<{ Querystring: Query }>("/api/v1/world/atc", async (request) => ({
    channels: await intel.atcChannels({ airport: request.query.airport, near: pointOf(request.query), radiusKm: num(request.query.radiusKm, 40) })
  }));

  app.get<{ Querystring: Query }>("/api/v1/world/tv", async (request) => ({
    channels: await intel.tvChannels({
      query: request.query.q,
      country: request.query.country,
      category: request.query.category,
      limit: num(request.query.limit, 60)
    })
  }));

  app.get<{ Querystring: Query }>("/api/v1/world/ships", async (request, reply) => {
    const bounds = boundsOf(request.query, 50);
    if (!bounds) return reply.code(400).send({ error: "Give bbox or lat and lon" });
    try {
      return { ships: await intel.ships(bounds) };
    } catch (error) {
      return reply.code(503).send({ error: error instanceof Error ? error.message : "Ships unavailable" });
    }
  });

  // SDR listening goes through POST /api/v1/tools/world.atc.listen/execute, so its permission and approval apply.
}
