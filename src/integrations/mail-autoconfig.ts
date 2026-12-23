import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import tls from "node:tls";
import { XMLParser } from "fast-xml-parser";
import type { MailServer } from "./mail-accounts.js";

/**
 * Finds the IMAP and SMTP settings for an email address the way Thunderbird's
 * account setup does (comm-central mailnews/base/prefs/content/accountcreation):
 *
 *  1. the provider's own config: https://autoconfig.<domain>/mail/config-v1.1.xml
 *     and https://<domain>/.well-known/autoconfig/mail/config-v1.1.xml
 *  2. Thunderbird's ISP database: https://autoconfig.thunderbird.net/v1.1/<domain>
 *  3. the domain's MX record: if mail is hosted elsewhere (Google Workspace,
 *     Microsoft 365, Zoho...), the ISP database entry for that host
 *  4. DNS SRV records (RFC 6186 / 8314): _imaps._tcp, _submissions._tcp...
 *  5. a guess: imap.<domain>, mail.<domain>, smtp.<domain> on the usual ports,
 *     kept only if a mail server actually answers there
 *
 * Sources 1-4 run together and the first in that order with an answer wins.
 * Only the domain is sent anywhere; the address itself and the password stay here.
 */

export interface AutoconfigResult {
  /** Where the settings came from. */
  source: "preset" | "provider" | "ispdb" | "mx" | "srv" | "guess";
  domain: string;
  provider?: string;
  displayName?: string;
  imap?: MailServer & { starttls?: boolean };
  smtp?: MailServer & { starttls?: boolean };
  /** The sign-in name to use (often the full address). */
  username: string;
  /** The provider only takes OAuth (Microsoft, and Google without an app password). */
  oauthOnly?: boolean;
  notes: string[];
}

type Server = { type: string; host: string; port: number; socket: string; username: string; auth: string[] };

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", isArray: (name) => ["incomingServer", "outgoingServer", "authentication", "emailProvider", "domain"].includes(name) });

const FETCH_TIMEOUT = 8000;

function windowsDns(name: string, type: "MX" | "SRV"): Promise<any[]> {
  if (process.platform !== "win32" || !/^[a-z0-9._-]+$/i.test(name)) return Promise.resolve([]);
  const script = `Resolve-DnsName -Name '${name}' -Type ${type} -DnsOnly -ErrorAction Stop | Where-Object { $_.Type -eq '${type}' } | Select-Object NameExchange,Preference,NameTarget,Port,Priority,Weight | ConvertTo-Json -Compress`;
  return new Promise((resolve) =>
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      if (error) return resolve([]);
      try {
        const parsed = JSON.parse(String(stdout).trim() || "[]");
        resolve(Array.isArray(parsed) ? parsed : [parsed]);
      } catch {
        resolve([]);
      }
    })
  );
}

/**
 * MX records. Node asks the DNS server it found itself, which on some PCs (a local
 * DNS proxy, a VPN) does not answer; Windows' own resolver is asked then instead.
 */
export async function resolveMx(domain: string): Promise<Array<{ exchange: string; priority: number }>> {
  const records = await dns.resolveMx(domain).catch(() => null);
  if (records?.length) return records;
  return (await windowsDns(domain, "MX")).filter((r) => r.NameExchange).map((r) => ({ exchange: String(r.NameExchange), priority: Number(r.Preference) || 0 }));
}

async function resolveSrv(name: string): Promise<Array<{ name: string; port: number; priority: number; weight: number }>> {
  const records = await dns.resolveSrv(name).catch(() => null);
  if (records?.length) return records;
  return (await windowsDns(name, "SRV")).filter((r) => r.NameTarget).map((r) => ({ name: String(r.NameTarget), port: Number(r.Port), priority: Number(r.Priority) || 0, weight: Number(r.Weight) || 0 }));
}

async function fetchText(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), redirect: "follow", headers: { "User-Agent": "NekoSune-Jarvis/0.1 (self-hosted assistant)", Accept: "application/xml, text/xml" } });
    if (!response.ok) return undefined;
    const text = await response.text();
    return /<clientConfig/i.test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** Fills Thunderbird's placeholders (%EMAILADDRESS%, %EMAILLOCALPART%, %EMAILDOMAIN%). */
function fill(value: string, email: string) {
  const [local, domain] = email.split("@");
  return value.replace(/%EMAILADDRESS%/gi, email).replace(/%EMAILLOCALPART%/gi, local).replace(/%EMAILDOMAIN%/gi, domain);
}

