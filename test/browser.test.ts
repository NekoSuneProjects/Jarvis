import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { AiProvider } from "../src/ai/types.js";

// Config is read at import time, so point it at a temporary folder first.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-browser-"));
process.env.JARVIS_DATA_DIR = path.join(temp, "data");
process.env.JARVIS_FILES_ROOT = path.join(temp, "workspace");
process.env.JARVIS_API_TOKEN = "";
process.env.BROWSER_HEADLESS = "true";
process.env.BROWSER_ENGINE = "chromium";
process.env.BROWSER_PROFILE = "test";

const { createServer } = await import("../src/server.js");
const { ActionGuard, BrowserAutomation, BrowserLoopError, loginOrigin, validProfileName } = await import("../src/browser/automation.js");
const { siteOf } = await import("../src/plugins/browser-plugin.js");

const ai: AiProvider = {
  id: "fake",
  async chat() {
    return { content: "done", model: "fake", provider: "fake", toolCalls: [] };
  },
  async health() {
    return { ok: true };
  }
};

const app = await createServer(ai);

// A small site with a sign-in form that records what was submitted.
let submitted = "";
const site = http.createServer((request, response) => {
  if (request.method === "POST") {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      submitted = body;
      response.writeHead(302, { "set-cookie": "sid=abc123; Path=/; HttpOnly", location: "/home" }).end();
    });
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  if (request.url === "/home") response.end("<title>Home</title><p id=account>Signed in</p>");
  else response.end(
    `<title>Sign in</title><form method=post action=/login>
       <input name=username autocomplete=username><input name=password type=password><button>Go</button>
     </form><input id=fake type=text name=fakepass>`
  );
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

after(async () => {
  await app.close();
  site.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

async function call(method: "GET" | "POST" | "DELETE" | "PATCH", url: string, payload?: object) {
  const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: response.statusCode, body: response.json() };
}

async function run(tool: string, input: object = {}) {
  return call("POST", `/api/v1/tools/${tool}/execute`, { input });
}

async function allow(capability: string) {
  assert.equal((await call("PATCH", `/api/v1/permissions/${capability}`, { decision: "allow" })).status, 200);
}

test("the action guard stops repeats and floods, then lets go", () => {
  let now = 0;
  const guard = new ActionGuard({ repeat: 3, windowMs: 10_000, perMinute: 5 }, () => now);
  for (let i = 0; i < 3; i++) guard.check("click", "https://a.test/", "#go");
  assert.throws(() => guard.check("click", "https://a.test/", "#go"), BrowserLoopError);
  // A different target on the same page is fine.
  guard.check("click", "https://a.test/", "#other");
  // So is the same click once the window has passed.
  now = 11_000;
  guard.check("click", "https://a.test/", "#go");
  now = 80_000;
  for (let i = 0; i < 5; i++) guard.check("read", `https://a.test/${i}`);
  assert.throws(() => guard.check("read", "https://a.test/x"), /actions in a minute/);
});

test("logins only for https or this computer; tidy names and sites", () => {
  assert.equal(loginOrigin("https://example.com/login?x=1"), "https://example.com");
  assert.equal(loginOrigin("http://localhost:3000/a"), "http://localhost:3000");
  assert.throws(() => loginOrigin("http://example.com/login"), /https/);
  assert.throws(() => validProfileName("../evil"), /Profile names/);
  assert.equal(siteOf("https://accounts.google.com/x"), "google.com");
  assert.equal(siteOf("https://www.bbc.co.uk/"), "bbc.co.uk");
  assert.equal(siteOf("http://127.0.0.1:8080/"), "127.0.0.1");
});

test("saved logins never come back out, and browser.* secrets are reserved", async () => {
  const saved = await call("POST", "/api/v1/browser/logins", { name: "local", url: `${origin}/login`, username: "neko", password: "s3cret" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.login, { name: "local", origin });

  const listed = await call("GET", "/api/v1/browser/logins");
  assert.deepEqual(listed.body.logins, [{ name: "local", origin }]);
  assert.ok(!JSON.stringify(listed.body).includes("s3cret"));

  const secrets = await call("GET", "/api/v1/secrets");
  assert.ok(!JSON.stringify(secrets.body).includes("browser."));
  assert.equal((await call("POST", "/api/v1/secrets", { name: "browser.login.x", value: "y" })).status, 400);
  assert.equal((await call("POST", "/api/v1/browser/logins", { name: "bad", url: "http://example.com", password: "x" })).status, 400);
});

test("autofill and session tools ask first", async () => {
  const fill = await run("browser.autofill", { login: "local" });
  assert.equal(fill.status, 403);
  assert.equal(fill.body.approval?.capability, "browser.autofill");
  const save = await run("browser.session.save", { name: "x" });
  assert.equal(save.body.approval?.capability, "browser.session");
});

test("Chrome: autofill on its own site, sessions, cookies and profiles", { timeout: 90_000 }, async (t) => {
  const opened = await run("browser.open", { url: `${origin}/login` });
  if (opened.status !== 200) {
    t.skip(`No Chrome to test with: ${opened.body.error}`);
    return;
  }
  await allow("browser.autofill");
  await allow("browser.session");
  await allow("browser.interact");

  // Typing into a password field is refused, and so is a "password" field that is not one.
  // (The API hides tool errors; the messages are checked in the next test.)
  assert.equal((await run("browser.type", { selector: "input[name=password]", text: "guess" })).status, 500);
  assert.equal((await run("browser.autofill", { login: "local", passwordSelector: "#fake" })).status, 500);

  const filled = await run("browser.autofill", { login: "local", submit: true });
  assert.equal(filled.status, 200, JSON.stringify(filled.body));
  assert.deepEqual(filled.body.result.filled, ["username", "password"]);
  assert.ok(!JSON.stringify(filled.body).includes("s3cret"));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(submitted, "username=neko&password=s3cret");

  const cookies = await run("browser.cookies");
  assert.deepEqual(cookies.body.result.map((cookie: { name: string }) => cookie.name), ["sid"]);
  assert.ok(!JSON.stringify(cookies.body).includes("abc123"));

  assert.equal((await run("browser.session.save", { name: "local" })).body.result.cookies, 1);
  const sessions = (await run("browser.sessions")).body.result;
  assert.deepEqual(sessions.map((item: { name: string; sites: string[] }) => [item.name, item.sites]), [["local", ["127.0.0.1"]]]);

  assert.equal((await run("browser.cookies.clear")).body.result.removed, 1);
  assert.equal((await run("browser.session.load", { name: "local" })).status, 200);
  assert.equal((await run("browser.cookies")).body.result.length, 1);

  // A login only fills on its own site.
  await call("POST", "/api/v1/browser/logins", { name: "elsewhere", url: "https://example.com", username: "a", password: "b" });
  assert.equal((await run("browser.autofill", { login: "elsewhere" })).status, 500);

  // Profiles: the running one is kept on disk; switching starts empty.
  assert.deepEqual((await run("browser.profiles")).body.result.profiles, ["test"]);
  assert.equal((await run("browser.restart", { profile: "other" })).status, 200);
  await run("browser.open", { url: `${origin}/home` });
  assert.equal((await run("browser.cookies")).body.result.length, 0);
  assert.equal((await run("browser.profile.delete", { profile: "other" })).status, 500, "cannot delete the profile in use");
  await run("browser.restart", { profile: "test" });
  await run("browser.open", { url: `${origin}/home` });
  assert.equal((await run("browser.cookies")).body.result.length, 1, "the test profile kept its cookie");
  assert.equal((await run("browser.profile.delete", { profile: "other" })).status, 200);

  // Clicking the same thing over and over is stopped.
  let clicks = 0;
  while (clicks < 10 && (await run("browser.click", { selector: "#account" })).status === 200) clicks++;
  assert.equal(clicks, 5);
});

test("Chrome: the reasons things are refused", { timeout: 60_000 }, async (t) => {
  const browser = new BrowserAutomation({ headless: true, profile: "", profilesDir: path.join(temp, "direct") });
  t.after(() => browser.close());
  try {
    await browser.open(`${origin}/login`);
  } catch (error) {
    t.skip(`No Chrome to test with: ${error}`);
    return;
  }
  const login = { origin, username: "neko", password: "s3cret" };
  await assert.rejects(browser.type("input[name=password]", "guess"), /browser.autofill/);
  await assert.rejects(browser.autofill(login, { passwordSelector: "#fake" }), /not a password field/);
  await assert.rejects(browser.autofill({ ...login, origin: "https://example.com" }, {}), /only for https:\/\/example.com.*Nothing was filled/);
  await assert.rejects(browser.waitForLogin({ url: `${origin}/login`, doneUrl: "/home", timeoutSec: 10 }), /visible browser|browser you can see/);
  for (let i = 0; i < 5; i++) await browser.click("#fake");
  await assert.rejects(browser.click("#fake"), /repeated 5 times/);
});
