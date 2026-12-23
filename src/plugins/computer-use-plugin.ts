import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AiProvider } from "../ai/types.js";
import { parseChord, pressChord, type WinDesktop } from "../computer/win-helper.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

/**
 * Seeing and using the desktop like a person: read the screen (OCR and the
 * window's controls), click, type, press keys, find files, and `computer.use`,
 * which works towards a goal step by step.
 */

interface OcrLine {
  text: string;
  x: number;
  y: number;
  x2: number;
  y2: number;
}

interface UiElement {
  i: number;
  type: string;
  name: string;
  value: string;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
}

export interface ScreenSnapshot {
  window: string;
  process: string;
  /** Text read from the screen, in screen coordinates. */
  lines: OcrLine[];
  elements: UiElement[];
  /** A smaller JPEG of the screen, for a vision model. */
  image?: { path: string; scale: number; x: number; y: number };
}

export interface ComputerUseOptions {
  desk: WinDesktop;
  ai: AiProvider;
  dataDir: string;
  /** True while an emergency stop is on: the loop stops at once. */
  stopped: () => boolean;
  onStep?: (step: { goal: string; step: number; action: Record<string, unknown>; note?: string }) => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function snapshot(desk: WinDesktop, dataDir: string, withImage = false): Promise<ScreenSnapshot> {
  const dir = path.resolve(dataDir, "screenshots");
  await fs.mkdir(dir, { recursive: true });
  const full = path.join(dir, "screen-ocr.jpg");
  const capture = await desk.call<{ x: number; y: number; scale: number }>("capture", { path: full, maxWidth: 8000, primary: true });
  const [ocr, ui, fg] = [
    await desk.call<{ lines: OcrLine[] }>("ocr", { path: full }, 30_000).catch(() => ({ lines: [] as OcrLine[] })),
    await desk.call<{ window: string; elements: UiElement[] }>("elements", { max: 80 }, 30_000).catch(() => ({ window: "", elements: [] as UiElement[] })),
    await desk.call<{ title: string; process: string }>("foreground").catch(() => ({ title: "", process: "" }))
  ];
  const lines = (ocr.lines ?? []).map((l) => ({ ...l, x: l.x + capture.x, x2: l.x2 + capture.x, y: l.y + capture.y, y2: l.y2 + capture.y }));
  let image: ScreenSnapshot["image"];
  if (withImage) {
    const small = path.join(dir, "screen-vision.jpg");
    const shot = await desk.call<{ x: number; y: number; scale: number }>("capture", { path: small, maxWidth: 1366, primary: true });
    image = { path: small, scale: shot.scale, x: shot.x, y: shot.y };
  }
  return { window: fg.title || ui.window, process: fg.process, lines, elements: ui.elements ?? [], image };
}

/** The screen text line best matching `text` (exact words first). */
export function findText(lines: OcrLine[], text: string, occurrence = 1): OcrLine | undefined {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return undefined;
  const exact = lines.filter((l) => l.text.toLowerCase() === wanted);
  const containing = lines.filter((l) => l.text.toLowerCase().includes(wanted));
  const list = exact.length ? exact : containing;
  return list[Math.max(0, occurrence - 1)];
}

function describeScreen(snap: ScreenSnapshot) {
  const lines = snap.lines.slice(0, 160).map((l, i) => `T${i}: "${l.text}"`).join("\n");
  const elements = snap.elements.slice(0, 80).map((e) => `E${e.i}: ${e.type} "${e.name}"${e.value ? ` = "${e.value}"` : ""}${e.enabled ? "" : " (disabled)"}`).join("\n");
  return `Active window: ${snap.window} (${snap.process})\n\nControls in the active window:\n${elements || "(none reported)"}\n\nText on screen:\n${lines || "(none read)"}`;
}

const ACTION_HELP = `Answer with ONE JSON object and nothing else:
{"thought": "short reason", "action": "...", ...}
Actions:
- {"action":"click","target":"T12"} or "E3" - click a text line or a control (preferred)
- {"action":"click","x":400,"y":300} - click a point in the screenshot image (only when nothing in the lists fits)
- {"action":"double_click","target":"T5"} / {"action":"right_click","target":"E2"}
- {"action":"type","text":"hello"} - type into the focused field
- {"action":"set_text","target":"E4","text":"hello"} - fill a control directly
- {"action":"keys","chord":"ctrl+l"} - press keys (enter, tab, esc, ctrl+s, alt+f4, win...)
- {"action":"scroll","notches":-5} - negative scrolls down
- {"action":"open","target":"notepad"} - start an app, or open a file, folder or https address
- {"action":"wait","ms":1500}
- {"action":"done","summary":"what was achieved, and what was found"}
- {"action":"fail","reason":"why it cannot be done"}
Rules: never type passwords, card numbers or other secrets; stop with "fail" at sign-in, payment, purchase or delete confirmations and let the user do them. Do not close windows with unsaved work.`;

function parseAction(text: string): Record<string, any> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function openTarget(target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform !== "win32") return reject(new Error("Opening apps here needs Windows"));
    // start "" "<target>" opens apps on the PATH, files, folders and web addresses.
    execFile("cmd.exe", ["/d", "/c", "start", "", target], { windowsHide: true, timeout: 10_000 }, (error) => (error ? reject(error) : resolve()));
  });
}

