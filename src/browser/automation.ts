import fs from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright-core";
// Heavy libraries load on first use, so the Core starts faster.
const playwright = () => import("playwright-core");
import { config } from "../config.js";

export type BrowserEngine = "chromium" | "firefox";

export interface BrowserOptions {
  engine: BrowserEngine;
  executablePath: string;
  /** Chromium only: chrome, msedge, chromium. */
  channel: string;
  headless: boolean;
  /** Where persistent profiles live: one folder each. */
  profilesDir: string;
  /** Empty for a throwaway context that keeps nothing. */
  profile: string;
}

/** Cookies without their values: the AI sees what is stored, never the session tokens. */
export interface CookieInfo {
  name: string;
  domain: string;
  path: string;
  expires: string | null;
  secure: boolean;
  httpOnly: boolean;
  sameSite: string;
}

type PlaywrightCookie = Awaited<ReturnType<BrowserContext["cookies"]>>[number];

export interface StorageState {
  cookies: PlaywrightCookie[];
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
}

type Cookie = PlaywrightCookie;

/**
 * Browsers drop cookies with no expiry date when they close, and many sites keep a
 * sign-in in one. The keeper holds them (encrypted) while the profile is closed.
 */
export interface SessionCookieKeeper {
  load(key: string): Cookie[];
  save(key: string, cookies: Cookie[]): void;
}

export class BrowserLoopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserLoopError";
  }
}

export interface GuardLimits {
  /** The same action on the same page and target, this many times within windowMs, is a loop. */
  repeat: number;
  windowMs: number;
  /** Most browser actions in any one minute. */
  perMinute: number;
}

/**
 * Stops an AI that is stuck: clicking the same button again and again, reloading the
 * same page, or acting far faster than a person would. It cannot be switched off by a
 * tool, so a stuck AI cannot clear it; it clears itself once the window passes.
 */
export class ActionGuard {
  private readonly history: Array<{ at: number; signature: string }> = [];

  constructor(
    private readonly limits: GuardLimits = { repeat: 5, windowMs: 60_000, perMinute: 60 },
    private readonly now: () => number = Date.now
  ) {}

  check(kind: string, url: string, target = ""): void {
    const now = this.now();
    while (this.history.length && now - this.history[0].at > Math.max(this.limits.windowMs, 60_000)) this.history.shift();
    const signature = `${kind}|${url}|${target}`;
    const same = this.history.filter((entry) => entry.signature === signature && now - entry.at <= this.limits.windowMs).length;
    if (same >= this.limits.repeat) {
      throw new BrowserLoopError(
        `Stopped: ${kind}${target ? ` on ${target}` : ""} was repeated ${same} times on the same page. ` +
          "Try something different, or ask the user for help."
      );
    }
    const recent = this.history.filter((entry) => now - entry.at <= 60_000).length;
    if (recent >= this.limits.perMinute) {
      throw new BrowserLoopError(`Stopped: more than ${this.limits.perMinute} browser actions in a minute. Wait, then try again.`);
    }
    this.history.push({ at: now, signature });
  }
}

const PROFILE_NAME = /^[\w-]{1,40}$/;

export function validProfileName(name: string): string {
  if (!PROFILE_NAME.test(name)) throw new Error("Profile names use letters, numbers, - and _ (up to 40)");
  return name;
}

export const USERNAME_SELECTOR = [
  'input[autocomplete="username"]',
  'input[type="email"]',
  'input[name*="user" i]',
  'input[name*="email" i]',
  'input[name*="login" i]',
  'input[id*="user" i]',
  'input[id*="email" i]'
].join(", ");
export const PASSWORD_SELECTOR = 'input[type="password"]';

/** The origin a login may be filled on: https, or plain http only for this computer. */
export function loginOrigin(url: string): string {
  const parsed = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) {
    throw new Error("Logins can only be saved for https sites (or http on localhost)");
  }
  return parsed.origin;
}

