#!/usr/bin/env node
import os from "node:os";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import tls from "node:tls";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";

const execFileAsync = promisify(execFile);
const env = process.env;
const core = (env.JARVIS_CORE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const pairingCode = env.JARVIS_PAIRING_CODE ?? "";
const name = env.JARVIS_AGENT_NAME ?? os.hostname();
const stateDir = env.JARVIS_AGENT_DATA ?? path.join(os.homedir(), ".nekosune-jarvis");
const stateFile = path.join(stateDir, "agent.json");
const heartbeatSeconds = Math.max(5, Number(env.JARVIS_AGENT_HEARTBEAT_SECONDS ?? 30));
/** Files the core sends arrive here; only files in the share folder can be sent back. */
const inbox = path.resolve(env.JARVIS_AGENT_INBOX ?? path.join(os.homedir(), "Downloads", "Jarvis"));
const share = env.JARVIS_AGENT_SHARE ? path.resolve(env.JARVIS_AGENT_SHARE) : "";
const allowPower = /^(1|true|yes)$/i.test(env.JARVIS_AGENT_ALLOW_POWER ?? "");
const allowScreenshots = !/^(0|false|no)$/i.test(env.JARVIS_AGENT_ALLOW_SCREENSHOTS ?? "true");
/** Commands this machine accepts, whatever the core asks; empty allows every built-in one. */
const allowList = (env.JARVIS_AGENT_COMMANDS ?? "").split(",").map((item) => item.trim()).filter(Boolean);

const COMMANDS = ["system.info", "process.list", "app.open", "url.open", "screenshot", "notify", "file.receive", "file.send", "power"];

// ---------------------------------------------------------------- talking to the core

/**
 * The core's TLS certificate fingerprint. When set (or learned when pairing over https),
 * the agent only talks to a core with that exact certificate, so a self-signed
 * certificate is safe to use and a look-alike server is refused.
 */
let pinnedFingerprint = (env.JARVIS_CORE_FINGERPRINT ?? "").replace(/:/g, "").toLowerCase();

const certFingerprint = (cert) => crypto.createHash("sha256").update(cert.raw).digest("hex");

/**
 * With a pin, connections are made here: the socket is only handed to the request once
 * the certificate matches, so nothing (not even the token) is sent to any other server.
 */
function pinnedAgent() {
  const agent = new https.Agent({ keepAlive: false });
  agent.createConnection = (options, callback) => {
    let done = false;
    const finish = (error, socket) => {
      if (done) return;
      done = true;
      callback(error, socket);
    };
    const socket = tls.connect({ ...options, rejectUnauthorized: false, servername: options.servername || options.host });
    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate();
      if (!cert?.raw || certFingerprint(cert) !== pinnedFingerprint) {
        socket.destroy();
        finish(new Error("The core's certificate does not match the pinned fingerprint. Refusing to connect."));
      } else {
        finish(null, socket);
      }
    });
    socket.once("error", (error) => finish(error));
  };
  return agent;
}

function request(url, { method = "GET", headers = {}, body, stream } = {}) {
  const target = new URL(core + url);
  const secure = target.protocol === "https:";
  const transport = secure ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      target,
      {
        method,
        headers,
        timeout: 60000,
        // Without a pin, https checks the certificate chain as usual.
        ...(secure && pinnedFingerprint ? { agent: pinnedAgent() } : {})
      },
      (response) => {
        if (stream) return resolve(response);
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (response.statusCode >= 400) return reject(new Error(`${response.statusCode} ${text}`));
          resolve(text ? JSON.parse(text) : null);
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", reject);
    if (body && typeof body.pipe === "function") body.pipe(req);
    else req.end(body);
  });
}

function jsonRequest(url, init = {}) {
  return request(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    body: init.body
  });
}

async function loadState() {
  try {
    return JSON.parse(await fs.readFile(stateFile, "utf8"));
  } catch {
    return null;
  }
}

async function saveState(state) {
  await fs.mkdir(stateDir, { recursive: true });
  await fs.writeFile(stateFile, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
}

async function register() {
  if (!pairingCode) throw new Error("Set JARVIS_PAIRING_CODE for first-time registration");
  const result = await jsonRequest("/api/v1/agents/register", {
    method: "POST",
    body: JSON.stringify({
      pairingCode,
      name,
      platform: process.platform,
      arch: process.arch,
      capabilities: ["system.stats", "heartbeat", ...COMMANDS.filter(accepts)],
      metadata: { release: os.release() }
    })
  });
  // The core says which certificate it uses; keep it, so later connections must match.
  if (core.startsWith("https:") && result.certificateFingerprint && !pinnedFingerprint) {
    pinnedFingerprint = result.certificateFingerprint.replace(/:/g, "").toLowerCase();
  }
  const state = { ...result, coreFingerprint: pinnedFingerprint || undefined };
  await saveState(state);
  return state;
}

function headers(state) {
  return { authorization: `Bearer ${state.token}`, "x-jarvis-device-id": state.id };
}

function stats() {
  const cpus = os.cpus();
  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    release: os.release(),
    uptimeSeconds: os.uptime(),
    memory: { total: os.totalmem(), free: os.freemem() },
    cpu: { model: cpus[0]?.model ?? "unknown", cores: cpus.length, load: os.loadavg() },
    accepts: COMMANDS.filter(accepts)
  };
}

