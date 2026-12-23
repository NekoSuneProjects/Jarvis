/**
 * Turns a reply written for the screen into something good to hear: no
 * markdown, no links, and long lists cut down ("...and 31 more. The full list
 * is on screen."), so a reply like a 60-name friends list is still spoken.
 */
export function spokenText(text: string, options: { maxItems?: number; maxChars?: number } = {}): string {
  const maxItems = options.maxItems ?? 6;
  const maxChars = options.maxChars ?? 600;
  const lines = text
    .replace(/```[\s\S]*?```/g, " (code on screen) ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .split(/\r?\n/);
  const out: string[] = [];
  let items: string[] = [];
  let skipped = 0;
  const flush = () => {
    if (items.length) out.push(items.join(", ") + (skipped ? `, and ${skipped} more.` : "."));
    items = [];
    skipped = 0;
  };
  for (const raw of lines) {
    const line = raw
      .replace(/^\s{0,3}#{1,6}\s*/, "")
      .replace(/(\*\*|__|\*|_|`|~~)/g, "")
      .replace(/^\s*>\s?/, "")
      .replace(/\|/g, ", ")
      .trim();
    if (!line || /^[-=*_]{3,}$/.test(line)) continue;
    const item = /^(?:[-*+•]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      if (items.length < maxItems) items.push(item[1].replace(/[.;,]+$/, ""));
      else skipped++;
      continue;
    }
    flush();
    out.push(line);
  }
  flush();
  let speech = out.join(" ").replace(/\s+/g, " ").trim();
  const cut = speech.length > maxChars;
  if (cut) {
    const slice = speech.slice(0, maxChars);
    const end = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("? "), slice.lastIndexOf("! "));
    speech = slice.slice(0, end > maxChars / 3 ? end + 1 : maxChars).trim();
  }
  const lists = lines.filter((l) => /^\s*(?:[-*+•]|\d+[.)])\s+/.test(l)).length;
  if (cut || lists > maxItems) speech += " The full answer is on screen.";
  return speech;
}

/** Whether a reply asks the person something, so the microphone should stay open for the answer. */
export function asksQuestion(text: string): boolean {
  // Links often hold a "?" of their own; they are not questions.
  const plain = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "").trim();
  const tail = plain.split(/(?<=[.!?])\s+/).slice(-3).join(" ");
  if (/\?/.test(tail)) return true;
  return /\b(would you like|do you want|shall i|should i|which (one|topic|kind)|what (topic|kind|sort)|let me know|tell me (which|what|more))\b/i.test(tail);
}
