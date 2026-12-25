import { z } from "zod";
import { findCategory, KickChannel, TwitchChannel, type StreamPlatform, type StreamPlatformId } from "../integrations/streaming.js";
import type { StreamChat } from "../integrations/stream-chat.js";
import type { ObsIntegration } from "../integrations/obs.js";
import { SEPARATOR, cleanTags, composeTitle, normalizeGame, splitTitle } from "../integrations/stream-titles.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const platformInput = z
  .enum(["twitch", "kick", "both"])
  .default("both")
  .describe("Which channel: twitch, kick, or both (every connected one)");

/** Tags from a game name: its short form with the number ("GTA6") and its full name ("GrandTheftAutoVI"). */
export function gameTags(game: string): string[] {
  const words = game.match(/[\p{L}\p{N}]+/gu) ?? [];
  const initials = words.filter((w) => !/^\d+$/.test(w) && !/^[IVX]+$/.test(w)).map((w) => w[0]).join("").toUpperCase();
  const number = normalizeGame(game).match(/\b(\d+)$/)?.[1] ?? "";
  return cleanTags([...(words.length > 2 && initials.length >= 2 ? [`${initials}${number}`] : []), words.join("")]);
}

/** Eye-catching title ideas for a game: the hook first, parts joined with " | ". */
export function titleIdeas(game: string, hook?: string): string[] {
  const h = hook?.trim();
  return [
    `🔴 ${h || "LIVE"}${SEPARATOR}${game}`,
    `${game}${SEPARATOR}${h || "Come hang out"}`,
    `FIRST LOOK: ${game}${h ? `${SEPARATOR}${h}` : ""}`,
    `${game} until something goes wrong 💀${h ? `${SEPARATOR}${h}` : ""}`,
    `${h ? `${h}${SEPARATOR}` : ""}${game} with chat`
  ];
}

