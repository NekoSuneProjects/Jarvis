import { z } from "zod";
import type { Credentials } from "../security/credentials.js";
import { DiscordIntegration } from "../integrations/discord.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

export function createDiscordPlugin(credentials:Credentials):JarvisPlugin{
  const discord=new DiscordIntegration(credentials.source("DISCORD_BOT_TOKEN"));
  return {
    id:"discord",
    name:"Discord",
    version:"0.1.0",
    description:"Discord bot read/send tools.",
    configured:()=>discord.configured,
    tools:[
      {name:"discord.me",description:"Read the configured bot account.",capability:"communication.read",async execute(){return discord.me();}},
      {name:"discord.guilds",description:"List Discord guilds visible to the bot.",capability:"communication.read",async execute(){return discord.guilds();}},
      defineTool({
        name:"discord.channels",description:"List guild channels.",capability:"communication.read",
        input:z.object({guildId:z.string()}),
        async execute(v){return discord.channels(v.guildId);}
      }),
      defineTool({
        name:"discord.messages",description:"Read recent channel messages.",capability:"communication.read",
        input:z.object({channelId:z.string(),limit:z.number().int().min(1).max(100).default(25)}),
        async execute(v){return discord.messages(v.channelId,v.limit);}
      }),
      defineTool({
        name:"discord.send",description:"Send a Discord channel message.",capability:"communication.send",
        input:z.object({channelId:z.string(),content:z.string().min(1).max(2000)}),
        async execute(v){return discord.send(v.channelId,v.content);}
      })
    ]
  };
}