async function heartbeat(state) {
  await jsonRequest("/api/v1/agents/heartbeat", { method: "POST", headers: headers(state), body: JSON.stringify({ metadata: stats() }) });
}

// ---------------------------------------------------------------- commands

function accepts(command) {
  if (allowList.length && !allowList.includes(command)) return false;
  if (command === "power") return allowPower;
  if (command === "screenshot") return allowScreenshots;
  if (command === "file.send") return Boolean(share);
  return true;
}

function openDetached(command, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore", shell: false, windowsHide: true });
    child.on("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function openUrl(url) {
  if (process.platform === "win32") return openDetached("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
  if (process.platform === "darwin") return openDetached("open", [url]);
  return openDetached("xdg-open", [url]);
}

const powershell = (script, input) =>
  new Promise((resolve, reject) => {
    const child = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 30000 }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr || error.message)) : resolve(stdout)
    );
    if (input !== undefined) child.stdin.end(input);
  });

async function takeScreenshot(file) {
  if (process.platform === "win32") {
    const script =
      "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;" +
      "$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;" +
      "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;" +
      "$g=[System.Drawing.Graphics]::FromImage($bmp);" +
      "$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);" +
      "$bmp.Save([Console]::In.ReadToEnd().Trim(),[System.Drawing.Imaging.ImageFormat]::Png);$g.Dispose();$bmp.Dispose()";
    await powershell(script, file);
  } else if (process.platform === "darwin") {
    await execFileAsync("screencapture", ["-x", file]);
  } else {
    const tools = [["grim", [file]], ["gnome-screenshot", ["-f", file]], ["scrot", ["-o", file]], ["import", ["-window", "root", file]]];
    let done = false;
    for (const [tool, args] of tools) {
      try {
        await execFileAsync(tool, args);
        done = true;
        break;
      } catch {}
    }
    if (!done) throw new Error("No screenshot tool found (install grim, gnome-screenshot or scrot)");
  }
}

async function showNotification(title, text) {
  if (process.platform === "win32") {
    // Values arrive over stdin as JSON, so nothing in them is run as code.
    const script =
      "$d=[Console]::In.ReadToEnd()|ConvertFrom-Json;" +
      "Add-Type -AssemblyName System.Windows.Forms;$n=New-Object System.Windows.Forms.NotifyIcon;" +
      "$n.Icon=[System.Drawing.SystemIcons]::Information;$n.Visible=$true;" +
      "$n.ShowBalloonTip(10000,$d.title,$d.text,[System.Windows.Forms.ToolTipIcon]::Info);Start-Sleep -Seconds 6;$n.Dispose()";
    await powershell(script, JSON.stringify({ title, text }));
  } else if (process.platform === "darwin") {
    const quote = (value) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    await execFileAsync("osascript", ["-e", `display notification ${quote(text)} with title ${quote(title)}`]);
  } else {
    await execFileAsync("notify-send", [title, text]);
  }
}

async function power(action, delaySeconds) {
  const delay = Math.max(0, Math.min(Number(delaySeconds ?? 0), 3600));
  const win = {
    lock: ["rundll32.exe", ["user32.dll,LockWorkStation"]],
    sleep: ["rundll32.exe", ["powrprof.dll,SetSuspendState", "0,1,0"]],
    restart: ["shutdown", ["/r", "/t", String(delay)]],
    shutdown: ["shutdown", ["/s", "/t", String(delay)]],
    cancel: ["shutdown", ["/a"]]
  };
  const minutes = String(Math.ceil(delay / 60));
  const unix = {
    lock: process.platform === "darwin" ? ["pmset", ["displaysleepnow"]] : ["loginctl", ["lock-session"]],
    sleep: process.platform === "darwin" ? ["pmset", ["sleepnow"]] : ["systemctl", ["suspend"]],
    restart: ["shutdown", ["-r", delay ? `+${minutes}` : "now"]],
    shutdown: ["shutdown", ["-h", delay ? `+${minutes}` : "now"]],
    cancel: ["shutdown", ["-c"]]
  };
  const chosen = (process.platform === "win32" ? win : unix)[action];
  if (!chosen) throw new Error("power needs action lock, sleep, restart, shutdown or cancel");
  await execFileAsync(chosen[0], chosen[1], { windowsHide: true });
  return { ok: true, action, delaySeconds: delay };
}

