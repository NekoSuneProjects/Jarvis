import { fetchWithRetry } from "../utils/http.js";
import { offlineCache } from "../utils/offline-cache.js";

export interface WeatherUnits {
  temperature: "celsius" | "fahrenheit";
  wind: "kmh" | "mph" | "ms" | "kn";
  precipitation: "mm" | "inch";
}

export const DEFAULT_UNITS: WeatherUnits = {
  temperature: "celsius",
  wind: "kmh",
  precipitation: "mm",
};

export interface WeatherNow {
  latitude: number;
  longitude: number;
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitation: number | null;
  weatherCode: number | null;
  conditions: string | null;
  windSpeed: number | null;
  windGusts: number | null;
  windDirection: string | null;
  isDay: boolean | null;
  timezone: string;
  units: WeatherUnits;
}

export interface WeatherAlert {
  source: string;
  title: string;
  severity: string | null;
  area: string | null;
  starts: string | null;
  ends: string | null;
  description: string | null;
  url: string | null;
}

// WMO weather interpretation codes used by Open-Meteo.
const CODES: Record<number, string> = {
  0: "clear sky",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "freezing fog",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  56: "light freezing drizzle",
  57: "freezing drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  66: "light freezing rain",
  67: "freezing rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  77: "snow grains",
  80: "light showers",
  81: "showers",
  82: "violent showers",
  85: "light snow showers",
  86: "heavy snow showers",
  95: "thunderstorm",
  96: "thunderstorm with hail",
  99: "thunderstorm with heavy hail",
};

export const describeCode = (code: number | null | undefined) =>
  code === null || code === undefined ? null : (CODES[code] ?? `code ${code}`);

const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
export const compass = (degrees: number | null | undefined) =>
  degrees === null || degrees === undefined
    ? null
    : DIRECTIONS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];

const unitSymbols = (units: WeatherUnits) => ({
  temperature: units.temperature === "fahrenheit" ? "°F" : "°C",
  wind: { kmh: "km/h", mph: "mph", ms: "m/s", kn: "kn" }[units.wind],
  precipitation: units.precipitation === "inch" ? "in" : "mm",
});

export class WeatherIntegration {
  private url(latitude: number, longitude: number, units: WeatherUnits) {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("timezone", "auto");
    url.searchParams.set("temperature_unit", units.temperature);
    url.searchParams.set("wind_speed_unit", units.wind);
    url.searchParams.set("precipitation_unit", units.precipitation);
    return url;
  }