/** Only a browser on this computer may be attached: never an address elsewhere. */
export function appCdpUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || !url.port) {
    throw new Error("The app's browser must be at http://127.0.0.1:<port>");
  }
  return `http://127.0.0.1:${url.port}`;
}

export type BrowserMode = "app" | "hidden" | "window" | "off";

export class BrowserAutomation {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  readonly guard: ActionGuard;
  private options: BrowserOptions;
  /** The desktop app's built-in browser, driven over CDP, when it is attached. */
  private appUrl?: string;
  private attaching?: Promise<unknown>;
  /** Called after each action, so the app can show its browser window. */
  onActivity?: (info: { action: string; url: string; title?: string }) => void;
  /** app: use the desktop app's browser when attached, otherwise a hidden one. */
  private readonly preferApp: boolean;

  constructor(options: Partial<BrowserOptions> = {}, guard = new ActionGuard(), private readonly keeper?: SessionCookieKeeper) {
    this.options = {
      engine: config.browser.engine,
      executablePath: config.browser.executablePath,
      channel: config.browser.channel,
      headless: config.browser.headless,
      profilesDir: path.resolve(config.dataDir, "browser-profiles"),
      profile: config.browser.profile,
      ...options
    };
    this.guard = guard;
    this.preferApp = (options as { mode?: string }).mode ? (options as { mode?: string }).mode === "app" : config.browser.mode === "app";
  }

  /** Where pages open: the app's built-in browser, a hidden one, a separate window, or none yet. */
  get mode(): BrowserMode {
    if (this.appUrl && this.context) return "app";
    if (!this.context) return "off";
    return this.launchOptions().headless ? "hidden" : "window";
  }

  get appAttached(): boolean {
    return Boolean(this.appUrl && this.context);
  }

  /**
   * Drives the browser built into the Jarvis desktop app (WebView2) instead of
   * launching Chrome: the user sees every page Jarvis opens, in the app.
   */
  async attachApp(cdpUrl: string) {
    const url = appCdpUrl(cdpUrl);
    if (this.appUrl === url && this.context) return { ok: true, attached: true, already: true };
    if (this.attaching) await this.attaching.catch(() => {});
    const attach = (async () => {
      const { chromium } = await playwright();
      const browser = await chromium.connectOverCDP(url, { timeout: 10_000 });
      const context = browser.contexts()[0];
      if (!context) {
        await browser.close().catch(() => {});
        throw new Error("The app's browser has no page open yet");
      }
      await this.close();
      this.browser = browser;
      this.context = context;
      this.appUrl = url;
      this.page = context.pages().find((page) => !page.isClosed());
      browser.on("disconnected", () => {
        if (this.browser !== browser) return;
        this.browser = undefined;
        this.context = undefined;
        this.page = undefined;
        this.appUrl = undefined;
      });
      return { ok: true, attached: true, pages: context.pages().length };
    })();
    this.attaching = attach;
    try {
      return await attach;
    } finally {
      this.attaching = undefined;
    }
  }

  async detachApp() {
    if (!this.appUrl) return { ok: true, attached: false };
    await this.close();
    return { ok: true, attached: false };
  }

  private activity(action: string, page?: Page) {
    if (!this.onActivity || !page || page.isClosed()) return;
    const url = page.url();
    void page.title().then(
      (title) => this.onActivity?.({ action, url, title }),
      () => this.onActivity?.({ action, url })
    );
  }

  get settings(): Readonly<BrowserOptions> {
    return this.options;
  }

  get running(): boolean {
    return Boolean(this.context);
  }

  private launchOptions() {
    const engine = this.options.engine;
    return {
      // In app mode, Jarvis never pops up a Chrome window: without the app it works out of sight.
      headless: this.options.headless || this.preferApp,
      ...(this.options.executablePath
        ? { executablePath: this.options.executablePath }
        : engine === "chromium" && this.options.channel
          ? { channel: this.options.channel }
          : {})
    };
  }

