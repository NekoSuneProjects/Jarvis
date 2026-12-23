import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { BrowserAutomation, loginOrigin, type SessionCookieKeeper, type StorageState } from "../browser/automation.js";
import { config } from "../config.js";
import type { SecretVault } from "../security/secret-vault.js";
import { workspacePath } from "../utils/workspace-path.js";
import { defineTool, type JarvisPlugin } from "./plugin-registry.js";

const NAME = /^[\w.-]{1,60}$/;
const name = z.string().regex(NAME, "Use letters, numbers, dots, - and _");

export const SESSION_PREFIX = "browser.session.";
export const LOGIN_PREFIX = "browser.login.";
export const PROFILE_COOKIES_PREFIX = "browser.profile-cookies.";

export interface SavedLogin {
  origin: string;
  username: string;
  password: string;
}

/** Saved browser logins (for autofill) and sessions (cookies), kept encrypted in the vault. */
export class BrowserVault implements SessionCookieKeeper {
  constructor(private readonly vault: SecretVault) {}

  load(key: string): StorageState["cookies"] {
    const text = this.vault.get(PROFILE_COOKIES_PREFIX + key);
    return text ? JSON.parse(text) : [];
  }

  save(key: string, cookies: StorageState["cookies"]) {
    if (cookies.length) this.vault.set(PROFILE_COOKIES_PREFIX + key, JSON.stringify(cookies));
    else this.vault.delete(PROFILE_COOKIES_PREFIX + key);
  }

  private names(prefix: string): string[] {
    return (this.vault.list() as Array<{ name: string }>)
      .map((item) => item.name)
      .filter((item) => item.startsWith(prefix))
      .map((item) => item.slice(prefix.length));
  }

  saveLogin(loginName: string, url: string, username: string, password: string) {
    if (!NAME.test(loginName)) throw new Error("Login names use letters, numbers, dots, - and _");
    if (!password) throw new Error("A password is required");
    const login: SavedLogin = { origin: loginOrigin(url), username, password };
    this.vault.set(LOGIN_PREFIX + loginName, JSON.stringify(login));
    return { name: loginName, origin: login.origin };
  }

  login(loginName: string): SavedLogin {
    const text = this.vault.get(LOGIN_PREFIX + loginName);
    if (!text) throw new Error(`No saved login called "${loginName}"`);
    return JSON.parse(text) as SavedLogin;
  }

  /** Names and sites only: never the username or password. */
  logins() {
    return this.names(LOGIN_PREFIX).map((loginName) => ({ name: loginName, origin: this.login(loginName).origin }));
  }

  deleteLogin(loginName: string) {
    return this.vault.delete(LOGIN_PREFIX + loginName);
  }

  saveSession(sessionName: string, state: StorageState) {
    this.vault.set(SESSION_PREFIX + sessionName, JSON.stringify({ savedAt: new Date().toISOString(), state }));
  }

  session(sessionName: string): { savedAt: string; state: StorageState } {
    const text = this.vault.get(SESSION_PREFIX + sessionName);
    if (!text) throw new Error(`No saved session called "${sessionName}"`);
    return JSON.parse(text);
  }

  sessions() {
    return this.names(SESSION_PREFIX).map((sessionName) => {
      const { savedAt, state } = this.session(sessionName);
      const sites = [...new Set(state.cookies.map((cookie) => cookie.domain.replace(/^\./, "")))].sort();
      return { name: sessionName, savedAt, sites, cookies: state.cookies.length };
    });
  }

  deleteSession(sessionName: string) {
    return this.vault.delete(SESSION_PREFIX + sessionName);
  }
}

/** The site a page belongs to, for keeping its cookies: example.com, or bbc.co.uk. */
export function siteOf(url:string):string{
  const labels=new URL(url).hostname.split(".");
  if(labels.length<=2 || /^\d+$/.test(labels.at(-1)!)) return labels.join(".");
  // Short second-level parts such as co.uk or com.au belong with the name before them.
  const keep=labels.at(-1)!.length===2 && labels.at(-2)!.length<=3 ? 3 : 2;
  return labels.slice(-keep).join(".");
}

/** The search page for a query, from BROWSER_SEARCH_URL (%s is the query). */
export function searchPageUrl(query:string,template=config.browser.searchUrl):string{
  const encoded=encodeURIComponent(query.trim());
  return template.includes("%s")?template.replace("%s",encoded):`${template}${encoded}`;
}

