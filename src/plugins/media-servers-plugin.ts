import { z } from "zod";
import { config } from "../config.js";
import type { Credentials } from "../security/credentials.js";
import { JellyfinIntegration } from "../integrations/jellyfin.js";
import { PlexIntegration } from "../integrations/plex.js";
import { KodiIntegration } from "../integrations/kodi.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createMediaServersPlugin(credentials:Credentials):JarvisPlugin{
  const jellyfin=new JellyfinIntegration(config.jellyfin.url,credentials.source("JELLYFIN_API_KEY"));
  const plex=new PlexIntegration(config.plex.url,credentials.source("PLEX_TOKEN"));
  const kodi=new KodiIntegration(
    config.kodi.url,
    config.kodi.username,
    credentials.source("KODI_PASSWORD")
  );

  return {
    id:"media-servers",
    name:"Media Servers",
    version:"0.1.0",
    description:"Jellyfin, Plex and Kodi tools.",
    configured:(tool)=>{
      if(tool.name.startsWith("jellyfin.")) return jellyfin.configured;
      if(tool.name.startsWith("plex.")) return plex.configured;
      if(tool.name.startsWith("kodi.")) return kodi.configured;
      return true;
    },
    tools:[
      {
        name:"jellyfin.search",
        description:"Search Jellyfin media.",
        capability:"media.read",
        parameters:{
          type:"object",
          properties:{query:{type:"string"},limit:{type:"integer",minimum:1,maximum:100}},
          required:["query"],
          additionalProperties:false
        },
        async execute(input){
          const value=z.object({query:z.string().min(1),limit:z.number().int().min(1).max(100).default(20)}).parse(input);
          return jellyfin.search(value.query,value.limit);
        }
      },
      {
        name:"jellyfin.sessions",
        description:"Read active Jellyfin sessions.",
        capability:"media.read",
        async execute(){return jellyfin.sessions();}
      },
      {
        name:"plex.search",
        description:"Search Plex media.",
        capability:"media.read",
        parameters:{
          type:"object",
          properties:{query:{type:"string"}},
          required:["query"],
          additionalProperties:false
        },
        async execute(input){
          const value=z.object({query:z.string().min(1)}).parse(input);
          return plex.search(value.query);
        }
      },
      {
        name:"plex.libraries",
        description:"List Plex libraries.",
        capability:"media.read",
        async execute(){return plex.libraries();}
      },
      {
        name:"plex.sessions",
        description:"Read active Plex sessions.",
        capability:"media.read",
        async execute(){return plex.sessions();}
      },
      {
        name:"kodi.status",
        description:"Read Kodi application and active player status.",
        capability:"media.read",
        async execute(){
          return {
            application:await kodi.properties(),
            players:await kodi.players()
          };
        }
      },
      defineTool({
        name:"kodi.play_pause",
        description:"Toggle or set Kodi playback state.",
        capability:"media.control",
        input:z.object({playerId:z.number().int(),play:z.boolean().optional()}),
        async execute(value){
          return kodi.playPause(value.playerId,value.play);
        }
      }),
      defineTool({
        name:"kodi.stop",
        description:"Stop a Kodi player.",
        capability:"media.control",
        input:z.object({playerId:z.number().int()}),
        async execute(value){
          return kodi.stop(value.playerId);
        }
      }),
      defineTool({
        name:"kodi.volume",
        description:"Set Kodi volume.",
        capability:"media.control",
        input:z.object({volume:z.number().min(0).max(100)}),
        async execute(value){
          return kodi.volume(value.volume);
        }
      })
    ]
  };
}