/** Reads a Thunderbird clientConfig (config-v1.1.xml) document. */
export function parseClientConfig(xml: string, email: string) {
  const doc = parser.parse(xml);
  const provider = doc?.clientConfig?.emailProvider?.[0];
  if (!provider) return undefined;
  const servers = (list: any[] | undefined): Server[] =>
    (list ?? []).map((s) => ({
      type: String(s["@type"] ?? "").toLowerCase(),
      host: fill(String(s.hostname ?? ""), email),
      port: Number(s.port) || 0,
      socket: String(s.socketType ?? "plain").toUpperCase(),
      username: fill(String(s.username ?? "%EMAILADDRESS%"), email),
      auth: (s.authentication ?? []).map((a: unknown) => String(a))
    })).filter((s) => s.host && s.port);
  return {
    id: String(provider["@id"] ?? ""),
    displayName: provider.displayName ? String(provider.displayName) : undefined,
    domains: (provider.domain ?? []).map((d: unknown) => String(d).toLowerCase()),
    incoming: servers(provider.incomingServer),
    outgoing: servers(provider.outgoingServer)
  };
}

const PASSWORD_AUTH = /password-(cleartext|encrypted)|plain|secure/i;

/** Picks the best IMAP and SMTP server: password sign-in, then TLS from the start. */
function choose(config: NonNullable<ReturnType<typeof parseClientConfig>>, source: AutoconfigResult["source"], domain: string): AutoconfigResult | undefined {
  const rank = (s: Server) => (s.socket === "SSL" ? 0 : s.socket === "STARTTLS" ? 1 : 3) + (s.auth.length && !s.auth.some((a) => PASSWORD_AUTH.test(a)) ? 10 : 0);
  const imap = config.incoming.filter((s) => s.type === "imap").sort((a, b) => rank(a) - rank(b))[0];
  const smtp = config.outgoing.filter((s) => s.type === "smtp").sort((a, b) => rank(a) - rank(b))[0];
  if (!imap && !smtp) return undefined;
  const server = (s?: Server) => (s ? { host: s.host, port: s.port, secure: s.socket === "SSL", starttls: s.socket === "STARTTLS" } : undefined);
  const all = [imap, smtp].filter(Boolean) as Server[];
  const oauthOnly = all.length > 0 && all.every((s) => s.auth.length > 0 && !s.auth.some((a) => PASSWORD_AUTH.test(a)));
  const notes: string[] = [];
  if (oauthOnly) notes.push(`${config.displayName ?? "This provider"} only allows a browser sign-in (OAuth) for mail apps, not a password.`);
  else if (all.some((s) => s.auth.some((a) => /oauth2/i.test(a)))) notes.push("If your normal password is refused, make an app password in your account's security settings and use that.");
  if (all.some((s) => s.socket === "PLAIN")) notes.push("Warning: this server is set up without encryption.");
  return { source, domain, provider: config.id || undefined, displayName: config.displayName, imap: server(imap), smtp: server(smtp), username: (imap ?? smtp)!.username, oauthOnly, notes };
}

/** Registrable part of a host name: aspmx.l.google.com -> google.com, mx.example.co.uk -> example.co.uk. */
export function baseDomain(host: string) {
  const parts = host.toLowerCase().replace(/\.$/, "").split(".");
  if (parts.length <= 2) return parts.join(".");
  const secondLevel = /^(co|com|net|org|ac|gov|edu|ltd|plc|me|ne|or|gr)$/;
  const keep = secondLevel.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-keep).join(".");
}

async function fromProvider(domain: string, email: string) {
  for (const url of [`https://autoconfig.${domain}/mail/config-v1.1.xml`, `https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`]) {
    const xml = await fetchText(url);
    const config = xml && parseClientConfig(xml, email);
    const result = config && choose(config, "provider", domain);
    if (result) return result;
  }
  return undefined;
}

async function fromIspdb(domain: string, email: string, source: "ispdb" | "mx" = "ispdb") {
  const xml = await fetchText(`https://autoconfig.thunderbird.net/v1.1/${encodeURIComponent(domain)}`);
  const config = xml && parseClientConfig(xml, email);
  return config ? choose(config, source, domain) : undefined;
}

async function fromMx(domain: string, email: string) {
  const records = await resolveMx(domain);
  const best = records.sort((a, b) => a.priority - b.priority)[0];
  if (!best) return undefined;
  const mxBase = baseDomain(best.exchange);
  if (mxBase === domain) return undefined;
  const result = await fromIspdb(mxBase, email, "mx");
  if (result) result.notes.unshift(`Your mail for ${domain} is hosted by ${result.displayName ?? mxBase}.`);
  return result;
}