  private async ensureContext(): Promise<BrowserContext> {
    if (this.attaching) await this.attaching.catch(() => {});
    if (this.context) return this.context;
    const { chromium, firefox } = await playwright();
    const type = this.options.engine === "firefox" ? firefox : chromium;
    try {
      if (this.options.profile) {
        const dir = path.join(this.options.profilesDir, this.options.engine, validProfileName(this.options.profile));
        await fs.mkdir(dir, { recursive: true });
        // A persistent profile keeps cookies, logins and site data between runs.
        this.context = await type.launchPersistentContext(dir, { ...this.launchOptions(), acceptDownloads: true });
        const kept = this.keeper?.load(this.keeperKey()) ?? [];
        if (kept.length) await this.context.addCookies(kept).catch(() => {});
      } else {
        this.browser = await type.launch(this.launchOptions());
        this.context = await this.browser.newContext({ acceptDownloads: true });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (this.options.engine === "firefox" && /Executable doesn't exist|browserType\.launch/i.test(message)) {
        throw new Error(`Firefox for Playwright is not installed. Run: npx playwright-core install firefox. (${message.split("\n")[0]})`);
      }
      throw error;
    }
    this.context.on("close", () => {
      this.context = undefined;
      this.page = undefined;
    });
    return this.context;
  }

  private keeperKey() {
    return `${this.options.engine}.${this.options.profile}`;
  }

  private async ensurePage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    const context = await this.ensureContext();
    this.page = context.pages().find((page) => !page.isClosed()) ?? (await context.newPage());
    return this.page;
  }

  private async act<T>(kind: string, target: string, run: (page: Page) => Promise<T>): Promise<T> {
    const page = await this.ensurePage();
    this.guard.check(kind, page.url(), target);
    const result = await run(page);
    if (!["read", "screenshot", "cookies"].includes(kind)) this.activity(kind, this.page ?? page);
    return result;
  }

  /** Restarts the browser with another engine or profile. */
  async restart(changes: { engine?: BrowserEngine; profile?: string; headless?: boolean }) {
    if (changes.profile) validProfileName(changes.profile);
    await this.close();
    this.options = {
      ...this.options,
      ...(changes.engine ? { engine: changes.engine } : {}),
      ...(changes.profile !== undefined ? { profile: changes.profile } : {}),
      ...(changes.headless !== undefined ? { headless: changes.headless } : {})
    };
    return { engine: this.options.engine, profile: this.options.profile || null, headless: this.options.headless };
  }

  async profiles() {
    const dir = path.join(this.options.profilesDir, this.options.engine);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    return {
      engine: this.options.engine,
      active: this.options.profile || null,
      profiles: entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    };
  }

  async deleteProfile(name: string) {
    validProfileName(name);
    if (name === this.options.profile && this.running) throw new Error("Switch to another profile before deleting this one");
    const dir = path.join(this.options.profilesDir, this.options.engine, name);
    await fs.rm(dir, { recursive: true, force: true });
    this.keeper?.save(`${this.options.engine}.${name}`, []);
    return { ok: true };
  }

  async open(url: string, newTab = false) {
    await this.ensurePage();
    this.guard.check("open", url);
    // The app's browser shows one page; it cannot be given new tabs from here.
    const page = newTab && !this.appUrl ? await this.context!.newPage() : this.page!;
    this.page = page;
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    this.activity("open", page);
    return { url: page.url(), title: await page.title() };
  }

  async tabs() {
    await this.ensurePage();
    return Promise.all((this.context?.pages() ?? []).map(async (page, index) => ({
      index,
      url: page.url(),
      title: await page.title(),
      active: page === this.page
    })));
  }

  async switchTab(index: number) {
    await this.ensurePage();
    const pages = this.context?.pages() ?? [];
    if (!pages[index]) throw new Error("Browser tab not found");
    this.page = pages[index];
    await this.page.bringToFront();
    return { index, url: this.page.url(), title: await this.page.title() };
  }

