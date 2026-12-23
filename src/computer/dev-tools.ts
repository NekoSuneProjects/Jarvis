import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { AiProvider } from "../ai/types.js";

/**
 * Working on code: find projects, read and search them, edit files, build and
 * test with the project's own tools, read the errors, and fix them in rounds
 * (build, read the errors and the code around them, edit, build again).
 * Everything stays inside the configured project folders, and every file is
 * backed up before Jarvis changes it.
 */

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "bin", "obj", "target", ".dart_tool", ".next", ".venv", "venv", "__pycache__", ".gradle", ".idea", "coverage", ".turbo", ".cache"]);

export interface BuildError {
  file: string;
  line: number;
  column?: number;
  severity: "error" | "warning";
  code?: string;
  message: string;
}

/** Errors from compiler and test output: TypeScript, C#, gcc/clang, Go, Rust, Dart/Flutter, ESLint, Python. */
export function parseErrors(output: string, cwd = ""): BuildError[] {
  const errors: BuildError[] = [];
  const seen = new Set<string>();
  const add = (e: BuildError) => {
    const file = e.file.trim().replace(/^\.[\\/]/, "");
    const key = `${file}:${e.line}:${e.message}`;
    if (seen.has(key) || !file || /^(node:|internal\/)/.test(file)) return;
    seen.add(key);
    errors.push({ ...e, file: cwd && !path.isAbsolute(file) ? path.join(cwd, file) : file });
  };
  const text = output.replace(/\x1b\[[0-9;]*m/g, "");
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpMatchArray | null;
    // src/a.ts(3,5): error TS2322: msg   |   Foo.cs(10,4): error CS1002: msg [proj]
    if ((m = line.match(/^\s*(.+?)\((\d+),(\d+)\):\s*(error|warning)\s+([A-Z]+\d+)?:?\s*(.+?)(\s+\[.+\])?$/))) {
      add({ file: m[1], line: +m[2], column: +m[3], severity: m[4] as "error", code: m[5], message: m[6] });
      continue;
    }
    // Flutter analyze:   error - msg - lib/x.dart:3:5 - code
    if ((m = line.match(/^\s*(error|warning|info)\s+[-•]\s+(.+?)\s+[-•]\s+(.+?):(\d+):(\d+)\s+[-•]\s+(\S+)/))) {
      if (m[1] !== "info") add({ file: m[3], line: +m[4], column: +m[5], severity: m[1] as "error", code: m[6], message: m[2] });
      continue;
    }
    // Rust: error[E0308]: msg  then  --> src/main.rs:4:5
    if ((m = line.match(/^(error|warning)(\[(\w+)\])?:\s*(.+)$/))) {
      const where = lines.slice(i + 1, i + 4).map((l) => l.match(/^\s*-->\s*(.+?):(\d+):(\d+)/)).find(Boolean);
      if (where) add({ file: where[1], line: +where[2], column: +where[3], severity: m[1] as "error", code: m[3], message: m[4] });
      continue;
    }
    // gcc, clang, go, tsc --pretty false, dart:  file:line:col: error: msg   or  file:line:col: msg
    if ((m = line.match(/^\s*([A-Za-z]:[\\/][^:]+|[^\s:][^:]*\.\w+):(\d+):(\d+):?\s*(fatal error|error|warning)?:?\s*(.+)$/))) {
      if (m[4] || /\.(go|ts|tsx|js|py|dart|c|cc|cpp|h|hpp|rs|java|kt|swift)$/.test(m[1])) {
        add({ file: m[1], line: +m[2], column: +m[3], severity: m[4] === "warning" ? "warning" : "error", message: m[5] });
      }
      continue;
    }
    // Python:   File "app.py", line 12, in <module>  ... then the error on a later line
    if ((m = line.match(/^\s*File "(.+?)", line (\d+)/))) {
      const tail = lines.slice(i + 1, i + 6).find((l) => /^\w*(Error|Exception)\b/.test(l.trim()));
      if (tail) add({ file: m[1], line: +m[2], severity: "error", message: tail.trim() });
    }
  }
  // Errors first; Python tracebacks name the failing frame last.
  return errors.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1));
}

export type DevTask = "build" | "test" | "lint" | "check" | "run" | "install";

