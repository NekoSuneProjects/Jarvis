import { z } from "zod";
import { WeatherIntegration } from "../integrations/weather.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createWeatherPlugin():JarvisPlugin{
  const weather=new WeatherIntegration();
  return {
    id:"weather",
    name:"Weather",
    version:"0.1.0",
    description:"Current weather using Open-Meteo without an API key.",
    tools:[defineTool({
      name:"weather.current",
      description:"Get current weather for latitude and longitude.",
      capability:"weather.read",
      input:z.object({
          latitude:z.number().min(-90).max(90),
          longitude:z.number().min(-180).max(180)
        }),
      async execute(value){
        return weather.current(value.latitude,value.longitude);
      }
    })]
  };
}
