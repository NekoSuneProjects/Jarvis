import { config } from "../config.js";
import type { AiProvider, ChatMessage } from "../ai/types.js";
import type { EventBus } from "../events/event-bus.js";
import type { AssistantStore } from "../assistant/store.js";
import type { ApprovalManager, ApprovalRequest } from "../permissions/approval-manager.js";
import { ApprovalRequiredError } from "../permissions/permission-manager.js";
import type { ToolRouter } from "../tools/tool-router.js";
import { FIND_TOOLS, rankTools, selectTools } from "../tools/tool-selector.js";
import { findRegion } from "../integrations/news.js";
import { newsBrief, newsIntent, type LastNews } from "./news-intent.js";
import { musicIntent, playsPrevious, type MusicIntent } from "./music-intent.js";

/** The news each conversation was just given, for "read them" and follow-ups. */
const lastNews = new Map<string, LastNews>();

function localTime(): string {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return new Date().toLocaleString("en-GB", {
    dateStyle: "full",
    timeStyle: "long",
    timeZone: timezone
  }) + ` (${timezone})`;
}

/** The last web search in each conversation, so "is he still alive?" after "search for Bon Jovi" means Bon Jovi. */
const lastSearches = new Map<string, { query: string; at: number }>();

export class JarvisAgent {
  constructor(
    private readonly ai: AiProvider,
    private readonly tools: ToolRouter,
    private readonly events: EventBus,
    private readonly store: AssistantStore,
    private readonly approvals: ApprovalManager
  ) {}