/** The project's kind and the command for each task, from the files it has. */
export function detectProject(dir: string): { kind: string; commands: Partial<Record<DevTask, string>> } {
  const has = (name: string) => existsSync(path.join(dir, name));
  if (has("package.json")) {
    let scripts: Record<string, string> = {};
    try {
      scripts = JSON.parse(require_text(path.join(dir, "package.json"))).scripts ?? {};
    } catch {
      // No scripts.
    }
    const pm = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") ? "bun" : "npm";
    const runScript = (s: string) => (pm === "npm" ? `npm run ${s}` : `${pm} ${s}`);
    const commands: Partial<Record<DevTask, string>> = { install: `${pm} install` };
    if (scripts.build) commands.build = runScript("build");
    if (scripts.test) commands.test = pm === "npm" ? "npm test" : `${pm} test`;
    if (scripts.lint) commands.lint = runScript("lint");
    if (scripts.typecheck) commands.check = runScript("typecheck");
    else if (has("tsconfig.json")) commands.check = "npx tsc --noEmit -p .";
    if (!commands.build && commands.check) commands.build = commands.check;
    if (scripts.dev || scripts.start) commands.run = runScript(scripts.dev ? "dev" : "start");
    return { kind: has("tsconfig.json") ? "TypeScript" : "Node.js", commands };
  }
  if (has("pubspec.yaml")) {
    const flutter = require_text(path.join(dir, "pubspec.yaml")).includes("flutter:");
    const tool = flutter ? "flutter" : "dart";
    return { kind: flutter ? "Flutter" : "Dart", commands: { install: `${tool} pub get`, check: `${tool} analyze`, lint: `${tool} analyze`, test: `${tool} test`, build: flutter ? (process.platform === "win32" ? "flutter build windows" : "flutter build linux") : "dart compile exe bin/main.dart", run: `${tool} run` } };
  }
  const entries = safeList(dir);
  if (entries.some((e) => /\.(sln|csproj|fsproj)$/i.test(e))) return { kind: ".NET", commands: { install: "dotnet restore", build: "dotnet build --nologo", check: "dotnet build --nologo", test: "dotnet test --nologo", run: "dotnet run" } };
  if (has("Cargo.toml")) return { kind: "Rust", commands: { build: "cargo build", check: "cargo check", test: "cargo test", lint: "cargo clippy", run: "cargo run" } };
  if (has("go.mod")) return { kind: "Go", commands: { build: "go build ./...", check: "go vet ./...", test: "go test ./...", run: "go run ." } };
  if (has("pyproject.toml") || has("requirements.txt") || has("setup.py")) {
    return { kind: "Python", commands: { install: has("requirements.txt") ? "python -m pip install -r requirements.txt" : "python -m pip install -e .", check: "python -m compileall -q .", build: "python -m compileall -q .", test: "python -m pytest -q", lint: "python -m ruff check ." } };
  }
  if (has("CMakeLists.txt")) return { kind: "C/C++ (CMake)", commands: { build: "cmake -S . -B build && cmake --build build", test: "ctest --test-dir build" } };
  if (has("Makefile")) return { kind: "Make", commands: { build: "make", test: "make test" } };
  return { kind: "unknown", commands: {} };
}

function require_text(file: string): string {
  return readFileSync(file, "utf8");
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export interface RunResult {
  command: string;
  exitCode: number | null;
  ok: boolean;
  seconds: number;
  output: string;
  errors: BuildError[];
  timedOut: boolean;
}

export function runCommand(command: string, cwd: string, timeoutMs = 600_000, stopped?: () => boolean): Promise<RunResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" } });
    let output = "";
    const keep = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 400_000) output = output.slice(-300_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    let timedOut = false;
    const kill = () => {
      if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else child.kill("SIGTERM");
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const watch = setInterval(() => stopped?.() && kill(), 500);
    child.on("close", (code) => {
      clearTimeout(timer);
      clearInterval(watch);
      resolve({ command, exitCode: code, ok: code === 0 && !timedOut, seconds: Math.round((Date.now() - started) / 100) / 10, output: output.slice(-20_000), errors: parseErrors(output, cwd).slice(0, 60), timedOut });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      clearInterval(watch);
      resolve({ command, exitCode: null, ok: false, seconds: 0, output: error.message, errors: [], timedOut: false });
    });
  });
}

export class DevWorkspace {
  constructor(
    private readonly roots: string[],
    private readonly backupDir: string,
    private readonly ai: AiProvider,
    private readonly stopped: () => boolean
  ) {}

  get configured() {
    return this.roots.length > 0;
  }

  /** A path inside one of the project folders, or an error. Links cannot lead outside. */
  resolve(target: string): string {
    if (!this.roots.length) throw new Error("No project folders are set. Add DEV_PROJECT_ROOTS to .env (for example D:\\DEV).");
    const candidates = path.isAbsolute(target) ? [path.resolve(target)] : this.roots.map((r) => path.resolve(r, target));
    for (const candidate of candidates) {
      let real = candidate;
      try {
        real = realpathSync(candidate);
      } catch {
        // A new file: check its folder instead.
        try {
          real = path.join(realpathSync(path.dirname(candidate)), path.basename(candidate));
        } catch {
          continue;
        }
      }
      for (const root of this.roots) {
        const base = realpathSync(path.resolve(root));
        const rel = path.relative(base, real);
        if (!rel.startsWith("..") && !path.isAbsolute(rel)) return real;
      }
    }
    throw new Error(`${target} is not inside the project folders (${this.roots.join(", ")})`);
  }