  async closeTab(index?: number) {
    await this.ensurePage();
    const pages = this.context?.pages() ?? [];
    const target = index === undefined ? this.page : pages[index];
    if (!target) throw new Error("Browser tab not found");
    await target.close();
    const remaining = this.context?.pages() ?? [];
    this.page = remaining.at(-1);
    return { ok: true, tabs: await this.tabs() };
  }

  /** Back, forward or reload in the active tab. */
  async go(direction: "back" | "forward" | "reload") {
    return this.act(direction, "", async (page) => {
      if (direction === "back") await page.goBack();
      else if (direction === "forward") await page.goForward();
      else await page.reload();
      return { url: page.url(), title: await page.title() };
    });
  }

  async read() {
    return this.act("read", "", async (page) => ({
      url: page.url(),
      title: await page.title(),
      text: (await page.locator("body").innerText()).slice(0, 100000)
    }));
  }

  /**
   * The results on a search page (Google, Bing, DuckDuckGo, Brave or similar):
   * title, address and snippet, in page order, without the engine's own links.
   */
  async results(limit = 10): Promise<{ url: string; title: string; results: Array<{ title: string; url: string; site: string; snippet: string }> }> {
    return this.act("read", "", async (page) => {
      // Waits briefly for results drawn by script.
      await page.waitForSelector("h3, h2 a, [data-testid=result]", { timeout: 5000 }).catch(() => undefined);
      const results = await page.evaluate((max: number) => {
        // Runs in the page; typed loosely because the Core is built without DOM types.
        const doc = (globalThis as any).document;
        const host: string = (globalThis as any).location.hostname;
        const seen = new Set<string>();
        const out: Array<{ title: string; url: string; site: string; snippet: string }> = [];
        const anchors: any[] = Array.from(doc.querySelectorAll("a:has(h3), li.b_algo h2 a, article[data-testid=result] a[data-testid=result-title-a], .snippet a.heading-serpresult, h2 a, h3 a"));
        for (const a of anchors) {
          let href: string = a.href || "";
          try {
            const u = new URL(href);
            // Google and DuckDuckGo sometimes wrap the target.
            href = u.searchParams.get("uddg") || (u.pathname === "/url" ? u.searchParams.get("q") || u.searchParams.get("url") : null) || href;
            const target = new URL(href);
            // Google's newer results go through an opaque /goto redirect: keep it, it opens the page.
            const wrapped = target.hostname === host && /^\/(goto|url)$/.test(target.pathname);
            if (!/^https?:$/.test(target.protocol) || (target.hostname === host && !wrapped)) continue;
            if (/(^|\.)(google|bing|duckduckgo|brave|microsoft)\.com$/.test(target.hostname) && /\/(search|preferences|settings|aclk)/.test(target.pathname)) continue;
          } catch {
            continue;
          }
          const title = String((a.querySelector("h3, h2") || a).innerText || "").trim();
          if (!title || seen.has(href)) continue;
          seen.add(href);
          let box = a;
          for (let i = 0; i < 6 && box.parentElement && String(box.parentElement.innerText || "").length < 900; i++) box = box.parentElement;
          // The address Google prints under the title; otherwise the first address in the result's text.
          const cites: string[] = Array.from(box.querySelectorAll?.("cite") ?? []).map((c: any) => String(c.innerText || ""));
          const shown = [...cites, String(box.innerText || "")].map((t) => t.match(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})/i)?.[1]).find(Boolean);
          let site = shown ?? "";
          try {
            const h = new URL(href).hostname;
            if (h !== host) site = h.replace(/^www\./, "");
          } catch {
            // Keep the cite text.
          }
          const snippet = String(box.innerText || "").replace(title, "").replace(/\s+/g, " ").trim().slice(0, 320);
          out.push({ title: title.slice(0, 200), url: href, site: site.replace(/^https?:\/\//, "").replace(/^www\./, ""), snippet });
          if (out.length >= max) break;
        }
        return out;
      }, Math.max(1, Math.min(limit, 30)));
      return { url: page.url(), title: await page.title(), results };
    });
  }

  async click(selector: string) {
    return this.act("click", selector, async (page) => {
      await page.locator(selector).first().click({ timeout: 15000 });
      return { ok: true, url: page.url() };
    });
  }

  async type(selector: string, text: string, clear = true) {
    return this.act("type", selector, async (page) => {
      const locator = page.locator(selector).first();
      if ((await locator.getAttribute("type", { timeout: 15000 }))?.toLowerCase() === "password") {
        throw new Error("Use browser.autofill with a saved login for password fields");
      }
      if (clear) await locator.fill(text, { timeout: 15000 });
      else await locator.pressSequentially(text, { delay: 20 });
      return { ok: true };
    });
  }

  async select(selector: string, value: string) {
    return this.act("select", selector, async (page) => {
      const selected = await page.locator(selector).first().selectOption(value);
      return { ok: true, selected };
    });
  }

  async check(selector: string, checked = true) {
    return this.act("check", selector, async (page) => {
      const locator = page.locator(selector).first();
      if (checked) await locator.check({ timeout: 15000 });
      else await locator.uncheck({ timeout: 15000 });
      return { ok: true };
    });
  }

  async upload(selector: string, files: string[]) {
    return this.act("upload", selector, async (page) => {
      await page.locator(selector).first().setInputFiles(files);
      return { ok: true, files };
    });
  }

  async downloadClick(selector: string, downloadDir: string) {
    return this.act("download", selector, async (page) => {
      await fs.mkdir(downloadDir, { recursive: true });
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 30000 }),
        page.locator(selector).first().click({ timeout: 15000 })
      ]);
      const suggested = path.basename(download.suggestedFilename());
      const target = path.join(downloadDir, suggested);
      await download.saveAs(target);
      return { path: target, suggestedFilename: suggested };
    });
  }

  async screenshot(outputPath: string, fullPage = false) {
    return this.act("screenshot", "", async (page) => {
      await page.screenshot({ path: outputPath, fullPage });
      return { path: outputPath };
    });
  }

  // ---------------------------------------------------------------- cookies and sessions

  async cookies(domain?: string): Promise<CookieInfo[]> {
    const context = await this.ensureContext();
    const wanted = domain?.replace(/^\./, "").toLowerCase();
    return (await context.cookies())
      .filter((cookie) => !wanted || cookie.domain.replace(/^\./, "").toLowerCase().endsWith(wanted))
      .map((cookie) => ({
        name: cookie.name,
        domain: cookie.domain,
        path: cookie.path,
        expires: cookie.expires > 0 ? new Date(cookie.expires * 1000).toISOString() : null,
        secure: cookie.secure,
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite
      }));
  }

  async clearCookies(domain?: string) {
    const context = await this.ensureContext();
    const before = (await context.cookies()).length;
    if (domain) {
      const wanted = domain.replace(/^\./, "").toLowerCase();
      for (const cookie of await context.cookies()) {
        if (cookie.domain.replace(/^\./, "").toLowerCase().endsWith(wanted)) {
          await context.clearCookies({ name: cookie.name, domain: cookie.domain, path: cookie.path });
        }
      }
    } else {
      await context.clearCookies();
    }
    return { removed: before - (await context.cookies()).length };
  }

  /** Cookies and local storage, optionally only for one site, to keep a login for later. */
  async exportState(domain?: string): Promise<StorageState> {
    const context = await this.ensureContext();
    const state = (await context.storageState()) as StorageState;
    if (!domain) return state;
    const wanted = domain.replace(/^\./, "").toLowerCase();
    return {
      cookies: state.cookies.filter((cookie) => cookie.domain.replace(/^\./, "").toLowerCase().endsWith(wanted)),
      origins: state.origins.filter((origin) => new URL(origin.origin).hostname.toLowerCase().endsWith(wanted))
    };
  }

  async importState(state: StorageState) {
    const context = await this.ensureContext();
    if (state.cookies.length) await context.addCookies(state.cookies);
    if (state.origins.length) {
      // Local storage can only be written from the site itself, so it is set as each page loads.
      await context.addInitScript((origins: StorageState["origins"]) => {
        const entry = origins.find((item) => item.origin === location.origin);
        if (!entry) return;
        for (const { name, value } of entry.localStorage) {
          if (localStorage.getItem(name) === null) localStorage.setItem(name, value);
        }
      }, state.origins);
    }
    return { cookies: state.cookies.length, origins: state.origins.length };
  }

  /**
   * Opens a sign-in page in the visible browser for the user to sign in themselves, and
   * waits until the address matches `doneUrl` or `doneSelector` appears. Jarvis never
   * sees what was typed.
   */
  async waitForLogin(options: { url: string; doneUrl?: string; doneSelector?: string; timeoutSec: number }) {
    if (!this.appUrl && this.launchOptions().headless) {
      throw new Error(
        this.preferApp
          ? "Signing in needs the browser you can see: open the Jarvis desktop app, then try again."
          : "Signing in needs a visible browser. Restart it with headless false, or set BROWSER_HEADLESS=false."
      );
    }
    if (!options.doneUrl && !options.doneSelector) throw new Error("Give doneUrl or doneSelector so Jarvis knows when you have signed in");
    await this.open(options.url, true);
    const page = this.page!;
    await page.bringToFront().catch(() => {});
    const timeout = options.timeoutSec * 1000;
    try {
      await Promise.race([
        ...(options.doneUrl ? [page.waitForURL((url) => url.toString().includes(options.doneUrl!), { timeout })] : []),
        ...(options.doneSelector ? [page.locator(options.doneSelector).first().waitFor({ state: "visible", timeout })] : [])
      ]);
    } catch {
      throw new Error(`Sign-in did not finish within ${options.timeoutSec} seconds`);
    }
    return { ok: true, url: page.url(), title: await page.title() };
  }

  /**
   * Fills a saved login into the page, only if the page is on the login's own site.
   * The password goes only into a real password field. Nothing typed is returned.
   */
  async autofill(login: { origin: string; username: string; password: string }, options: {
    usernameSelector?: string;
    passwordSelector?: string;
    submit?: boolean;
  }) {
    return this.act("autofill", login.origin, async (page) => {
      let origin: string;
      try {
        origin = new URL(page.url()).origin;
      } catch {
        origin = "";
      }
      if (origin !== login.origin) {
        throw new Error(`This login is only for ${login.origin}; the page is on ${origin || "no site"}. Nothing was filled.`);
      }
      const filled: string[] = [];
      if (login.username) {
        const username = page.locator(options.usernameSelector ?? USERNAME_SELECTOR).first();
        if (await username.count()) {
          await username.fill(login.username, { timeout: 15000 });
          filled.push("username");
        }
      }
      const password = page.locator(options.passwordSelector ?? PASSWORD_SELECTOR).first();
      if (await password.count()) {
        const type = (await password.getAttribute("type"))?.toLowerCase();
        if (type !== "password") throw new Error("The password selector is not a password field. Nothing more was filled.");
        await password.fill(login.password, { timeout: 15000 });
        filled.push("password");
        if (options.submit) await password.press("Enter");
      }
      if (!filled.length) throw new Error("No username or password field found on this page");
      return { ok: true, filled, submitted: Boolean(options.submit && filled.includes("password")), url: page.url() };
    });
  }

  async close() {
    const context = this.context;
    this.context = undefined;
    this.page = undefined;
    if (this.appUrl) {
      // Only let go of the app's browser: closing it would close the app's page.
      this.appUrl = undefined;
      const browser = this.browser;
      this.browser = undefined;
      await browser?.close().catch(() => {});
      return;
    }
    if (context && this.options.profile && this.keeper) {
      const session = (await context.cookies().catch(() => [])).filter((cookie) => cookie.expires === -1);
      this.keeper.save(this.keeperKey(), session);
    }
    await context?.close().catch(() => {});
    await this.browser?.close().catch(() => {});
    this.browser = undefined;
  }
}
