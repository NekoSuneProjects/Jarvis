import { z } from "zod";
import { GeocodingIntegration } from "../integrations/geocoding.js";
import {
  DEFAULT_UNITS,
  WeatherIntegration,
  type WeatherUnits,
} from "../integrations/weather.js";
import type { JarvisDatabase } from "../storage/database.js";
import type { Settings } from "../storage/settings.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export interface SavedPlace {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country: string | null;
  admin1: string | null;
  timezone: string | null;
  home: boolean;
}

/** Saved places, the home location and unit preferences. */
export class WeatherPlaces {
  constructor(
    private readonly database: JarvisDatabase,
    private readonly settings: Settings,
    private readonly geocoding = new GeocodingIntegration(),
  ) {}

  units(): WeatherUnits {
    return {
      ...DEFAULT_UNITS,
      ...this.settings.get<Partial<WeatherUnits>>("weather.units", {}),
    };
  }

  setUnits(units: Partial<WeatherUnits>): WeatherUnits {
    const next = {
      ...this.units(),
      ...Object.fromEntries(Object.entries(units).filter(([, value]) => value)),
    };
    this.settings.set("weather.units", next);
    return next;
  }

  list(): SavedPlace[] {
    const home = this.settings.get<number | null>("weather.home", null);
    return (
      this.database.db
        .prepare("SELECT * FROM weather_locations ORDER BY name COLLATE NOCASE")
        .all() as any[]
    ).map((row) => ({
      id: row.id,
      name: row.name,
      latitude: row.latitude,
      longitude: row.longitude,
      country: row.country,
      admin1: row.admin1,
      timezone: row.timezone,
      home: row.id === home,
    }));
  }

  home(): SavedPlace | undefined {
    return this.list().find((place) => place.home);
  }

  find(name: string): SavedPlace | undefined {
    const wanted = name.trim().toLowerCase();
    if (wanted === "home") return this.home();
    return this.list().find((place) => place.name.toLowerCase() === wanted);
  }

  async save(input: {
    name: string;
    query?: string;
    latitude?: number;
    longitude?: number;
    home?: boolean;
  }): Promise<SavedPlace> {
    let place = {
      latitude: input.latitude,
      longitude: input.longitude,
      country: null as string | null,
      admin1: null as string | null,
      timezone: null as string | null,
    };
    if (place.latitude === undefined || place.longitude === undefined) {
      const [found] = await this.geocoding.search(input.query ?? input.name, 1);
      if (!found)
        throw new Error(
          `Could not find a place called "${input.query ?? input.name}"`,
        );
      place = {
        latitude: found.latitude,
        longitude: found.longitude,
        country: found.country ?? null,
        admin1: found.admin1 ?? null,
        timezone: found.timezone ?? null,
      };
    }
    const name = input.name.trim();
    this.database.db
      .prepare(
        `INSERT INTO weather_locations (name,latitude,longitude,country,admin1,timezone,created_at) VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(name) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,
           country=excluded.country,admin1=excluded.admin1,timezone=excluded.timezone`,
      )
      .run(
        name,
        place.latitude,
        place.longitude,
        place.country,
        place.admin1,
        place.timezone,
        new Date().toISOString(),
      );
    const saved = this.find(name)!;
    if (input.home) this.settings.set("weather.home", saved.id);
    return this.find(name)!;
  }

  setHome(name: string): SavedPlace {
    const place = this.find(name);
    if (!place) throw new Error(`No saved place called "${name}"`);
    this.settings.set("weather.home", place.id);
    return { ...place, home: true };
  }

  remove(name: string): boolean {
    const place = this.find(name);
    if (!place) return false;
    if (place.home) this.settings.set("weather.home", null);
    return (
      this.database.db
        .prepare("DELETE FROM weather_locations WHERE id=?")
        .run(place.id).changes > 0
    );
  }

