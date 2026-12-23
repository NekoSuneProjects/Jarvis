import type { AiToolDefinition } from "../ai/types.js";

/** Lets the model look for a tool that was not in the initial selection. */
export const FIND_TOOLS: AiToolDefinition = {
  name: "tools.find",
  description:
    "Search all Jarvis tools when none of the listed ones fit. Matching tools become available to call.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "What you need to do, e.g. restart a docker container" }
    },
    required: ["query"],
    additionalProperties: false
  }
};

const ALWAYS = new Set([
  "assistant.timer.create",
  "assistant.alarm.create",
  "assistant.reminder.create",
  "assistant.note.create",
  "assistant.list.add",
  "assistant.list.read",
  "utility.time",
  "weather.place",
  "web.search",
  "browser.search",
  "memory.search"
]);

const STOP_WORDS = new Set(
  ("a an and are as at be by can could do does for from get give has have how i if in is it its " +
    "jarvis me my of on or please show so some tell that the this to up us use using want was " +
    "what when where which who will with would you your").split(" ")
);

/** Everyday words mapped to the words used in tool names and descriptions. */
const SYNONYMS: Record<string, string[]> = {
  wake: ["alarm"],
  say: ["announce"],
  song: ["spotify", "track", "music"],
  music: ["spotify", "radio"],
  light: ["hue", "entity", "dimmer"],
  lamp: ["hue", "entity", "dimmer"],
  plug: ["shelly", "tasmota", "entity"],
  heating: ["entity"],
  email: ["gmail"],
  mail: ["gmail"],
  inbox: ["gmail"],
  meeting: ["calendar"],
  appointment: ["calendar"],
  word: ["docx"],
  excel: ["xlsx"],
  spreadsheet: ["xlsx"],
  powerpoint: ["pptx"],
  presentation: ["pptx"],
  phone: ["android"],
  website: ["browser"],
  webpage: ["browser"],
  cpu: ["monitor"],
  gpu: ["monitor"],
  ram: ["monitor"],
  disk: ["monitor"],
  pc: ["computer", "system"],
  reboot: ["restart"],
  shopping: ["list"],
  todo: ["list"],
  server: ["ssh", "docker"],
  look: ["search"],
  google: ["search", "browser"],
  space: ["storage"],
  storage: ["storage", "drive"],
  junk: ["cleanup", "storage"],
  ccleaner: ["cleanup", "storage"],
  leftovers: ["cleanup", "storage"],
  logs: ["cleanup", "storage"],
  dumps: ["cleanup", "storage"],
  network: ["storage", "drives"],
  clean: ["cleanup", "storage"],
  cleanup: ["cleanup", "storage"],
  big: ["storage", "scan"],
  biggest: ["storage", "scan"],
  temperature: ["hardware", "sensor"],
  temp: ["hardware", "sensor", "cleanup"],
  fan: ["hardware", "sensor"],
  hot: ["hardware", "sensor"],
  crash: ["crashes", "hardware"],
  bsod: ["crashes"],
  freeze: ["crashes"],
  game: ["game"],
  ship: ["game"],
  landing: ["game"],
  atc: ["game"],
  quantum: ["game"],
  citizen: ["game"],
  keybind: ["game", "keymap"],
  click: ["computer", "screen"],
  screen: ["computer", "screen"],
  window: ["computer", "screen"],
  code: ["dev"],
  build: ["dev"],
  compile: ["dev", "build"],
  error: ["dev", "fix"],
  bug: ["dev", "fix"],
  project: ["dev"],
  file: ["files", "find"]
};

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !STOP_WORDS.has(word))
    .map((word) => (word.length > 3 ? word.replace(/(?:ing|s)$/, "") : word));
}

/** Ranks tools by the words they share with the text, counting rare words more. */
export function rankTools(tools: AiToolDefinition[], text: string): AiToolDefinition[] {
  const query = new Set<string>();
  for (const word of words(text)) {
    query.add(word);
    for (const synonym of SYNONYMS[word] ?? []) words(synonym).forEach((item) => query.add(item));
  }

  const indexed = tools.map((tool) => ({
    tool,
    name: new Set(words(tool.name)),
    all: new Set(words(`${tool.name} ${tool.description}`))
  }));
  const weights = new Map<string, number>();
  for (const word of query) {
    const count = indexed.filter((item) => item.all.has(word)).length;
    if (count) weights.set(word, Math.log(1 + tools.length / count));
  }

  return indexed
    .map(({ tool, name, all }) => {
      let score = 0;
      for (const [word, weight] of weights) {
        if (all.has(word)) score += name.has(word) ? weight * 2 : weight;
      }
      return { tool, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.tool);
}

/** Keeps the request small enough for local models. A limit of 0 sends every tool. */
export function selectTools(tools: AiToolDefinition[], text: string, limit: number): AiToolDefinition[] {
  if (limit <= 0 || tools.length <= limit) return tools;
  const always = tools.filter((tool) => ALWAYS.has(tool.name));
  const relevant = rankTools(tools, text).filter((tool) => !ALWAYS.has(tool.name));
  return [...always, ...relevant].slice(0, limit);
}