/** A file inside the share folder only: names cannot climb out with .. or a full path. */
function sharedPath(relative) {
  const target = path.resolve(share, String(relative ?? ""));
  if (!share || (target !== share && !target.startsWith(share + path.sep))) throw new Error("Only files in the agent's share folder can be sent");
  return target;
}

async function upload(state, file, purpose) {
  const info = await fs.stat(file);
  const query = new URLSearchParams({ name: path.basename(file), purpose });
  return request(`/api/v1/agents/files?${query}`, {
    method: "POST",
    headers: { ...headers(state), "content-type": "application/octet-stream", "content-length": String(info.size) },
    body: createReadStream(file)
  });
}

async function executeCommand(state, job) {
  if (!COMMANDS.includes(job.command)) throw new Error(`Unsupported remote command: ${job.command}`);
  if (!accepts(job.command)) throw new Error(`${job.command} is turned off on this machine`);
  const args = job.args ?? {};
  switch (job.command) {
    case "system.info":
      return stats();
    case "process.list": {
      const result =
        process.platform === "win32"
          ? await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], { windowsHide: true, maxBuffer: 2_000_000 })
          : await execFileAsync("ps", ["-eo", "pid,ppid,comm,%cpu,%mem"], { maxBuffer: 2_000_000 });
      return { raw: result.stdout };
    }
    case "app.open": {
      const command = String(args.command ?? "");
      if (!command) throw new Error("app.open requires args.command");
      await openDetached(command, Array.isArray(args.args) ? args.args.map(String) : []);
      return { ok: true };
    }
    case "url.open": {
      const url = String(args.url ?? "");
      if (!/^https?:\/\//i.test(url)) throw new Error("url.open requires an http(s) URL");
      await openUrl(url);
      return { ok: true };
    }
    case "screenshot": {
      const file = path.join(os.tmpdir(), `jarvis-screenshot-${Date.now()}.png`);
      try {
        await takeScreenshot(file);
        return { ok: true, file: await upload(state, file, "screenshot") };
      } finally {
        await fs.rm(file, { force: true });
      }
    }
    case "notify":
      await showNotification(String(args.title ?? "Jarvis").slice(0, 100), String(args.text ?? "").slice(0, 500));
      return { ok: true };
    case "file.receive": {
      await fs.mkdir(inbox, { recursive: true });
      const target = path.join(inbox, path.basename(String(args.name ?? "file")));
      const response = await request(`/api/v1/agents/files/${encodeURIComponent(args.fileId)}`, { headers: headers(state), stream: true });
      if (response.statusCode !== 200) throw new Error(`Download failed: ${response.statusCode}`);
      await pipeline(response, createWriteStream(target));
      return { ok: true, path: target };
    }
    case "file.send":
      return { ok: true, file: await upload(state, sharedPath(args.path), "file") };
    case "power":
      return power(String(args.action ?? ""), args.delaySeconds);
  }
}

async function processCommands(state) {
  const payload = await jsonRequest("/api/v1/agents/commands", { headers: headers(state) });
  for (const job of payload?.commands ?? []) {
    let ok = true;
    let result;
    try {
      result = await executeCommand(state, job);
    } catch (error) {
      ok = false;
      result = { error: error instanceof Error ? error.message : String(error) };
    }
    await jsonRequest(`/api/v1/agents/commands/${encodeURIComponent(job.id)}/result`, {
      method: "POST",
      headers: headers(state),
      body: JSON.stringify({ ok, result })
    });
  }
}

let state = await loadState();
if (state?.coreFingerprint && !pinnedFingerprint) pinnedFingerprint = state.coreFingerprint;
if (!state) state = await register();

console.log(`Jarvis agent paired as ${state.id}${pinnedFingerprint ? " (core certificate pinned)" : ""}`);
console.log(`Accepting: ${COMMANDS.filter(accepts).join(", ")}`);

while (true) {
  try {
    await heartbeat(state);
    await processCommands(state);
    console.log(`[${new Date().toISOString()}] heartbeat ok`);
  } catch (error) {
    console.error(`[${new Date().toISOString()}] agent cycle failed:`, error.message);
  }
  await new Promise((resolve) => setTimeout(resolve, heartbeatSeconds * 1000));
}
