import { existsSync, readFileSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/**
 * The core's own settings (.env) for the app's settings editor: every setting
 * with its value, default, choices and the help from .env.example, and saving
 * changes back to the .env the core started with (they apply after a restart).
 */

export interface CoreSetting {
  key: string;
  value: string;
  default: string;
  /** Set in the .env file (not only the default). */
  inFile: boolean;
  secret: boolean;
  kind: "text" | "number" | "switch" | "choice" | "json";
  choices?: string[];
  help?: string;
}

const SECRET = /(_KEY|_TOKEN|_SECRET|PASSWORD|_PASS|NPSSO|CREDENTIAL)$/;

const GROUPS: [RegExp, string][] = [
  [/^(JARVIS_|TLS_|AGENT_)/, "Core"],
  [/^AI_/, "AI"],
  [/^(VOICE_|TTS_|STT_|WAKE_|PIPER_|WHISPER_|CUSTOM_TTS)/, "Voice"],
  [/^(SEARCH_|SEARXNG_|OMNIROUTE_|BROWSER_|NEWS_)/, "Search and web"],
  [/^(HOME_ASSISTANT|MQTT_|HUE_)/, "Smart home"],
  [/^(SPOTIFY_|MEDIA_|JELLYFIN_|PLEX_|KODI_|YOUTUBE_)/, "Media"],
  [/^(OBS_|OAUTH_|TWITCH_|KICK_|DISCORD_)/, "Streaming and accounts"],
  [/^(GOOGLE_|GITHUB_|MAIL_|SMTP_|IMAP_)/, "Accounts"],
  [/^(MONITOR_|HARDWARE_|NOTIFY_|QUIET_)/, "Monitoring"],
  [/^(MAPS_|WEATHER_|WORLD_)/, "Maps and weather"]
];

export const groupOf = (key: string) => GROUPS.find(([re]) => re.test(key))?.[1] ?? "Other";

/** The comment lines just above each key in .env.example. */
export function parseHelp(example: string): Map<string, string> {
  const help = new Map<string, string>();
  let comments: string[] = [];
  for (const raw of example.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) comments = [];
    else if (line.startsWith("#")) comments.push(line.replace(/^#\s?/, ""));
    else {
      const key = line.match(/^([A-Z0-9_]+)=/)?.[1];
      if (key && comments.length) help.set(key, comments.join(" "));
      comments = [];
    }
  }
  return help;
}

/** KEY=value lines of a .env file (quotes removed). */
export function parseEnv(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if (/^(['"`]).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "");
    values.set(m[1], value);
  }
  return values;
}

const quote = (value: string) => {
  if (value === "" || /^[^\s#'"`]+$/.test(value)) return value;
  return value.includes("'") ? `"${value.replace(/"/g, '\\"')}"` : `'${value}'`;
};

/** The .env text with keys changed (null removes the line, so the default applies). */
export function updateEnv(text: string, changes: Record<string, string | null>): string {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text ? text.split(/\r?\n/) : [];
  const left = new Map(Object.entries(changes));
  const out: string[] = [];
  for (const line of lines) {
    const key = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=/)?.[1];
    if (key && left.has(key)) {
      const value = left.get(key);
      left.delete(key);
      if (value !== null && value !== undefined) out.push(`${key}=${quote(value)}`);
      continue;
    }
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  for (const [key, value] of left) if (value !== null && value !== undefined) out.push(`${key}=${quote(value)}`);
  return out.join(nl) + nl;
}

function describe(field: z.ZodTypeAny): { kind: CoreSetting["kind"]; choices?: string[]; fallback: string } {
  const result = field.safeParse(undefined);
  const fallback = result.success && result.data !== undefined ? String(typeof result.data === "object" ? JSON.stringify(result.data) : result.data) : "";
  let inner: any = field;
  for (let i = 0; i < 6 && inner?._def; i++) {
    if (inner instanceof z.ZodEnum) return { kind: "choice", choices: [...inner.options], fallback };
    if (inner instanceof z.ZodNumber) return { kind: "number", fallback };
    inner = inner._def.innerType ?? inner._def.schema ?? inner._def.type;
  }
  return { kind: fallback === "true" || fallback === "false" ? "switch" : /^[[{]/.test(fallback) ? "json" : "text", fallback };
}

export class CoreSettings {
  readonly file: string;
  private readonly example: string;
  private changedAt?: string;
  /** What this class last wrote, so its own saves are not taken for outside edits. */
  private written?: string;

  constructor(
    private readonly schema: z.AnyZodObject,
    options: { file?: string; example?: string } = {}
  ) {
    this.file = options.file ?? path.resolve(process.cwd(), ".env");
    this.example = options.example ?? fileURLToPath(new URL("../../.env.example", import.meta.url));
  }

  private read(file: string) {
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  }

  /**
   * Calls onChange whenever the .env changes, also when it is edited outside the
   * app (Notepad, an update), so the settings page can reload. Returns a stop function.
   */
  watch(onChange: (change: { outside: boolean; changedAt: string }) => void): () => void {
    let last = this.read(this.file);
    const listener = () => {
      const now = this.read(this.file);
      if (now === last) return;
      last = now;
      const outside = now !== this.written;
      this.changedAt = new Date().toISOString();
      onChange({ outside, changedAt: this.changedAt });
    };
    watchFile(this.file, { interval: 1500 }, listener);
    return () => unwatchFile(this.file, listener);
  }

  list(): { file: string; restartNeeded: boolean; changedAt?: string; groups: { title: string; settings: CoreSetting[] }[] } {
    const inFile = parseEnv(this.read(this.file));
    const help = parseHelp(this.read(this.example));
    const groups = new Map<string, CoreSetting[]>();
    for (const [key, field] of Object.entries(this.schema.shape as Record<string, z.ZodTypeAny>)) {
      const { kind, choices, fallback } = describe(field);
      const secret = SECRET.test(key);
      const current = inFile.get(key) ?? process.env[key] ?? fallback;
      const setting: CoreSetting = { key, value: secret ? "" : current, default: secret ? "" : fallback, inFile: inFile.has(key) && (inFile.get(key) ?? "") !== "", secret, kind, choices, help: help.get(key) };
      const group = groupOf(key);
      groups.set(group, [...(groups.get(group) ?? []), setting]);
    }
    const order = [...GROUPS.map(([, title]) => title), "Other"];
    return {
      file: this.file,
      restartNeeded: Boolean(this.changedAt),
      changedAt: this.changedAt,
      groups: [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([title, settings]) => ({ title, settings }))
    };
  }

  /** Checks and saves changes. A null value removes the setting so its default applies. */
  save(changes: Record<string, unknown>): { saved: string[] } {
    const shape = this.schema.shape as Record<string, z.ZodTypeAny>;
    const clean: Record<string, string | null> = {};
    const errors: string[] = [];
    for (const [key, raw] of Object.entries(changes)) {
      if (!(key in shape)) {
        errors.push(`${key} is not a Jarvis setting`);
        continue;
      }
      if (raw === null) {
        clean[key] = null;
        continue;
      }
      const value = String(raw);
      if (/[\r\n]/.test(value)) {
        errors.push(`${key} cannot have line breaks`);
        continue;
      }
      const check = shape[key].safeParse(value);
      if (!check.success) {
        errors.push(`${key}: ${check.error.issues[0]?.message ?? "not allowed"}`);
        continue;
      }
      clean[key] = value;
    }
    if (errors.length) throw new Error(errors.join("; "));
    if (!Object.keys(clean).length) return { saved: [] };
    this.written = updateEnv(this.read(this.file), clean);
    writeFileSync(this.file, this.written, "utf8");
    this.changedAt = new Date().toISOString();
    return { saved: Object.keys(clean) };
  }
}