  /** onDelta, when given, receives reply text as it streams; step counts model calls in the tool loop. */
  async chat(
    messages: ChatMessage[],
    conversationId: string | null = null,
    onDelta?: (text: string, step: number) => void,
    context: { deviceId?: string | null; voice?: boolean } = {}
  ) {
    const lastSearch = conversationId ? lastSearches.get(conversationId) : undefined;
    const recentSearch = lastSearch && Date.now() - lastSearch.at < 30 * 60_000 ? lastSearch : undefined;
    const working: ChatMessage[] = [
      {
        role: "system",
        content:
          `You are ${config.assistantName}, a helpful personal assistant. ` +
          `The current local time is ${localTime()}. ` +
          "Use available tools when they are useful. " +
          "To look something up or search the web, prefer browser.search: the results open in the user's browser and you answer from them, naming the sites. " +
          "Before suggesting files be deleted, read them with storage.inspect; never delete unless the owner asked to. " +
          "Never claim a tool action succeeded unless the tool result confirms it. " +
          "If a tool reports that approval is required, it has NOT run. Tell the user what is waiting for their approval and do not call the same tool again. " +
          "When asked to search, look something up or get the news, do it straight away with what you were given (\"United Kingdom news\" means search for the latest UK news); only ask a question if you truly cannot act. " +
          "A short follow-up (\"is he still alive?\", \"what about tomorrow?\") is about the topic just discussed: search for the topic together with the follow-up." +
          (recentSearch ? ` The last web search in this conversation was "${recentSearch.query}".` : "") +
          (context.voice
            ? " This request was spoken and your reply will be read aloud: answer in one to three short sentences of plain speech, with no markdown, lists or links; summarise long results and say the full details are on screen. If you need an answer from the user, end with a direct question."
            : "")
      },
      ...messages
    ];

    const available = this.tools.aiDefinitions(context.deviceId);
    // Recent messages too, so a follow-up like "now turn it off" keeps its tools.
    const recentText = messages
      .filter((message) => message.role === "user")
      .slice(-3)
      .map((message) => message.content)
      .join("\n")
      .slice(-4000);
    const offered = new Map(
      selectTools(available, recentText, config.ai.maxTools).map((tool) => [tool.name, tool])
    );

    this.events.publish("voice.thinking", {});
    const pendingApprovals = new Map<string, ApprovalRequest>();
    const trace: Array<{ tool: string; ok: boolean; error?: string }> = [];

    // News is fetched here, not left to the AI: small models skip the tool and make up links.
    const lastUser = [...messages].reverse().find((message) => message.role === "user")?.content ?? "";
    const previous = conversationId ? lastNews.get(conversationId) : undefined;
    // "Play X": straight to Spotify, so the reply says what really played.
    let music = typeof lastUser === "string" ? musicIntent(lastUser) : null;
    // "Play it (now, on Spotify)": the song the last few messages were about.
    const again = !music && typeof lastUser === "string" ? playsPrevious(lastUser) : null;
    if (again) {
      const earlier = messages.filter((message) => message.role === "user" && typeof message.content === "string").slice(0, -1).reverse().slice(0, 4);
      let found: MusicIntent | null = null;
      for (const message of earlier) {
        const text = String(message.content);
        found = musicIntent(text);
        if (found) break;
        const searched = /^(?:hey jarvis[,\s]+)?(?:can you\s+)?(?:search|look up|find)(?: for| up)?\s+(.+?)(?:\s+on spotify)?[.!?]*$/i.exec(text.trim());
        if (searched) {
          found = { query: searched[1], kind: "track", queue: false };
          break;
        }
      }
      if (!found && lastSearch && Date.now() - lastSearch.at < 30 * 60_000) found = { query: lastSearch.query, kind: "track", queue: false };
      if (found) music = { ...found, kind: found.kind === "artist" && again.queue ? "track" : found.kind, queue: again.queue };
    }
    const official = available.some((tool) => tool.name === "spotify.play");
    if (music && !available.some((tool) => tool.name === "spotify.request") && !official) {
      // Without Spotify the AI would only web-search the song and read out links.
      const content = "Spotify isn't connected to me right now. Open the Spotify app (with the Jarvis extension) and ask me again.";
      onDelta?.(content, 0);
      this.events.publish("voice.idle", {});
      return { content, model: "spotify", provider: "jarvis", trace: [], approvals: [] };
    }
    if (music && available.some((tool) => tool.name === "spotify.request")) {
      let content: string;
      try {
        this.events.publish("tool.requested", { id: `music-${Date.now()}`, name: "spotify.request", arguments: music });
        const result = (await this.tools.execute("spotify.request", music, { deviceId: context.deviceId })) as any;
        content = result?.queued && music.queue ? `Added ${result.queued} to the queue.` : `Playing ${result?.playing ?? result?.queued ?? music.query}.`;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        content = /Nothing on Spotify matched/i.test(reason)
          ? `I heard "${music.query}" but couldn't find it on Spotify. Try saying the song and the artist again.`
          : `I couldn't play that on Spotify: ${reason}`;
      }
      onDelta?.(content, 0);
      this.events.publish("voice.idle", {});
      return { content, model: "spotify", provider: "jarvis", trace: [{ tool: "spotify.request", ok: !content.startsWith("I ") }], approvals: [] };
    }
    const intent = typeof lastUser === "string" ? newsIntent(lastUser, previous) : null;
    let newsFetched = false;
    if (intent) {
      let brief: string;
      try {
        let found: LastNews;
        if (intent.kind === "again" && previous) {
          // Reading back what was just found needs no AI at all, so nothing can be made up.
          if (conversationId) lastNews.set(conversationId, { ...previous, at: Date.now() });
          const content = previous.stories.length
            ? `Here is the ${previous.label}. ` + previous.stories.slice(0, 6).map((story, index) => `${index + 1}. ${story.title}, from ${story.source}.`).join(" ")
            : `I didn't find any stories for the ${previous.label}.`;
          onDelta?.(content, 0);
          this.events.publish("voice.idle", {});
          return { content, model: "news", provider: "jarvis", trace: [{ tool: "news.again", ok: true }], approvals: [] };
        } else {
          const tool = intent.kind === "search" ? "news.search" : "news.headlines";
          const args = intent.kind === "search"
            ? { query: intent.query, region: intent.region, timeRange: "week", limit: 8 }
            : { topic: intent.topic ?? "general", region: intent.region, limit: 8 };
          this.events.publish("tool.requested", { id: `news-${Date.now()}`, name: tool, arguments: args });
          const result = (await this.tools.execute(tool, args, { deviceId: context.deviceId })) as any;
          trace.push({ tool, ok: true });
          const regionName = result.region ?? (intent.region ? findRegion(intent.region)?.name : undefined);
          const topic = intent.topic && intent.topic !== "general" ? `${intent.topic} ` : "";
          found = {
            region: findRegion(regionName)?.id ?? intent.region ?? previous?.region,
            label: intent.kind === "search" ? `news about ${intent.query}${regionName ? ` (${regionName})` : ""}` : `${topic}news${regionName ? ` for ${regionName}` : ""}`,
            stories: result.stories ?? [],
            at: Date.now()
          };
          this.events.publish("news.stories", { label: found.label, stories: found.stories, citations: result.citations });
        }
        if (conversationId) lastNews.set(conversationId, found);
        newsFetched = true;
        brief = found.stories.length ? newsBrief(found.label, found.stories, intent.kind === "again") : `Jarvis looked for ${found.label} and found no stories. Say so; do not make any up.`;
      } catch (error) {
        trace.push({ tool: "news", ok: false, error: error instanceof Error ? error.message : String(error) });
        brief = `Fetching the news failed (${error instanceof Error ? error.message : error}). Say so plainly; do not make up news or links.`;
      }
      working.splice(working.length - 1, 0, { role: "system", content: brief });
    }

    for (let step = 0; step < 8; step++) {
      const request = {
        messages: working,
        // With the news already fetched, the AI only summarises it: one quick call, no tool loops.
        tools: newsFetched
          ? []
          : offered.size < available.length
            ? [...offered.values(), FIND_TOOLS]
            : [...offered.values()]
      };
      const response =
        onDelta && this.ai.chatStream
          ? await this.ai.chatStream(request, (text) => onDelta(text, step))
          : await this.ai.chat(request);
      if (onDelta && !this.ai.chatStream && response.content) {
        onDelta(response.content, step);
      }

      if (response.toolCalls.length === 0) {
        this.events.publish("voice.idle", {});
        return {
          content: response.content,
          model: response.model,
          provider: response.provider,
          ...(response.fallbackFrom ? { fallbackFrom: response.fallbackFrom } : {}),
          trace,
          approvals: [...pendingApprovals.values()]
        };
      }

      working.push({
        role: "assistant",
        content: response.content,
        toolCalls: response.toolCalls,
        providerData: response.providerData
      });

      for (const call of response.toolCalls) {
        if (call.name === FIND_TOOLS.name) {
          const found = rankTools(available, String(call.arguments.query ?? "")).slice(0, 8);
          for (const tool of found) offered.set(tool.name, tool);
          working.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({
              ok: true,
              tools: found.map(({ name, description }) => ({ name, description }))
            })
          });
          continue;
        }

        this.events.publish("tool.requested", {
          id: call.id,
          name: call.name,
          arguments: call.arguments
        });

        if (conversationId && call.name === "browser.search" && typeof call.arguments.query === "string") {
          lastSearches.set(conversationId, { query: call.arguments.query, at: Date.now() });
        }
        try {
          const result = await this.tools.execute(call.name, call.arguments, {
            deviceId: context.deviceId
          });
          trace.push({ tool: call.name, ok: true });
          this.store.audit("agent", `tool:${call.name}`, call.arguments);
          this.events.publish("tool.completed", {
            id: call.id,
            name: call.name,
            result
          });

          working.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({ ok: true, result })
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : "Tool execution failed";
          let approvalId: string | undefined;
          if (error instanceof ApprovalRequiredError) {
            const approval = this.approvals.request({
              tool: call.name,
              capability: error.capability,
              input: call.arguments,
              actor: "agent",
              deviceId: context.deviceId ?? null,
              conversationId
            });
            approvalId = approval.id;
            if (!pendingApprovals.has(approval.id)) {
              pendingApprovals.set(approval.id, approval);
              this.events.publish("approval.requested", approval);
            }
          }
          trace.push({ tool: call.name, ok: false, error: message });
          this.events.publish("tool.failed", {
            id: call.id,
            name: call.name,
            error: message
          });

          working.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({
              ok: false,
              error: message,
              requiresApproval: approvalId !== undefined
            })
          });
        }
      }
    }

    this.events.publish("voice.idle", {});
    return {
      content:
        "I reached the maximum number of tool steps for this request. Please narrow the request or check the tool permissions.",
      model: config.ai.model,
      provider: this.ai.id,
      trace,
      approvals: [...pendingApprovals.values()]
    };
  }
}