  private async get(url: URL): Promise<any> {
    const response = await fetchWithRetry(url, {
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Weather HTTP ${response.status}`);
    return response.json();
  }

  /** Falls back to the last reading for the place (marked stale) when Open-Meteo is unreachable. */
  async current(
    latitude: number,
    longitude: number,
    units: WeatherUnits = DEFAULT_UNITS,
  ): Promise<WeatherNow> {
    return offlineCache.wrap(
      `weather:${latitude.toFixed(2)},${longitude.toFixed(2)}:${units.temperature}:${units.wind}:${units.precipitation}`,
      async () => {
        const url = this.url(latitude, longitude, units);
        url.searchParams.set(
          "current",
          "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,is_day",
        );
        const body = await this.get(url);
        const current = body.current ?? {};
        return {
          latitude: body.latitude,
          longitude: body.longitude,
          temperature: current.temperature_2m ?? null,
          apparentTemperature: current.apparent_temperature ?? null,
          humidity: current.relative_humidity_2m ?? null,
          precipitation: current.precipitation ?? null,
          weatherCode: current.weather_code ?? null,
          conditions: describeCode(current.weather_code),
          windSpeed: current.wind_speed_10m ?? null,
          windGusts: current.wind_gusts_10m ?? null,
          windDirection: compass(current.wind_direction_10m),
          isDay: current.is_day === undefined ? null : Boolean(current.is_day),
          timezone: body.timezone ?? "UTC",
          units,
        };
      },
    );
  }

  /** Hourly and daily forecast with rain probability, wind, sunrise and sunset. */
  async forecast(
    latitude: number,
    longitude: number,
    options: { hours?: number; days?: number; units?: WeatherUnits } = {},
  ) {
    const units = options.units ?? DEFAULT_UNITS;
    const hours = Math.min(Math.max(options.hours ?? 24, 0), 168);
    const days = Math.min(Math.max(options.days ?? 7, 1), 16);
    return offlineCache.wrap(
      `forecast:${latitude.toFixed(2)},${longitude.toFixed(2)}:${hours}:${days}:${units.temperature}:${units.wind}:${units.precipitation}`,
      async () => {
        const url = this.url(latitude, longitude, units);
        url.searchParams.set(
          "forecast_days",
          String(Math.max(days, Math.ceil((hours + 1) / 24) + 1)),
        );
        url.searchParams.set(
          "daily",
          "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,sunrise,sunset,uv_index_max",
        );
        if (hours > 0) {
          url.searchParams.set(
            "hourly",
            "temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m",
          );
        }
        const body = await this.get(url);
        const hourly = body.hourly ?? { time: [] };
        const daily = body.daily ?? { time: [] };
        const nowKey =
          (body.current_weather?.time as string | undefined) ??
          hourNow(body.utc_offset_seconds ?? 0);
        const firstHour = Math.max(
          0,
          (hourly.time as string[]).findIndex((time) => time >= nowKey),
        );
        return {
          latitude: body.latitude,
          longitude: body.longitude,
          timezone: body.timezone ?? "UTC",
          units: unitSymbols(units),
          hourly: (hourly.time as string[])
            .slice(firstHour, firstHour + hours)
            .map((time, offset) => {
              const i = firstHour + offset;
              return {
                time,
                temperature: hourly.temperature_2m?.[i] ?? null,
                feelsLike: hourly.apparent_temperature?.[i] ?? null,
                rainChance: hourly.precipitation_probability?.[i] ?? null,
                precipitation: hourly.precipitation?.[i] ?? null,
                conditions: describeCode(hourly.weather_code?.[i]),
                windSpeed: hourly.wind_speed_10m?.[i] ?? null,
                windGusts: hourly.wind_gusts_10m?.[i] ?? null,
                windDirection: compass(hourly.wind_direction_10m?.[i]),
              };
            }),
          daily: (daily.time as string[]).slice(0, days).map((date, i) => ({
            date,
            conditions: describeCode(daily.weather_code?.[i]),
            high: daily.temperature_2m_max?.[i] ?? null,
            low: daily.temperature_2m_min?.[i] ?? null,
            rainChance: daily.precipitation_probability_max?.[i] ?? null,
            precipitation: daily.precipitation_sum?.[i] ?? null,
            windSpeedMax: daily.wind_speed_10m_max?.[i] ?? null,
            windGustsMax: daily.wind_gusts_10m_max?.[i] ?? null,
            windDirection: compass(daily.wind_direction_10m_dominant?.[i]),
            sunrise: daily.sunrise?.[i] ?? null,
            sunset: daily.sunset?.[i] ?? null,
            uvIndexMax: daily.uv_index_max?.[i] ?? null,
          })),
        };
      },
    );
  }

  /**
   * Active weather alerts. Open-Meteo has none, so this asks Environment Canada
   * and the US National Weather Service; elsewhere the list is empty.
   */
  async alerts(
    latitude: number,
    longitude: number,
  ): Promise<{ alerts: WeatherAlert[]; coverage: string; errors: string[] }> {
    const errors: string[] = [];
    const [canada, usa] = await Promise.all([
      this.canadaAlerts(latitude, longitude).catch((error) => {
        errors.push(
          `Environment Canada: ${error instanceof Error ? error.message : error}`,
        );
        return [];
      }),
      this.usAlerts(latitude, longitude).catch((error) => {
        // Points outside the US are refused; that is not worth reporting.
        if (!String(error).includes("HTTP 4"))
          errors.push(`NWS: ${error instanceof Error ? error.message : error}`);
        return [];
      }),
    ]);
    return {
      alerts: [...canada, ...usa],
      coverage: "Canada (Environment Canada) and the United States (NWS)",
      errors,
    };
  }

  private async canadaAlerts(
    latitude: number,
    longitude: number,
  ): Promise<WeatherAlert[]> {
    if (latitude < 41 || longitude > -52 || longitude < -142) return [];
    const d = 0.02;
    const url = new URL(
      "https://api.weather.gc.ca/collections/weather-alerts/items",
    );
    url.searchParams.set("f", "json");
    url.searchParams.set("skipGeometry", "true");
    url.searchParams.set("limit", "50");
    url.searchParams.set(
      "bbox",
      [longitude - d, latitude - d, longitude + d, latitude + d].join(","),
    );
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as {
      features?: Array<{ properties: any }>;
    };
    const seen = new Set<string>();
    const out: WeatherAlert[] = [];
    for (const { properties: p } of body.features ?? []) {
      if (p.status_en === "ended") continue;
      const key = `${p.alert_code}|${p.alert_text_en}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        source: "Environment Canada",
        title: p.alert_name_en ?? p.alert_short_name_en ?? "Weather alert",
        severity: p.risk_colour_en ?? p.alert_type ?? null,
        area: p.feature_name_en ?? null,
        starts: p.validity_datetime ?? p.publication_datetime ?? null,
        ends: p.event_end_datetime ?? p.expiration_datetime ?? null,
        description: p.alert_text_en ?? null,
        url: "https://weather.gc.ca/warnings/index_e.html",
      });
    }
    return out;
  }

  private async usAlerts(
    latitude: number,
    longitude: number,
  ): Promise<WeatherAlert[]> {
    if (latitude < 15 || longitude > -60) return [];
    const url = `https://api.weather.gov/alerts/active?point=${latitude.toFixed(4)},${longitude.toFixed(4)}`;
    const response = await fetch(url, {
      headers: {
        "user-agent": "NekoSuneJarvis/0.1",
        accept: "application/geo+json",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as {
      features?: Array<{ properties: any }>;
    };
    return (body.features ?? []).map(({ properties: p }) => ({
      source: "US National Weather Service",
      title: p.headline ?? p.event ?? "Weather alert",
      severity: p.severity ?? null,
      area: p.areaDesc ?? null,
      starts: p.onset ?? p.effective ?? null,
      ends: p.ends ?? p.expires ?? null,
      description:
        [p.description, p.instruction].filter(Boolean).join("\n\n") || null,
      url: p["@id"] ?? null,
    }));
  }
}

/** The current hour as Open-Meteo writes local times ("2026-12-19T14:00"). */
function hourNow(offsetSeconds: number): string {
  const local = new Date(Date.now() + offsetSeconds * 1000);
  return `${local.toISOString().slice(0, 13)}:00`;
}
