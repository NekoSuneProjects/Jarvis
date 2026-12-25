// What Jarvis says when the app starts: a "welcome home" line, or once each morning a short
// briefing with the time, top headlines and the weather. Written to be spoken: no symbols.

export const DEFAULT_WELCOME =
  "Welcome home, {address}. Our services are going to be running optimally soon. Please go and get yourself a cuppa tea while we begin setting up.";

export const DEFAULT_AFTERNOON =
  "Good afternoon, {address}. Welcome back. I'm bringing everything online now, so put the kettle on and I'll be ready before it boils.";

export const DEFAULT_NIGHT =
  "Burning the midnight oil, {address}? Welcome home. Systems are coming online now. Just don't stay up too late on my account.";

export type GreetingKind = "welcome" | "afternoon" | "night";

/** Which everyday greeting fits the hour: afternoon from 12 to 6, late night from 10 until 5, welcome home otherwise. */
export function greetingKind(date: Date): GreetingKind {
  const hour = date.getHours();
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 22 || hour < 5) return "night";
  return "welcome";
}

export interface MorningWeather {
  place: string;
  conditions: string | null;
  temperature: number | null;
  high?: number | null;
  low?: number | null;
  rainChance?: number | null;
  fahrenheit?: boolean;
}

export interface MorningInput {
  address: string;
  topic: string;
  headlines: { source: string; title: string }[];
  weather?: MorningWeather | null;
  now: Date;
}

/** Puts the owner's name in a line, or drops it cleanly when there is none ("Welcome home."). */
export function withAddress(template: string, address: string): string {
  const name = address.trim();
  const text = name ? template.replaceAll("{address}", name) : template.replace(/,?\s*\{address\}/g, "");
  return text.replace(/\s+/g, " ").trim();
}

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty"];
const words = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ""}`);

/** "seven o'clock", "seven oh five", "seven twenty-five" — so every voice says the time the same way. */
export function spokenTime(date: Date): string {
  const hour = date.getHours() % 12 || 12;
  const minute = date.getMinutes();
  const part = date.getHours() < 12 ? "in the morning" : date.getHours() < 18 ? "in the afternoon" : "in the evening";
  const said = minute === 0 ? `${words(hour)} o'clock` : minute < 10 ? `${words(hour)} oh ${words(minute)}` : `${words(hour)} ${words(minute)}`;
  return `${said} ${part}`;
}

const clean = (title: string) => title.replace(/\s+[-|–]\s+[^-|–]+$/, "").replace(/[.!?]*$/, "").trim();
const degrees = (value: number | null | undefined) => (value == null ? null : `${Math.round(value)} degrees`);

export function morningText(input: MorningInput): string {
  const parts = [withAddress("Good morning, {address}.", input.address)];
  const topic = input.topic === "general" ? "top" : input.topic.toLowerCase();
  if (input.headlines.length) {
    parts.push(`We have some headlines for your daily review, under ${topic} top headlines.`);
    for (const story of input.headlines) parts.push(`From ${story.source}: ${clean(story.title)}.`);
  } else {
    parts.push(`I couldn't reach the ${topic} headlines this morning, so I'll try again later.`);
  }
  const w = input.weather;
  if (w) {
    const now = [w.conditions?.toLowerCase(), degrees(w.temperature)].filter(Boolean).join(", ");
    const where = /^home$/i.test(w.place.trim()) ? "at home" : `in ${w.place}`;
    let line = `The weather ${where} is ${now || "unknown right now"}`;
    const high = degrees(w.high);
    const low = degrees(w.low);
    if (high && low) line += `, with a high of ${high} and a low of ${low}`;
    if (w.rainChance != null) line += `, and a ${Math.round(w.rainChance)} percent chance of rain`;
    parts.push(`${line}.`);
  }
  parts.push(`Also, it's ${spokenTime(input.now)}, and I hope you have a good day.`);
  return parts.join(" ");
}

/** Morning is from `from` o'clock until `to` o'clock, local time. */
export const isMorning = (date: Date, from = 5, to = 12) => date.getHours() >= from && date.getHours() < to;

export const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** "A new version of Jarvis, 2.0.3, is ready. ..." when GitHub has one; empty otherwise. */
export function updateLine(status: { available?: boolean; latest?: string | null } | null | undefined): string {
  if (!status?.available || !status.latest) return "";
  const spoken = status.latest.replace(/^v/i, "").split(".").join(" point ");
  return `By the way, a new version of Jarvis, ${spoken}, is ready. Press the update button at the top when you have a moment.`;
}