/** Tools to read and change the stream title, game and tags on Twitch and Kick. */
export function createStreamingPlugin(platforms: StreamPlatform[], extras: { chat?: StreamChat; obs?: ObsIntegration } = {}): JarvisPlugin {
  const twitch = platforms.find((p): p is TwitchChannel => p instanceof TwitchChannel);
  const kick = platforms.find((p): p is KickChannel => p instanceof KickChannel);
  const pick = (which: StreamPlatformId | "both") => {
    const chosen = platforms.filter((p) => (which === "both" ? p.configured : p.id === which));
    if (!chosen.length) {
      throw new Error(which === "both" ? "Neither Twitch nor Kick is connected. Connect one under Accounts." : `${which === "twitch" ? "Twitch" : "Kick"} is not connected. Connect it under Accounts.`);
    }
    return chosen;
  };
  // One result per channel, so a failure on one does not hide the other.
  const each = async (which: StreamPlatformId | "both", run: (p: StreamPlatform) => Promise<object>) =>
    Promise.all(
      pick(which).map(async (p) => {
        try {
          return { platform: p.id, ok: true, ...(await run(p)) };
        } catch (error) {
          return { platform: p.id, ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      })
    );

  return {
    id: "streaming",
    name: "Twitch and Kick",
    version: "0.3.0",
    configured: () => platforms.some((p) => p.configured),
    tools: [
      defineTool({
        name: "stream.info",
        description:
          "Read the current stream title (with its parts split at '|' and its !commands), the title length limit, the game or category, tags and whether it is live, on Twitch and/or Kick. Read this before editing one part of a title.",
        capability: "streaming.read",
        input: z.object({ platform: platformInput }),
        async execute(v) {
          return { channels: await each(v.platform, (p) => p.info()) };
        }
      }),
      defineTool({
        name: "stream.title.ideas",
        description:
          "Ideas for an eye-catching stream title and tags for a game, plus each platform's title limit. Pick or adapt one, then set it with stream.update. Good titles lead with the hook, use ' | ' between parts and keep the channel's !commands.",
        capability: "streaming.read",
        input: z.object({ game: z.string().trim().min(1).max(100), hook: z.string().trim().max(80).optional().describe("What makes this stream worth clicking, such as 'Day 1' or 'Hard mode'") }),
        async execute(v) {
          return {
            ideas: titleIdeas(v.game, v.hook),
            tags: gameTags(v.game),
            limits: Object.fromEntries(platforms.map((p) => [p.id, p.titleLimit]))
          };
        }
      }),
      defineTool({
        name: "stream.update",
        description:
          "Change the stream title, game (category) and/or tags on Twitch and/or Kick. The title's !commands (such as !lurk) are kept, parts are joined with ' | ', and it is shortened to fit each platform. To edit one part, give part and partText (parts from stream.info, counted from 1); addPart adds one at the end; removePart drops one. The game is found however it is written ('GTA 6', 'GTA VI', 'Grand Theft Auto VI'); when a platform does not list it, Just Chatting is used.",
        capability: "streaming.control",
        input: z
          .object({
            platform: platformInput,
            title: z.string().trim().min(1).max(300).optional().describe("New title text (parts may be separated with |)"),
            part: z.number().int().min(1).max(10).optional().describe("Which part to replace, counted from 1"),
            partText: z.string().trim().min(1).max(140).optional(),
            addPart: z.string().trim().min(1).max(140).optional(),
            removePart: z.number().int().min(1).max(10).optional(),
            keepCommands: z.boolean().default(true).describe("Keep the current title's !commands"),
            game: z.string().trim().min(1).max(100).optional().describe("Game or category name"),
            tags: z.array(z.string().trim().min(1).max(40)).max(10).optional().describe("Up to 10 tags; letters and digits only are kept")
          })
          .refine(
            (v) => [v.title, v.part, v.addPart, v.removePart, v.game, v.tags].some((x) => x !== undefined),
            "Give a title, a part to change, a game or tags"
          )
          .refine((v) => (v.part === undefined) === (v.partText === undefined), "part and partText go together"),
        async execute(v) {
          const editsTitle = v.title !== undefined || v.part !== undefined || v.addPart !== undefined || v.removePart !== undefined;
          return {
            channels: await each(v.platform, async (p) => {
              const before = await p.info();
              let title: ReturnType<typeof composeTitle> | undefined;
              if (editsTitle) {
                let text = v.title;
                if (text === undefined) {
                  const parts = [...splitTitle(before.title).parts];
                  if (v.part !== undefined) {
                    if (v.part > parts.length + 1) throw new Error(`The title has ${parts.length} parts`);
                    parts[v.part - 1] = v.partText!;
                  }
                  if (v.removePart !== undefined) parts.splice(v.removePart - 1, 1);
                  if (v.addPart !== undefined) parts.push(v.addPart);
                  text = parts.join(SEPARATOR);
                }
                title = composeTitle(text, { current: before.title, limit: p.titleLimit, keepCommands: v.keepCommands });
                if (!title.title) throw new Error("The title would be empty");
              }
              const category = v.game ? await findCategory(p, v.game) : undefined;
              await p.apply({ title: title?.title, categoryId: category?.id, tags: v.tags });
              const after = await p.info();
              return {
                title: after.title,
                previousTitle: before.title,
                ...(title?.trimmed ? { note: `Shortened to fit ${p.name}'s ${p.titleLimit}-character limit` } : {}),
                game: after.game,
                ...(category?.fallback ? { gameNote: `${p.name} does not list "${v.game}", so it is set to ${category.name}` } : {}),
                tags: after.tags
              };
            })
          };
        }
      }),
      defineTool({
        name: "stream.chat.recent",
        description:
          "Recent Twitch and Kick chat messages (newest last), with questions and mentions highlighted. Use it to answer 'what did chat say?' or to summarise chat while the streamer was away (give since as an ISO time).",
        capability: "streaming.read",
        input: z.object({
          since: z.string().optional().describe("ISO time; messages from then on"),
          limit: z.number().int().min(1).max(300).default(50),
          platform: z.enum(["twitch", "kick"]).optional(),
          highlightsOnly: z.boolean().default(false)
        }),
        async execute(v) {
          if (!extras.chat) throw new Error("Chat is not running");
          const messages = extras.chat.recent(v).filter((m) => !v.highlightsOnly || m.highlight);
          return { count: messages.length, messages, chat: extras.chat.status };
        }
      }),
      defineTool({
        name: "stream.chat.send",
        description: "Send a message in the streamer's own Twitch and/or Kick chat, as the streamer.",
        capability: "communication.send",
        input: z.object({ platform: platformInput, message: z.string().trim().min(1).max(500) }),
        async execute(v) {
          return {
            channels: await each(v.platform, async (p) => {
              await (p as TwitchChannel | KickChannel).sendChat(v.message);
              return { sent: v.message };
            })
          };
        }
      }),
      defineTool({
        name: "stream.alerts.recent",
        description: "Recent follows, subs, gifted subs, raids and bits on Twitch and Kick, newest last.",
        capability: "streaming.read",
        input: z.object({ limit: z.number().int().min(1).max(100).default(20) }),
        async execute(v) {
          if (!extras.chat) throw new Error("Alerts are not running");
          return { alerts: extras.chat.alerts.slice(-v.limit) };
        }
      }),
      defineTool({
        name: "stream.clip",
        description: "'Clip that': makes a Twitch clip of the last 30 seconds and a stream marker, and saves OBS's replay buffer if it is running. Only while live.",
        capability: "streaming.control",
        input: z.object({ note: z.string().trim().max(140).optional().describe("What happened, for the marker") }),
        async execute(v) {
          const result: Record<string, unknown> = {};
          if (twitch?.configured) {
            result.clip = await twitch.clip().catch((error: Error) => ({ error: error.message }));
            result.marker = await twitch.marker(v.note).catch((error: Error) => ({ error: error.message }));
          }
          if (extras.obs?.configured) {
            result.replay = await extras.obs
              .call("GetReplayBufferStatus")
              .then(async (status) => (status.outputActive ? (await extras.obs!.call("SaveReplayBuffer"), "saved") : "replay buffer is off"))
              .catch((error: Error) => ({ error: error.message }));
          }
          if (!Object.keys(result).length) throw new Error("Connect Twitch or set up OBS to make clips");
          return result;
        }
      }),
      defineTool({
        name: "stream.golive",
        description:
          "Go live in one step: set the title and game on Twitch and/or Kick (keeping !commands, fitting each limit, finding the game), switch OBS to a scene, and start streaming in OBS. Ask the owner before starting a stream unless they asked to go live.",
        capability: "streaming.control",
        input: z.object({
          platform: platformInput,
          title: z.string().trim().min(1).max(300).optional(),
          game: z.string().trim().min(1).max(100).optional(),
          scene: z.string().trim().min(1).max(100).optional().describe("OBS scene to start on, such as 'Starting Soon'"),
          startObs: z.boolean().default(true).describe("Start streaming in OBS")
        }),
        async execute(v) {
          const steps: Record<string, unknown> = {};
          if (v.title || v.game) {
            steps.channels = await each(v.platform, async (p) => {
              const before = await p.info();
              const title = v.title ? composeTitle(v.title, { current: before.title, limit: p.titleLimit }) : undefined;
              const category = v.game ? await findCategory(p, v.game) : undefined;
              await p.apply({ title: title?.title, categoryId: category?.id });
              return { title: title?.title ?? before.title, game: category?.name ?? before.game, ...(category?.fallback ? { gameNote: `${p.name} does not list "${v.game}"` } : {}) };
            });
          }
          if (extras.obs?.configured && (v.scene || v.startObs)) {
            try {
              if (v.scene) {
                const scene = await extras.obs.findScene(v.scene);
                await extras.obs.call("SetCurrentProgramScene", { sceneName: scene });
                steps.scene = scene;
              }
              if (v.startObs) {
                const { streaming } = await extras.obs.status();
                if (!streaming) await extras.obs.call("StartStream");
                steps.obs = streaming ? "already streaming" : "stream started";
              }
            } catch (error) {
              steps.obs = { error: error instanceof Error ? error.message : String(error) };
            }
          } else if (v.startObs) steps.obs = "OBS is not set up, so the stream was not started";
          return steps;
        }
      })
    ]
  };
}
