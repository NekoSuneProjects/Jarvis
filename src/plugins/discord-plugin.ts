import { z } from "zod";
import { config } from "../config.js";
import type { Credentials } from "../security/credentials.js";
import { DiscordIntegration } from "../integrations/discord.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const snowflake = z.string().regex(/^\d{5,25}$/, "A Discord id (a long number)");
const channels = z.array(snowflake).optional().describe("Channel ids to look in; leave out for every channel the bot can see (up to 30)");

export function createDiscordPlugin(credentials: Credentials, summarise?: (prompt: string) => Promise<string>): JarvisPlugin {
  const discord = new DiscordIntegration(credentials.source("DISCORD_BOT_TOKEN"));
  const watched = () => (config.discord.watchChannels.length ? config.discord.watchChannels : undefined);
  const me = () => config.discord.userId || undefined;
  return {
    id: "discord",
    name: "Discord",
    version: "0.2.0",
    description: "Discord through a bot: read and search messages, reply, direct messages, mentions and a summary of what needs attention.",
    configured: () => discord.configured,
    tools: [
      { name: "discord.me", description: "Read the configured bot account.", capability: "communication.read", async execute() { return discord.me(); } },
      { name: "discord.guilds", description: "List Discord servers visible to the bot.", capability: "communication.read", async execute() { return discord.guilds(); } },
      defineTool({
        name: "discord.channels",
        description: "List a server's channels.",
        capability: "communication.read",
        input: z.object({ guildId: snowflake }),
        async execute(v) {
          return discord.channels(v.guildId);
        }
      }),
      defineTool({
        name: "discord.messages",
        description: "Read recent channel messages.",
        capability: "communication.read",
        input: z.object({ channelId: snowflake, limit: z.number().int().min(1).max(100).default(25) }),
        async execute(v) {
          return discord.messages(v.channelId, v.limit);
        }
      }),
      defineTool({
        name: "discord.search",
        description: "Search recent Discord messages for words, optionally from one person.",
        capability: "communication.read",
        input: z.object({ query: z.string().min(1), author: z.string().optional(), channelIds: channels, perChannel: z.number().int().min(10).max(100).default(100) }),
        async execute(v) {
          return discord.search(v.query, { channelIds: v.channelIds ?? watched(), perChannel: v.perChannel, author: v.author });
        }
      }),
      defineTool({
        name: "discord.send",
        description: "Send a Discord channel message.",
        capability: "communication.send",
        input: z.object({ channelId: snowflake, content: z.string().min(1).max(2000) }),
        async execute(v) {
          return discord.send(v.channelId, v.content);
        }
      }),
      defineTool({
        name: "discord.reply",
        description: "Reply to a Discord message (it shows as a reply to that message).",
        capability: "communication.send",
        input: z.object({ channelId: snowflake, messageId: snowflake, content: z.string().min(1).max(2000) }),
        async execute(v) {
          return discord.send(v.channelId, v.content, v.messageId);
        }
      }),
      defineTool({
        name: "discord.dm.read",
        description: "Read the bot's direct messages with a user.",
        capability: "communication.read",
        input: z.object({ userId: snowflake.optional().describe("Leave out for you (DISCORD_USER_ID)"), limit: z.number().int().min(1).max(100).default(25) }),
        async execute(v) {
          const user = v.userId ?? me();
          if (!user) throw new Error("Give userId, or set DISCORD_USER_ID");
          return discord.readDms(user, v.limit);
        }
      }),
      defineTool({
        name: "discord.dm.send",
        description: "Send a direct message from the bot to a user (they must share a server with the bot).",
        capability: "communication.send",
        input: z.object({ userId: snowflake.optional().describe("Leave out for you (DISCORD_USER_ID)"), content: z.string().min(1).max(2000) }),
        async execute(v) {
          const user = v.userId ?? me();
          if (!user) throw new Error("Give userId, or set DISCORD_USER_ID");
          return discord.sendDm(user, v.content);
        }
      }),
      defineTool({
        name: "discord.mentions",
        description: "Recent messages that mention you (DISCORD_USER_ID) or the bot, or reply to you.",
        capability: "communication.read",
        input: z.object({ sinceHours: z.number().min(1).max(24 * 14).default(24), userId: snowflake.optional(), channelIds: channels }),
        async execute(v) {
          return discord.mentions({ userId: v.userId ?? me(), channelIds: v.channelIds ?? watched(), sinceHours: v.sinceHours });
        }
      }),
      defineTool({
        name: "discord.summary",
        description: "A short summary of Discord mentions and direct messages that need attention.",
        capability: "communication.read",
        input: z.object({ sinceHours: z.number().min(1).max(24 * 14).default(12) }),
        async execute(v) {
          const mentions = await discord.mentions({ userId: me(), channelIds: watched(), sinceHours: v.sinceHours });
          const since = Date.now() - v.sinceHours * 3_600_000;
          const dms = me()
            ? (await discord.readDms(me()!, 50).catch(() => [])).filter((message) => Date.parse(message.at) >= since && message.authorId === me())
            : [];
          const items = [...mentions.map((message) => ({ kind: "mention", ...message })), ...dms.map((message) => ({ kind: "dm to bot", ...message }))];
          if (!items.length) return { count: 0, summary: `Nothing on Discord in the last ${v.sinceHours} hours.` };
          const lines = items.slice(0, 40).map((item) => `[${item.kind}] ${item.author}: ${item.content}`);
          const summary = summarise
            ? await summarise(`Summarise these Discord messages for the user in 2-4 short sentences, saying who wants what:\n${lines.join("\n")}`).catch(() => undefined)
            : undefined;
          return { count: items.length, mentions: mentions.length, summary: summary ?? `${mentions.length} mention(s). Latest: ${lines[0]}`, items: items.slice(0, 20) };
        }
      }),
      defineTool({
        name: "discord.voice",
        description: "Which Discord voice channel you (or a user) are in, where Discord allows the bot to see it.",
        capability: "communication.read",
        input: z.object({ userId: snowflake.optional() }),
        async execute(v) {
          return discord.voicePresence(v.userId ?? me());
        }
      })
    ]
  };
}