async function fromSrv(domain: string, email: string): Promise<AutoconfigResult | undefined> {
  const lookup = async (name: string) => {
    const records = await resolveSrv(`${name}.${domain}`);
    const best = records.filter((r) => r.name && r.name !== ".").sort((a, b) => a.priority - b.priority || b.weight - a.weight)[0];
    return best ? { host: best.name.replace(/\.$/, ""), port: best.port } : undefined;
  };
  const [imaps, imap, submissions, submission] = await Promise.all([lookup("_imaps._tcp"), lookup("_imap._tcp"), lookup("_submissions._tcp"), lookup("_submission._tcp")]);
  const incoming = imaps ? { ...imaps, secure: true } : imap ? { ...imap, secure: false, starttls: true } : undefined;
  const outgoing = submissions ? { ...submissions, secure: true } : submission ? { ...submission, secure: false, starttls: true } : undefined;
  if (!incoming && !outgoing) return undefined;
  return { source: "srv", domain, imap: incoming, smtp: outgoing, username: email, notes: [] };
}

/** Connects and reads the greeting: "* OK" for IMAP, "220" for SMTP. */
export function probe(host: string, port: number, secure: boolean, expect: RegExp, timeout = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    const socket: net.Socket = secure ? tls.connect({ host, port, servername: host, timeout }) : net.connect({ host, port, timeout });
    socket.setEncoding("utf8");
    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.includes("\n")) finish(expect.test(buffer));
    });
    socket.on("timeout", () => finish(false));
    socket.on("error", () => finish(false));
    socket.on("end", () => finish(false));
  });
}

async function guess(domain: string, email: string): Promise<AutoconfigResult | undefined> {
  const first = async (candidates: Array<[string, number, boolean]>, expect: RegExp) => {
    const results = await Promise.all(candidates.map(async ([host, port, secure]) => ((await probe(host, port, secure, expect)) ? { host, port, secure, starttls: !secure } : undefined)));
    return results.find(Boolean);
  };
  const hosts = (prefixes: string[]) => [...prefixes.map((p) => `${p}.${domain}`), domain];
  const imap = await first(hosts(["imap", "mail"]).flatMap((h): Array<[string, number, boolean]> => [[h, 993, true], [h, 143, false]]), /^\* OK/im);
  const smtp = await first(hosts(["smtp", "mail"]).flatMap((h): Array<[string, number, boolean]> => [[h, 465, true], [h, 587, false]]), /^220/m);
  if (!imap && !smtp) return undefined;
  return { source: "guess", domain, imap, smtp, username: email, notes: ["Found by trying the usual server names; check the sign-in works with Save and test."] };
}

/** Finds the settings for an address. Presets are checked first, without going online. */
export async function autoconfig(email: string, presets: Record<string, { label: string; domains?: string[]; imap?: MailServer; smtp: MailServer; note?: string }> = {}): Promise<AutoconfigResult> {
  const address = email.trim().toLowerCase();
  const match = /^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/.exec(address);
  if (!match) throw new Error("Type the full email address first, like name@example.com");
  const domain = match[1];
  for (const [id, preset] of Object.entries(presets)) {
    if (preset.domains?.includes(domain)) return { source: "preset", domain, provider: id, displayName: preset.label, imap: preset.imap, smtp: preset.smtp, username: email.trim(), notes: preset.note ? [preset.note] : [] };
  }
  const microsoft = /^(outlook|hotmail|live|msn|passport)\.[a-z.]+$/.test(domain) || (await resolveMx(domain)).some((r) => /\.(protection\.outlook\.com|outlook\.com)$/i.test(r.exchange));
  if (microsoft) {
    return {
      source: "mx", domain, displayName: "Microsoft (Outlook.com / Microsoft 365)",
      imap: { host: "outlook.office365.com", port: 993, secure: true }, smtp: { host: "smtp.office365.com", port: 587, secure: false, starttls: true },
      username: email.trim(), oauthOnly: true,
      notes: ["Microsoft turned off password sign-in for mail apps: this account needs the Microsoft sign-in (OAuth), which is coming with the Microsoft connection."]
    };
  }
  // Like Thunderbird: start the online lookups together, take them in priority order.
  const attempts = [fromProvider(domain, email.trim()), fromIspdb(domain, email.trim()), fromMx(domain, email.trim()), fromSrv(domain, email.trim())];
  for (const attempt of attempts) {
    const result = await attempt.catch(() => undefined);
    if (result) return result;
  }
  const guessed = await guess(domain, email.trim());
  if (guessed) return guessed;
  throw new Error(`Could not find mail settings for ${domain}. Choose "Custom server" and type them in; your provider's help pages list them.`);
}