  async projects(): Promise<Array<{ name: string; path: string; kind: string; tasks: string[] }>> {
    const markers = /^(package\.json|pubspec\.yaml|Cargo\.toml|go\.mod|pyproject\.toml|requirements\.txt|CMakeLists\.txt|.+\.(sln|csproj))$/i;
    const found: Array<{ name: string; path: string; kind: string; tasks: string[] }> = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 3 || found.length > 300) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      if (entries.some((e) => e.isFile() && markers.test(e.name))) {
        const info = detectProject(dir);
        found.push({ name: path.basename(dir), path: dir, kind: info.kind, tasks: Object.keys(info.commands) });
        if (depth > 0) return;
      }
      for (const entry of entries) if (entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) await walk(path.join(dir, entry.name), depth + 1);
    };
    for (const root of this.roots) await walk(path.resolve(root), 0);
    return found;
  }

  async tree(target: string, depth = 3, limit = 400) {
    const dir = this.resolve(target);
    const lines: string[] = [];
    const walk = async (current: string, level: number) => {
      if (level > depth || lines.length >= limit) return;
      const entries = (await fs.readdir(current, { withFileTypes: true }).catch(() => [])).sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (lines.length >= limit) return;
        if (SKIP_DIRS.has(entry.name)) continue;
        lines.push(`${"  ".repeat(level)}${entry.name}${entry.isDirectory() ? "/" : ""}`);
        if (entry.isDirectory() && !entry.isSymbolicLink()) await walk(path.join(current, entry.name), level + 1);
      }
    };
    await walk(dir, 0);
    return { path: dir, tree: lines.join("\n"), truncated: lines.length >= limit };
  }

  async read(target: string, fromLine = 1, toLine?: number) {
    const file = this.resolve(target);
    const text = await fs.readFile(file, "utf8");
    const all = text.split(/\r?\n/);
    const end = Math.min(all.length, toLine ?? fromLine + 399);
    return { path: file, lines: all.length, from: fromLine, to: end, text: all.slice(fromLine - 1, end).map((l, i) => `${fromLine + i}: ${l}`).join("\n") };
  }

  async search(target: string, pattern: string, options: { regex?: boolean; glob?: string; limit?: number } = {}) {
    const dir = this.resolve(target);
    const matcher = options.regex ? new RegExp(pattern, "i") : null;
    const wanted = pattern.toLowerCase();
    const ext = options.glob?.replace(/^\*+\.?/, "").toLowerCase();
    const hits: Array<{ file: string; line: number; text: string }> = [];
    const limit = options.limit ?? 100;
    const started = Date.now();
    const walk = async (current: string) => {
      if (hits.length >= limit || Date.now() - started > 20_000) return;
      for (const entry of await fs.readdir(current, { withFileTypes: true }).catch(() => [])) {
        if (hits.length >= limit) return;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !entry.isSymbolicLink()) await walk(full);
          continue;
        }
        if (ext && !entry.name.toLowerCase().endsWith(`.${ext}`)) continue;
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > 1_000_000) continue;
        const text = await fs.readFile(full, "utf8").catch(() => "");
        if (text.includes("\u0000")) continue;
        text.split(/\r?\n/).forEach((line, i) => {
          if (hits.length < limit && (matcher ? matcher.test(line) : line.toLowerCase().includes(wanted))) hits.push({ file: full, line: i + 1, text: line.trim().slice(0, 240) });
        });
      }
    };
    await walk(dir);
    return { hits, truncated: hits.length >= limit };
  }

  private async backup(file: string) {
    if (!existsSync(file)) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const copy = path.join(this.backupDir, stamp, path.basename(file));
    await fs.mkdir(path.dirname(copy), { recursive: true });
    await fs.copyFile(file, copy);
    return copy;
  }

  /** Replaces an exact piece of text in a file (it must appear once), or writes a whole file. */
  async edit(target: string, change: { oldText?: string; newText: string } ) {
    const file = this.resolve(target);
    if (change.oldText === undefined) {
      const backup = await this.backup(file);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, change.newText, "utf8");
      return { path: file, written: change.newText.length, backup };
    }
    const text = await fs.readFile(file, "utf8");
    // Line endings in the file win: the AI usually writes \n.
    const crlf = text.includes("\r\n");
    const oldText = crlf ? change.oldText.replace(/\r?\n/g, "\r\n") : change.oldText;
    const newText = crlf ? change.newText.replace(/\r?\n/g, "\r\n") : change.newText;
    const count = text.split(oldText).length - 1;
    if (count !== 1) throw new Error(count ? `The text to replace appears ${count} times in ${file}; include more of it.` : `The text to replace is not in ${file}.`);
    const backup = await this.backup(file);
    await fs.writeFile(file, text.replace(oldText, () => newText), "utf8");
    return { path: file, replaced: true, backup };
  }

  async run(target: string, task: DevTask | undefined, command?: string, timeoutMs?: number) {
    const dir = this.resolve(target);
    const info = detectProject(dir);
    const line = command ?? (task ? info.commands[task] : undefined);
    if (!line) throw new Error(`No ${task ?? "command"} for this ${info.kind} project. Known tasks: ${Object.keys(info.commands).join(", ") || "none"}.`);
    return { kind: info.kind, ...(await runCommand(line, dir, timeoutMs, this.stopped)) };
  }

  /** Builds, and while it fails, has the AI fix the errors it reports, up to `rounds` times. */
  async fix(target: string, options: { task?: DevTask; rounds?: number; goal?: string; onRound?: (r: { round: number; errors: number; edits: number }) => void } = {}) {
    const dir = this.resolve(target);
    const task = options.task ?? "build";
    const rounds = options.rounds ?? 3;
    const changes: Array<{ round: number; file: string; why: string; backup: string | null }> = [];
    let last = await this.run(dir, task);
    for (let round = 1; round <= rounds && !last.ok; round++) {
      if (this.stopped()) break;
      const errors = last.errors.filter((e) => e.severity === "error").slice(0, 12);
      const files = [...new Set(errors.map((e) => e.file))].slice(0, 6);
      const context: string[] = [];
      for (const file of files) {
        try {
          const real = this.resolve(file);
          const text = (await fs.readFile(real, "utf8")).split(/\r?\n/);
          const marks = errors.filter((e) => e.file === file).map((e) => e.line);
          const from = Math.max(1, Math.min(...marks) - 40);
          const to = Math.min(text.length, Math.max(...marks) + 40);
          context.push(`=== ${real} (lines ${from}-${to} of ${text.length})\n${text.slice(from - 1, to).join("\n")}`);
        } catch {
          // Outside the project (a library): the error is still listed.
        }
      }
      const prompt = `You are fixing a ${last.kind} project at ${dir} so that "${last.command}" succeeds.${options.goal ? ` The owner wants: ${options.goal}.` : ""}
Errors:
${errors.length ? errors.map((e) => `${e.file}:${e.line}${e.column ? `:${e.column}` : ""} ${e.code ?? ""} ${e.message}`).join("\n") : last.output.slice(-6000)}

Code around the errors:
${context.join("\n\n").slice(0, 40_000)}

Reply with ONE JSON object and nothing else:
{"explanation":"what was wrong","edits":[{"file":"absolute path","oldText":"exact text now in the file (enough lines to be unique)","newText":"replacement"}]}
Fix the cause, not the symptom. Keep edits small. Do not delete tests or disable type checks to pass. If it cannot be fixed by editing these files, return "edits": [] and explain.`;
      const reply = (await this.ai.chat({ messages: [{ role: "user", content: prompt }] })).content;
      let plan: { explanation?: string; edits?: Array<{ file: string; oldText: string; newText: string }> } = {};
      try {
        plan = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
      } catch {
        return { ok: false, rounds: round, result: last, changes, stoppedBecause: "The AI's answer was not a set of edits.", answer: reply.slice(0, 2000) };
      }
      if (!plan.edits?.length) return { ok: false, rounds: round, result: last, changes, stoppedBecause: plan.explanation ?? "No edits suggested." };
      let applied = 0;
      for (const edit of plan.edits.slice(0, 15)) {
        try {
          const done = await this.edit(edit.file, { oldText: edit.oldText, newText: edit.newText });
          changes.push({ round, file: done.path, why: plan.explanation ?? "", backup: done.backup });
          applied++;
        } catch (error) {
          changes.push({ round, file: edit.file, why: `not applied: ${error instanceof Error ? error.message : String(error)}`, backup: null });
        }
      }
      options.onRound?.({ round, errors: errors.length, edits: applied });
      if (!applied) return { ok: false, rounds: round, result: last, changes, stoppedBecause: "None of the edits could be applied." };
      last = await this.run(dir, task);
    }
    return { ok: last.ok, rounds: changes.length ? Math.max(...changes.map((c) => c.round)) : 0, result: { ...last, output: last.output.slice(-6000) }, changes };
  }
}