export function createBrowserPlugin(browser:BrowserAutomation,vault?:BrowserVault):JarvisPlugin{
  const needVault=()=>{
    if(!vault) throw new Error("The secret vault is not available");
    return vault;
  };
  const saveSession=async (sessionName:string,domain?:string)=>{
    const state=await browser.exportState(domain);
    needVault().saveSession(sessionName,state);
    return {ok:true,name:sessionName,cookies:state.cookies.length,origins:state.origins.length};
  };

  return {
    id:"browser",
    name:"Browser",
    version:"0.3.0",
    description:"Playwright browser automation in Chrome, Edge, Chromium or Firefox, with saved profiles, sessions and safe login autofill.",
    tools:[
      defineTool({
        name:"browser.search",
        description:"Search the web in the browser the user can see (the Jarvis app's built-in browser), and read the results page. Use when the user asks to search for something or look something up.",
        capability:"browser.navigate",
        input:z.object({query:z.string().min(1).max(400),limit:z.number().int().min(1).max(20).default(8)}),
        async execute(value){
          const opened=await browser.open(searchPageUrl(value.query));
          const found=await browser.results(value.limit).catch((error:unknown)=>({results:[],error:error instanceof Error?error.message:String(error)}));
          // The page text too, for answers shown on the results page itself (weather, sums, quick facts).
          const page=await browser.read().catch(()=>undefined);
          return {...opened,results:found.results,resultsError:"error" in found?found.error:undefined,text:page?.text.slice(0,found.results.length?3000:6000),
            note:"The page is open in the user's browser. Answer from these results and name the sites; use browser.read_result to read one."};
        }
      }),
      defineTool({
        name:"browser.read_result",
        description:"Open one result of the last browser.search (by number, from 1) or any address in the visible browser, and read the page, to answer from it.",
        capability:"browser.navigate",
        input:z.object({result:z.number().int().min(1).max(30).optional(),url:z.string().url().optional()}),
        async execute(value){
          let url=value.url;
          if(!url){
            const found=await browser.results(30);
            url=found.results[(value.result??1)-1]?.url;
            if(!url) throw new Error("No such result on the page shown now");
          }
          await browser.open(url);
          const page=await browser.read();
          return {url:page.url,title:page.title,text:page.text.slice(0,12000)};
        }
      }),
      defineTool({
        name:"browser.open",
        description:"Navigate the automation browser to a URL, optionally in a new tab.",
        capability:"browser.navigate",
        input:z.object({url:z.string().url(),newTab:z.boolean().default(false)}),
        async execute(value){
          return browser.open(value.url,value.newTab);
        }
      }),
      {
        name:"browser.tabs",
        description:"List open automation browser tabs.",
        capability:"browser.read",
        async execute(){return browser.tabs();}
      },
      defineTool({
        name:"browser.tab.switch",
        description:"Switch the active browser tab by zero-based index.",
        capability:"browser.navigate",
        input:z.object({index:z.number().int().min(0)}),
        async execute(value){
          return browser.switchTab(value.index);
        }
      }),
      defineTool({
        name:"browser.tab.close",
        description:"Close a browser tab.",
        capability:"browser.navigate",
        input:z.object({index:z.number().int().min(0).optional()}),
        async execute(value){
          return browser.closeTab(value.index);
        }
      }),
      {
        name:"browser.read",
        description:"Read visible text from the active page.",
        capability:"browser.read",
        async execute(){return browser.read();}
      },
      defineTool({
        name:"browser.go",
        description:"Go back, forward or reload in the active tab.",
        capability:"browser.navigate",
        input:z.object({direction:z.enum(["back","forward","reload"])}),
        async execute(value){
          return browser.go(value.direction);
        }
      }),
      defineTool({
        name:"browser.click",
        description:"Click a CSS selector on the active page.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1)}),
        async execute(value){
          return browser.click(value.selector);
        }
      }),
      defineTool({
        name:"browser.type",
        description:"Type into a CSS selector. Not for passwords: use browser.autofill.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1),text:z.string(),clear:z.boolean().default(true)}),
        async execute(value){
          return browser.type(value.selector,value.text,value.clear);
        }
      }),
      defineTool({
        name:"browser.select",
        description:"Select an option in a select element.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1),value:z.string()}),
        async execute(value){
          return browser.select(value.selector,value.value);
        }
      }),
      defineTool({
        name:"browser.check",
        description:"Check or uncheck a checkbox/radio locator.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1),checked:z.boolean().default(true)}),
        async execute(value){
          return browser.check(value.selector,value.checked);
        }
      }),
      defineTool({
        name:"browser.upload",
        description:"Upload workspace files to a file input.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1),files:z.array(z.string()).min(1)}),
        async execute(value){
          const files=value.files.map(workspacePath);
          return browser.upload(value.selector,files);
        }
      }),
      defineTool({
        name:"browser.download",
        description:"Click a selector and save its download into the Jarvis workspace downloads folder.",
        capability:"browser.interact",
        input:z.object({selector:z.string().min(1),folder:z.string().default("downloads")}),
        async execute(value){
          return browser.downloadClick(value.selector,workspacePath(value.folder));
        }
      }),
      defineTool({
        name:"browser.screenshot",
        description:"Capture the active browser page.",
        capability:"browser.read",
        input:z.object({filename:z.string().default("browser.png"),fullPage:z.boolean().default(false)}),
        async execute(value){
          const output=path.resolve(config.dataDir,"screenshots",path.basename(value.filename));
          await fs.mkdir(path.dirname(output),{recursive:true});
          return browser.screenshot(output,value.fullPage);
        }
      }),

      // ---------------------------------------------------------------- profiles
      defineTool({
        name:"browser.profiles",
        description:"List browser profiles (each keeps its own cookies and sign-ins) and which is in use.",
        capability:"browser.read",
        input:z.object({}),
        async execute(){return browser.profiles();}
      }),
      defineTool({
        name:"browser.restart",
        description:"Restart the automation browser with another profile, engine (chromium or firefox) or visibility. An empty profile keeps nothing.",
        capability:"browser.interact",
        input:z.object({
          profile:z.string().optional().describe("Profile name such as work; empty string for a throwaway one"),
          engine:z.enum(["chromium","firefox"]).optional(),
          headless:z.boolean().optional().describe("false shows the window")
        }),
        async execute(value){return browser.restart(value);}
      }),
      defineTool({
        name:"browser.profile.delete",
        description:"Delete a browser profile and everything it stored.",
        capability:"browser.interact",
        input:z.object({profile:z.string().min(1)}),
        async execute(value){return browser.deleteProfile(value.profile);}
      }),

      // ---------------------------------------------------------------- cookies and sessions
      defineTool({
        name:"browser.cookies",
        description:"List the browser's cookies (names, sites and expiry; never their values), optionally for one site.",
        capability:"browser.read",
        input:z.object({domain:z.string().optional().describe("Such as github.com")}),
        async execute(value){return browser.cookies(value.domain);}
      }),
      defineTool({
        name:"browser.cookies.clear",
        description:"Delete the browser's cookies, or only one site's. This signs out of those sites.",
        capability:"browser.interact",
        input:z.object({domain:z.string().optional()}),
        async execute(value){return browser.clearCookies(value.domain);}
      }),
      defineTool({
        name:"browser.login",
        description:"Open a sign-in page in the visible browser for the user to sign in themselves, wait until they have, and optionally save the session. Jarvis never sees what they type.",
        capability:"browser.session",
        input:z.object({
          url:z.string().url(),
          doneUrl:z.string().optional().describe("Part of the address once signed in, such as /dashboard"),
          doneSelector:z.string().optional().describe("Something that appears once signed in, such as the account menu"),
          timeoutSec:z.number().int().min(10).max(900).default(300),
          saveAs:name.optional().describe("Save the signed-in session under this name")
        }),
        async execute(value){
          const result=await browser.waitForLogin(value);
          if(!value.saveAs) return result;
          const site=siteOf(result.url);
          return {...result,session:await saveSession(value.saveAs,site)};
        }
      }),
      defineTool({
        name:"browser.session.save",
        description:"Save the browser's cookies and site storage (optionally one site's) under a name, encrypted, to restore later.",
        capability:"browser.session",
        input:z.object({name,domain:z.string().optional()}),
        async execute(value){return saveSession(value.name,value.domain);}
      }),
      defineTool({
        name:"browser.session.load",
        description:"Restore a saved browser session, signing back in to its sites.",
        capability:"browser.session",
        input:z.object({name}),
        async execute(value){
          return {ok:true,name:value.name,...(await browser.importState(needVault().session(value.name).state))};
        }
      }),
      defineTool({
        name:"browser.sessions",
        description:"List saved browser sessions and their sites.",
        capability:"browser.read",
        input:z.object({}),
        async execute(){return needVault().sessions();}
      }),
      defineTool({
        name:"browser.session.delete",
        description:"Delete a saved browser session.",
        capability:"browser.session",
        input:z.object({name}),
        async execute(value){return {ok:needVault().deleteSession(value.name)};}
      }),

      // ---------------------------------------------------------------- autofill
      defineTool({
        name:"browser.logins",
        description:"List saved logins that can be autofilled: their names and sites only.",
        capability:"browser.read",
        input:z.object({}),
        async execute(){return needVault().logins();}
      }),
      defineTool({
        name:"browser.autofill",
        description:"Fill a saved login's username and password into the current page. Only works on the site the login was saved for. The values are never shown.",
        capability:"browser.autofill",
        input:z.object({
          login:name.describe("A name from browser.logins"),
          usernameSelector:z.string().optional(),
          passwordSelector:z.string().optional(),
          submit:z.boolean().default(false).describe("Press Enter in the password field afterwards")
        }),
        async execute(value){
          return browser.autofill(needVault().login(value.login),value);
        }
      })
    ]
  };
}