  /** A saved place, else a geocoded name, else coordinates, else home. */
  async resolve(value: {
    location?: string;
    latitude?: number;
    longitude?: number;
  }) {
    if (value.latitude !== undefined && value.longitude !== undefined) {
      return {
        name: `${value.latitude.toFixed(2)}, ${value.longitude.toFixed(2)}`,
        latitude: value.latitude,
        longitude: value.longitude,
      };
    }
    if (value.location) {
      const saved = this.find(value.location);
      if (saved) return saved;
      const [found] = await this.geocoding.search(value.location, 1);
      if (!found)
        throw new Error(`Could not find a place called "${value.location}"`);
      return {
        name: [found.name, found.admin1, found.country]
          .filter(Boolean)
          .join(", "),
        latitude: found.latitude,
        longitude: found.longitude,
      };
    }
    const home = this.home();
    if (!home)
      throw new Error(
        "No location given and no home location is set. Save one with weather.location.save and home: true.",
      );
    return home;
  }
}

const where = {
  location: z
    .string()
    .optional()
    .describe('A saved place, a place name, or "home". Leave out for home.'),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
};

export function createWeatherPlugin(
  places: WeatherPlaces,
  weather = new WeatherIntegration(),
): JarvisPlugin {
  return {
    id: "weather",
    name: "Weather",
    version: "0.2.0",
    description:
      "Weather from Open-Meteo without an API key, with alerts for Canada and the US.",
    tools: [
      defineTool({
        name: "weather.current",
        description:
          "Current weather: temperature, feels-like, conditions, wind and humidity.",
        capability: "weather.read",
        input: z.object(where),
        async execute(value) {
          const place = await places.resolve(value);
          return {
            place: place.name,
            ...(await weather.current(
              place.latitude,
              place.longitude,
              places.units(),
            )),
          };
        },
      }),
      defineTool({
        name: "weather.forecast",
        description:
          "Hourly and daily weather forecast with rain probability, wind, sunrise and sunset.",
        capability: "weather.read",
        input: z.object({
          ...where,
          hours: z
            .number()
            .int()
            .min(0)
            .max(168)
            .default(24)
            .describe("Hours of hourly forecast; 0 for none"),
          days: z.number().int().min(1).max(16).default(7),
        }),
        async execute(value) {
          const place = await places.resolve(value);
          return {
            place: place.name,
            ...(await weather.forecast(place.latitude, place.longitude, {
              hours: value.hours,
              days: value.days,
              units: places.units(),
            })),
          };
        },
      }),
      defineTool({
        name: "weather.alerts",
        description: "Active weather warnings and alerts (Canada and the US).",
        capability: "weather.read",
        input: z.object(where),
        async execute(value) {
          const place = await places.resolve(value);
          return {
            place: place.name,
            ...(await weather.alerts(place.latitude, place.longitude)),
          };
        },
      }),
      defineTool({
        name: "weather.locations",
        description: "List saved weather locations and which one is home.",
        capability: "weather.read",
        input: z.object({}),
        async execute() {
          return places.list();
        },
      }),
      defineTool({
        name: "weather.location.save",
        description:
          "Save a weather location by place name or coordinates, optionally as the home location.",
        capability: "weather.settings",
        input: z.object({
          name: z.string().min(1).describe("What to call it, such as cottage"),
          query: z
            .string()
            .optional()
            .describe("Place to look up if different from the name"),
          latitude: z.number().min(-90).max(90).optional(),
          longitude: z.number().min(-180).max(180).optional(),
          home: z.boolean().default(false),
        }),
        async execute(value) {
          return places.save(value);
        },
      }),
      defineTool({
        name: "weather.location.home",
        description: "Choose which saved location is home.",
        capability: "weather.settings",
        input: z.object({ name: z.string().min(1) }),
        async execute(value) {
          return places.setHome(value.name);
        },
      }),
      defineTool({
        name: "weather.location.remove",
        description: "Delete a saved weather location.",
        capability: "weather.settings",
        input: z.object({ name: z.string().min(1) }),
        async execute(value) {
          if (!places.remove(value.name))
            throw new Error(`No saved place called "${value.name}"`);
          return { ok: true };
        },
      }),
      defineTool({
        name: "weather.units",
        description:
          "Read or set weather units: celsius/fahrenheit, km/h, mph, m/s or knots, mm or inches.",
        capability: "weather.settings",
        input: z.object({
          temperature: z.enum(["celsius", "fahrenheit"]).optional(),
          wind: z.enum(["kmh", "mph", "ms", "kn"]).optional(),
          precipitation: z.enum(["mm", "inch"]).optional(),
        }),
        async execute(value) {
          return value.temperature || value.wind || value.precipitation
            ? places.setUnits(value)
            : places.units();
        },
      }),
    ],
  };
}