/** Works towards a goal: look, decide one action, do it, look again. */
export async function computerUse(goal: string, maxSteps: number, options: ComputerUseOptions) {
  const { desk, ai } = options;
  const history: string[] = [];
  const vision = Boolean(ai.vision);
  for (let step = 1; step <= maxSteps; step++) {
    if (options.stopped()) return { ok: false, steps: step - 1, result: "Stopped by the emergency stop.", history };
    const snap = await snapshot(desk, options.dataDir, vision);
    const prompt = `You control a Windows PC to reach this goal for the user:\n"${goal}"\n\nSteps so far:\n${history.join("\n") || "(none)"}\n\n${describeScreen(snap)}\n\n${ACTION_HELP}${vision ? "\nThe screenshot shows the primary screen." : ""}`;
    const response = vision && snap.image
      ? await ai.vision!(prompt, [{ mimeType: "image/jpeg", base64: (await fs.readFile(snap.image.path)).toString("base64") }])
      : await ai.chat({ messages: [{ role: "user", content: prompt }] });
    const action = parseAction(response.content);
    if (!action) {
      history.push(`${step}. (answer was not an action)`);
      continue;
    }
    options.onStep?.({ goal, step, action, note: action.thought });
    const kind = String(action.action ?? "");
    if (kind === "done") return { ok: true, steps: step, result: String(action.summary ?? "Done."), history };
    if (kind === "fail") return { ok: false, steps: step, result: String(action.reason ?? "Could not do it."), history };

    let outcome = "ok";
    try {
      const point = (): { x: number; y: number } => {
        const target = String(action.target ?? "");
        if (/^T\d+$/.test(target)) {
          const line = snap.lines[Number(target.slice(1))];
          if (!line) throw new Error(`No text ${target}`);
          return { x: Math.round((line.x + line.x2) / 2), y: Math.round((line.y + line.y2) / 2) };
        }
        if (/^E\d+$/.test(target)) {
          const el = snap.elements.find((e) => e.i === Number(target.slice(1)));
          if (!el) throw new Error(`No control ${target}`);
          return { x: el.x, y: el.y };
        }
        if (Number.isFinite(action.x) && Number.isFinite(action.y) && snap.image) {
          return { x: Math.round(action.x / snap.image.scale + snap.image.x), y: Math.round(action.y / snap.image.scale + snap.image.y) };
        }
        throw new Error("No target to click");
      };
      switch (kind) {
        case "click":
        case "double_click":
        case "right_click": {
          const target = String(action.target ?? "");
          if (kind === "click" && /^E\d+$/.test(target)) {
            await desk.call("invoke", { index: Number(target.slice(1)) });
          } else {
            const p = point();
            await desk.call("click", { x: p.x, y: p.y, button: kind === "right_click" ? "right" : "left", count: kind === "double_click" ? 2 : 1 });
          }
          break;
        }
        case "type":
          await desk.call("type", { text: String(action.text ?? "") });
          break;
        case "set_text":
          await desk.call("invoke", { index: Number(String(action.target ?? "").slice(1)), text: String(action.text ?? "") });
          break;
        case "keys":
          await pressChord(desk, String(action.chord ?? ""), 50);
          break;
        case "scroll":
          await desk.call("scroll", { notches: Math.max(-30, Math.min(30, Number(action.notches) || -3)) });
          break;
        case "open":
          await openTarget(String(action.target ?? ""));
          await sleep(1500);
          break;
        case "wait":
          await sleep(Math.min(Number(action.ms) || 1000, 10_000));
          break;
        default:
          outcome = `unknown action ${kind}`;
      }
    } catch (error) {
      outcome = `failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    history.push(`${step}. ${JSON.stringify({ ...action, thought: undefined })} -> ${outcome}`);
    await sleep(700);
  }
  return { ok: false, steps: maxSteps, result: "Ran out of steps before finishing.", history };
}

// ------------------------------------------------------------ finding files

/** Files by name through the Windows Search index (fast), or a bounded walk of the user's folders. */
export async function findFiles(query: string, limit = 25): Promise<Array<{ path: string; size: number; modified: string }>> {
  const words = query.replace(/['"%;]/g, " ").split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return [];
  if (process.platform === "win32") {
    const where = words.map((w) => `System.FileName LIKE '%${w.replace(/[^\p{L}\p{N}._-]/gu, "")}%'`).join(" AND ");
    const sql = `SELECT TOP ${Math.min(limit, 200)} System.ItemPathDisplay, System.Size, System.DateModified FROM SystemIndex WHERE ${where} ORDER BY System.DateModified DESC`;
    const script = `$c=New-Object -ComObject ADODB.Connection; $c.Open("Provider=Search.CollatorDSO;Extended Properties='Application=Windows';"); $r=$c.Execute($env:JARVIS_SQL); $o=@(); while(-not $r.EOF){ $o+=@{path=[string]$r.Fields.Item(0).Value; size=[int64]$r.Fields.Item(1).Value; modified=[string]$r.Fields.Item(2).Value}; $r.MoveNext() }; $o | ConvertTo-Json -Compress -Depth 3`;
    const out = await new Promise<string>((resolve) =>
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 20_000, env: { ...process.env, JARVIS_SQL: sql }, maxBuffer: 4 << 20 }, (error, stdout) => resolve(error ? "" : String(stdout)))
    );
    try {
      const parsed = JSON.parse(out.trim() || "[]");
      const list = Array.isArray(parsed) ? parsed : [parsed];
      if (list.length) return list.filter((f) => f?.path);
    } catch {
      // Fall through to a walk.
    }
  }
  const home = process.env.USERPROFILE ?? process.env.HOME ?? ".";
  const found: Array<{ path: string; size: number; modified: string }> = [];
  const lower = words.map((w) => w.toLowerCase());
  const started = Date.now();
  const walk = async (dir: string, depth: number) => {
    if (found.length >= limit || depth > 6 || Date.now() - started > 15_000) return;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit) return;
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "AppData") continue;
      const full = path.join(dir, entry.name);
      if (lower.every((w) => entry.name.toLowerCase().includes(w))) {
        const stat = await fs.stat(full).catch(() => null);
        if (stat) found.push({ path: full, size: stat.size, modified: stat.mtime.toISOString() });
      }
      if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(full, depth + 1);
    }
  };
  await walk(home, 0);
  return found;
}

// ------------------------------------------------------------ the plugin

export function createComputerUsePlugin(options: ComputerUseOptions): JarvisPlugin {
  const { desk } = options;
  return {
    id: "computer-use",
    name: "Computer Use",
    version: "0.1.0",
    description: "Reads the screen (text and controls), clicks, types and presses keys on Windows, finds files, and works through multi-step tasks on the PC.",
    tools: [
      defineTool({
        name: "computer.screen.read",
        description: "Read what is on the screen now: the active window, its buttons and fields, and all visible text. Add a question to have the screen looked at by the vision model too.",
        capability: "computer.screenshot",
        input: z.object({ question: z.string().max(500).optional() }),
        async execute({ question }) {
          const snap = await snapshot(desk, options.dataDir, Boolean(question && options.ai.vision));
          let answer: string | undefined;
          if (question && options.ai.vision && snap.image) {
            const image = (await fs.readFile(snap.image.path)).toString("base64");
            answer = (await options.ai.vision(`${question}\n\nText read from the screen:\n${snap.lines.map((l) => l.text).join("\n").slice(0, 6000)}`, [{ mimeType: "image/jpeg", base64: image }])).content;
          }
          return {
            window: snap.window,
            app: snap.process,
            answer,
            controls: snap.elements.slice(0, 60).map((e) => ({ id: `E${e.i}`, type: e.type, name: e.name, value: e.value || undefined })),
            text: snap.lines.map((l) => l.text).join("\n").slice(0, 12_000)
          };
        }
      }),
      defineTool({
        name: "computer.screen.click_text",
        description: "Click words visible on the screen, found by reading the screen (such as a button labelled Save).",
        capability: "computer.input",
        input: z.object({ text: z.string().min(1).max(200), button: z.enum(["left", "right"]).default("left"), double: z.boolean().default(false), occurrence: z.number().int().min(1).max(20).default(1) }),
        async execute({ text, button, double, occurrence }) {
          const snap = await snapshot(desk, options.dataDir);
          const line = findText(snap.lines, text, occurrence);
          if (!line) return { ok: false, error: `"${text}" is not on the screen`, seen: snap.lines.slice(0, 40).map((l) => l.text) };
          const x = Math.round((line.x + line.x2) / 2);
          const y = Math.round((line.y + line.y2) / 2);
          await desk.call("click", { x, y, button, count: double ? 2 : 1 });
          return { ok: true, clicked: line.text, x, y };
        }
      }),
      defineTool({
        name: "computer.ui.press",
        description: "Press a button, link or menu item in the active window by its name (from computer.screen.read controls), or fill a field with text.",
        capability: "computer.input",
        input: z.object({ name: z.string().min(1).max(200), text: z.string().max(5000).optional() }),
        async execute({ name, text }) {
          const ui = await desk.call<{ elements: UiElement[] }>("elements", { max: 200 }, 30_000);
          const wanted = name.toLowerCase();
          const element = ui.elements.find((e) => e.name.toLowerCase() === wanted) ?? ui.elements.find((e) => e.name.toLowerCase().includes(wanted));
          if (!element) return { ok: false, error: `No control called "${name}"`, controls: ui.elements.slice(0, 50).map((e) => `${e.type}: ${e.name}`) };
          const result = await desk.call("invoke", { index: element.i, ...(text !== undefined ? { text } : {}) });
          return { ok: true, control: `${element.type}: ${element.name}`, ...result };
        }
      }),
      defineTool({
        name: "computer.click",
        description: "Click at a point on the screen (screen pixels).",
        capability: "computer.input",
        input: z.object({ x: z.number().int(), y: z.number().int(), button: z.enum(["left", "right", "middle"]).default("left"), count: z.number().int().min(1).max(3).default(1) }),
        async execute(value) {
          await desk.call("click", value);
          return { ok: true };
        }
      }),
      defineTool({
        name: "computer.type_text",
        description: "Type text into whatever has the keyboard focus, as if typed on the keyboard.",
        capability: "computer.keyboard",
        input: z.object({ text: z.string().max(20_000) }),
        async execute({ text }) {
          await desk.call("type", { text }, 120_000);
          return { ok: true, typed: text.length };
        }
      }),
      defineTool({
        name: "computer.press_keys",
        description: 'Press a key or chord as hardware keys (works in games too), such as "enter", "ctrl+s", "lalt+n". Optionally hold it for holdMs.',
        capability: "computer.keyboard",
        input: z.object({ chord: z.string().min(1).max(60), holdMs: z.number().int().min(20).max(10_000).default(60), times: z.number().int().min(1).max(20).default(1) }),
        async execute({ chord, holdMs, times }) {
          parseChord(chord);
          for (let i = 0; i < times; i++) await pressChord(desk, chord, holdMs);
          return { ok: true, chord, times };
        }
      }),
      defineTool({
        name: "computer.find_files",
        description: "Find files and folders anywhere on this PC by name (uses the Windows Search index). Returns paths, sizes and dates; does not read them.",
        capability: "files.find",
        input: z.object({ query: z.string().min(1).max(200), limit: z.number().int().min(1).max(200).default(25) }),
        async execute({ query, limit }) {
          return { files: await findFiles(query, limit) };
        }
      }),
      defineTool({
        name: "computer.open",
        description: "Open an app, a file or folder with its usual app, or a web address in the default browser.",
        capability: "computer.open_app",
        input: z.object({ target: z.string().min(1).max(500) }),
        async execute({ target }) {
          await openTarget(target);
          return { ok: true, opened: target };
        }
      }),
      defineTool({
        name: "computer.use",
        description: "Do a task on the PC by looking at the screen and clicking and typing, step by step, like a person (for example: 'open Notepad and write a shopping list', 'find the Bluetooth setting and turn it on'). Use for anything with no dedicated tool.",
        capability: "computer.control",
        input: z.object({ goal: z.string().min(3).max(1000), maxSteps: z.number().int().min(1).max(40).default(15) }),
        async execute({ goal, maxSteps }) {
          return computerUse(goal, maxSteps, options);
        }
      })
    ]
  };
}
