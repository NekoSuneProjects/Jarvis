/**
 * Live game data for the game helper: Star Citizen (RSI status, comm-links,
 * ships, pledge store, CCU paths, Star-Hangar listings, UEX prices), Warframe
 * (world state, item drops) and any game's wiki.
 */

const UA = "NekoSune-Jarvis/0.1 (self-hosted assistant)";
const cache = new Map<string, { at: number; value: unknown }>();

async function fetchText(url: string, ttlMs: number, timeoutMs = 25_000): Promise<string> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as string;
  const response = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, text/html;q=0.9" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  const text = await response.text();
  cache.set(url, { at: Date.now(), value: text });
  return text;
}

const fetchJson = async <T = any>(url: string, ttlMs: number, timeoutMs?: number): Promise<T> => JSON.parse(await fetchText(url, ttlMs, timeoutMs)) as T;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Lower case words only, for comparing names. */
export const simple = (text: string) => text.toLowerCase().replace(/['’™®]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** How many single-letter edits turn one word into another. */
export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[b.length];
}

/** Best match for `wanted` among names: exact, then starts with, then contains (shortest wins). */
export function bestMatch<T>(items: T[], wanted: string, name: (item: T) => string): T | undefined {
  const w = simple(wanted);
  if (!w) return undefined;
  const named = items.map((item) => ({ item, n: simple(name(item)) }));
  const pick = (list: typeof named) => list.sort((a, b) => a.n.length - b.n.length)[0]?.item;
  return (
    named.find((x) => x.n === w)?.item ??
    pick(named.filter((x) => x.n.startsWith(w))) ??
    pick(named.filter((x) => x.n.includes(w))) ??
    pick(named.filter((x) => w.split(" ").every((word) => x.n.includes(word)))) ??
    // a small misspelling, such as quantanium for Quantainium
    named
      .map((x) => ({ ...x, d: Math.min(...x.n.split(" ").map((part) => editDistance(part, w)), editDistance(x.n, w)) }))
      .filter((x) => w.length >= 5 && x.d <= Math.max(1, Math.floor(w.length / 5)))
      .sort((a, b) => a.d - b.d || a.n.length - b.n.length)[0]?.item
  );
}

const stripHtml = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

// ------------------------------------------------------------ Star Citizen

export async function rsiStatus() {
  const data = await fetchJson<any>("https://status.robertsspaceindustries.com/index.json", 2 * MINUTE);
  return {
    overall: data.summaryStatus as string,
    systems: (data.systems ?? []).map((s: any) => ({ name: s.name, status: s.status, issues: (s.unresolvedIssues ?? []).map((i: any) => i.title ?? i.name ?? String(i)) })),
    page: "https://status.robertsspaceindustries.com"
  };
}

export async function rsiNews(limit = 10) {
  const data = await fetchJson<any>(`https://api.star-citizen.wiki/api/v2/comm-links?limit=${Math.min(30, limit)}`, 30 * MINUTE);
  return (data.data ?? []).slice(0, limit).map((c: any) => ({
    title: c.title,
    channel: c.channel,
    category: c.category,
    url: c.rsi_url,
    summary: String(c.translations?.en_EN ?? "").replace(/\s+/g, " ").slice(0, 300)
  }));
}

export interface ShipSku {
  title: string;
  price: number;
  discounted?: number | null;
  warbond: boolean;
  package: boolean;
  available: boolean;
  url?: string | null;
  upgrade: boolean;
}

export interface Ship {
  name: string;
  slug: string;
  manufacturer?: string;
  role?: string;
  career?: string;
  status?: string;
  msrp?: number | null;
  warbond?: number | null;
  pledgeUrl?: string;
  cargo?: number;
  crew?: { min?: number; max?: number };
  loaners: string[];
  skus: ShipSku[];
  ingame: { buy: { price: number; where: string }[]; rent: { price: number; where: string }[] };
}

function toShip(d: any): Ship {
  const prices = (list: any[]) =>
    (list ?? [])
      .map((p: any) => ({ price: Number(p.price ?? p.price_buy ?? p.price_rent ?? 0), where: String(p.terminal_name ?? p.terminal ?? p.location ?? "") }))
      .filter((p) => p.price > 0)
      .sort((a, b) => a.price - b.price)
      .slice(0, 5);
  return {
    name: d.shipmatrix_name || d.name,
    slug: d.slug,
    manufacturer: d.manufacturer?.name,
    role: d.role?.en_EN ?? d.role,
    career: d.career?.en_EN ?? d.career,
    status: d.production_status?.en_EN ?? d.production_status,
    msrp: d.msrp,
    warbond: d.warbond_price,
    pledgeUrl: d.pledge_url,
    cargo: d.cargo_capacity,
    crew: d.crew,
    loaners: (d.loaner ?? []).map((l: any) => l.name ?? String(l)),
    skus: (d.skus ?? []).map((s: any) => ({
      title: s.title,
      price: Number(s.price),
      discounted: s.discounted_price,
      warbond: Boolean(s.is_warbond),
      package: Boolean(s.is_package),
      available: Boolean(s.available),
      url: s.url,
      upgrade: s.source === "upgrade_api"
    })),
    ingame: { buy: prices(d.uex_prices?.purchase), rent: prices(d.uex_prices?.rental) }
  };
}

/** Every ship and vehicle, from the Star Citizen wiki (pledge prices, store items, loaners). */
export async function allShips(): Promise<Ship[]> {
  const first = await fetchJson<any>("https://api.star-citizen.wiki/api/v2/vehicles?limit=50&page=1", 12 * HOUR, 60_000);
  const pages = Number(first.meta?.last_page ?? 1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      fetchJson<any>(`https://api.star-citizen.wiki/api/v2/vehicles?limit=50&page=${i + 2}`, 12 * HOUR, 60_000).catch(() => ({ data: [] }))
    )
  );
  return [first, ...rest].flatMap((page) => (page.data ?? []).map(toShip));
}

export async function findShip(name: string): Promise<Ship | undefined> {
  return bestMatch(await allShips(), name, (s) => s.name);
}

/** Whether a store item gives Lifetime Insurance, as far as its title says. */
export const insurance = (title: string) => (/\bLTI\b|lifetime/i.test(title) ? "LTI" : title.match(/(\d+)[ -]Year/i)?.[0] ?? undefined);

/** Ships on sale in the RSI pledge store now (standalone, warbond, packages). */
export async function storeShips(filter?: { lti?: boolean; warbond?: boolean }) {
  const ships = await allShips();
  return ships
    .flatMap((ship) =>
      ship.skus
        .filter((s) => s.available && !s.upgrade && s.price > 0 && !/customi[sz]ation|paint|skin/i.test(s.title))
        .map((s) => ({ ship: ship.name, item: s.title, price: s.discounted ?? s.price, warbond: s.warbond, package: s.package, insurance: insurance(s.title), url: s.url }))
    )
    .filter((s) => (filter?.lti ? s.insurance === "LTI" : true) && (filter?.warbond ? s.warbond : true))
    .sort((a, b) => a.price - b.price);
}

export interface CcuStep {
  from: string;
  to: string;
  cost: number;
  note: string;
}

/**
 * The cheapest way up from one ship to another with CCUs. A normal CCU costs the
 * difference in pledge price, so the order only matters when a ship in between
 * has a cheaper (warbond or sale) upgrade on offer: each of those saves its
 * discount. Prices are estimates: check them in the RSI store before buying.
 */
export function ccuPath(ships: Ship[], fromName: string, toName: string) {
  const from = bestMatch(ships, fromName, (s) => s.name);
  const to = bestMatch(ships, toName, (s) => s.name);
  if (!from?.msrp) throw new Error(`No pledge price known for "${fromName}".`);
  if (!to?.msrp) throw new Error(`No pledge price known for "${toName}".`);
  if (to.msrp <= from.msrp) throw new Error(`${to.name} ($${to.msrp}) does not cost more than ${from.name} ($${from.msrp}), so there is nothing to upgrade.`);
  const saving = (ship: Ship) => {
    const offers = ship.skus.filter((s) => s.available && (s.warbond || (s.discounted != null && s.discounted < s.price)));
    const best = Math.min(...offers.map((s) => s.discounted ?? s.price));
    return Number.isFinite(best) && ship.msrp ? Math.max(0, ship.msrp - best) : 0;
  };
  const between = ships
    .filter((s) => s.msrp && s.msrp > from.msrp! && s.msrp < to.msrp! && saving(s) > 0)
    .sort((a, b) => a.msrp! - b.msrp!);
  const stops = [...between, to];
  const steps: CcuStep[] = [];
  let at = from;
  for (const stop of stops) {
    const save = saving(stop);
    steps.push({ from: at.name, to: stop.name, cost: stop.msrp! - at.msrp! - save, note: save ? `warbond or sale upgrade, saves about $${save}` : "standard upgrade" });
    at = stop;
  }
  const direct = to.msrp - from.msrp;
  const total = steps.reduce((sum, s) => sum + s.cost, 0);
  return { from: from.name, to: to.name, direct, total, saves: direct - total, steps, note: "Estimated from pledge and warbond prices on the Star Citizen wiki. Warbond upgrades need new money (no store credit). Check each price in the RSI store before buying." };
}

/** Grey-market listings on star-hangar.com (ships, packages, upgrades from other players). */
export async function starHangar(query: string, limit = 10) {
  const html = await fetchText(`https://star-hangar.com/catalogsearch/result/?q=${encodeURIComponent(query)}`, 30 * MINUTE);
  return parseStarHangar(html).slice(0, limit);
}

export function parseStarHangar(html: string) {
  return html
    .split(/<div class="product-item-info"/)
    .slice(1)
    .map((block) => {
      const link = block.match(/class="product-item-link"\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      const price = block.match(/data-price-amount="([\d.]+)"/);
      const seller = block.match(/class="seller-name"><a[^>]*>([^<]+)</);
      const details = [...block.matchAll(/class="attribute-value">([^<]+)</g)].map((m) => stripHtml(m[1]));
      if (!link || !price) return undefined;
      const name = stripHtml(link[2]);
      return { name, price: Number(price[1]), currency: "USD", seller: seller?.[1].trim(), details, insurance: insurance(`${name} ${details.join(" ")}`), url: link[1] };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => a.price - b.price);
}

/** Where to sell or buy a commodity or ore in Star Citizen, from UEX. */
export async function commodityPrices(name: string, limit = 5) {
  const [refined, raw] = await Promise.all([
    fetchJson<any>("https://api.uexcorp.space/2.0/commodities_prices_all", 20 * MINUTE, 60_000).catch(() => ({ data: [] })),
    fetchJson<any>("https://api.uexcorp.space/2.0/commodities_raw_prices_all", 20 * MINUTE, 60_000).catch(() => ({ data: [] }))
  ]);
  const rows: any[] = [...(refined.data ?? []), ...(raw.data ?? [])];
  const names = [...new Set(rows.map((r) => String(r.commodity_name)))];
  let matched = names.filter((n) => simple(n).includes(simple(name)));
  if (!matched.length) {
    const close = bestMatch(names, name, (n) => n);
    if (close) matched = names.filter((n) => simple(n).includes(simple(close).replace(/ (raw|ore)$/, "")));
  }
  if (!matched.length) throw new Error(`UEX has no commodity called "${name}".`);
  return matched.slice(0, 3).map((commodity) => {
    const mine = rows.filter((r) => r.commodity_name === commodity);
    return {
      commodity,
      sell: mine.filter((r) => r.price_sell > 0).sort((a, b) => b.price_sell - a.price_sell).slice(0, limit).map((r) => ({ where: r.terminal_name, price: r.price_sell, demandScu: r.scu_buy || undefined })),
      buy: mine.filter((r) => r.price_buy > 0).sort((a, b) => a.price_buy - b.price_buy).slice(0, limit).map((r) => ({ where: r.terminal_name, price: r.price_buy, stockScu: r.scu_sell_stock || undefined }))
    };
  });
}

/** Where to buy or sell an item (armour, weapons, components) in Star Citizen, from UEX. */
export async function itemPrices(name: string, limit = 8) {
  const data = await fetchJson<any>("https://api.uexcorp.space/2.0/items_prices_all", HOUR, 90_000);
  const rows: any[] = data.data ?? [];
  const item = bestMatch([...new Set(rows.map((r) => String(r.item_name)))], name, (n) => n);
  if (!item) throw new Error(`UEX has no shop item called "${name}".`);
  const mine = rows.filter((r) => r.item_name === item);
  return {
    item,
    buy: mine.filter((r) => r.price_buy > 0).sort((a, b) => a.price_buy - b.price_buy).slice(0, limit).map((r) => ({ where: r.terminal_name, price: r.price_buy })),
    sell: mine.filter((r) => r.price_sell > 0).sort((a, b) => b.price_sell - a.price_sell).slice(0, limit).map((r) => ({ where: r.terminal_name, price: r.price_sell }))
  };
}

// ------------------------------------------------------------ Warframe

export async function warframeStatus(platform = "pc") {
  const w = await fetchJson<any>(`https://api.warframestat.us/${platform}?language=en`, 2 * MINUTE);
  const cycle = (c: any) => (c ? { state: c.state, left: c.timeLeft } : undefined);
  return {
    cetus: cycle(w.cetusCycle),
    vallis: cycle(w.vallisCycle),
    cambion: cycle(w.cambionCycle),
    sortie: w.sortie ? { boss: w.sortie.boss, faction: w.sortie.faction, missions: (w.sortie.variants ?? []).map((v: any) => `${v.missionType} on ${v.node} (${v.modifier})`) } : undefined,
    archon: w.archonHunt ? { boss: w.archonHunt.boss, missions: (w.archonHunt.missions ?? []).map((m: any) => `${m.type} on ${m.node}`) } : undefined,
    baro: w.voidTrader ? { active: w.voidTrader.active, where: w.voidTrader.location, arrives: w.voidTrader.startString, leaves: w.voidTrader.endString, items: (w.voidTrader.inventory ?? []).map((i: any) => `${i.item} (${i.ducats} ducats, ${i.credits} credits)`) } : undefined,
    steelPath: w.steelPath?.currentReward?.name,
    fissures: (w.fissures ?? []).filter((f: any) => !f.expired).map((f: any) => `${f.tier} ${f.missionType} on ${f.node}${f.isHard ? " (Steel Path)" : ""}${f.isStorm ? " (Void Storm)" : ""}, ${f.eta}`).slice(0, 15),
    alerts: (w.alerts ?? []).map((a: any) => `${a.mission?.type} on ${a.mission?.node}: ${a.mission?.reward?.asString ?? ""}`),
    invasions: (w.invasions ?? []).filter((i: any) => !i.completed).map((i: any) => `${i.node}: ${i.attackerReward?.asString || ""} / ${i.defenderReward?.asString || ""}`.trim()).slice(0, 8),
    news: (w.news ?? []).slice(-5).map((n: any) => ({ title: n.message, url: n.link }))
  };
}

export async function warframeItem(name: string) {
  const items = await fetchJson<any[]>(`https://api.warframestat.us/items/search/${encodeURIComponent(name.toLowerCase())}?language=en`, 6 * HOUR);
  const item = bestMatch(items, name, (i) => i.name);
  if (!item) throw new Error(`No Warframe item called "${name}".`);
  const drops = (list: any[]) =>
    (list ?? [])
      .map((d: any) => ({ where: d.location, chance: d.chance != null ? `${Math.round((d.chance > 1 ? d.chance : d.chance * 100) * 100) / 100}%` : undefined, rarity: d.rarity, vaulted: d.vaulted || undefined }))
      .slice(0, 12);
  return {
    name: item.name,
    type: item.type,
    description: item.description,
    vaulted: item.vaulted,
    mastery: item.masteryReq,
    tradable: item.tradable,
    drops: drops(item.drops),
    parts: (item.components ?? []).map((c: any) => ({ name: c.name, count: c.itemCount, drops: drops(c.drops).slice(0, 5) })),
    wiki: item.wikiaUrl
  };
}

// ------------------------------------------------------------ wikis

/** Each game's main wiki (MediaWiki). Others are guessed as <name>.fandom.com. */
export const WIKIS: Record<string, string> = {
  "star citizen": "https://starcitizen.tools",
  "no mans sky": "https://nomanssky.fandom.com",
  warframe: "https://wiki.warframe.com",
  "grand theft auto": "https://gta.fandom.com",
  gta: "https://gta.fandom.com",
  minecraft: "https://minecraft.wiki",
  terraria: "https://terraria.wiki.gg",
  "stardew valley": "https://stardewvalleywiki.com/mediawiki",
  helldivers: "https://helldivers.wiki.gg",
  fallout: "https://fallout.fandom.com",
  "genshin impact": "https://genshin-impact.fandom.com",
  genshin: "https://genshin-impact.fandom.com",
  "honkai star rail": "https://honkai-star-rail.fandom.com",
  "star rail": "https://honkai-star-rail.fandom.com",
  "zenless zone zero": "https://zenless-zone-zero.fandom.com",
  zzz: "https://zenless-zone-zero.fandom.com",
  "wuthering waves": "https://wutheringwaves.fandom.com",
  "arknights endfield": "https://endfield.wiki.gg",
  endfield: "https://endfield.wiki.gg",
  arknights: "https://arknights.wiki.gg",
  "elden ring": "https://eldenring.wiki.fextralife.com",
  "red dead redemption": "https://reddead.fandom.com",
  phasmophobia: "https://phasmophobia.fandom.com",
  "slime rancher": "https://slimerancher.fandom.com",
  "sea of thieves": "https://seaofthieves.wiki.gg",
  "euro truck simulator": "https://truck-simulator.fandom.com",
  "world of warships": "https://wiki.wargaming.net/en/Ship",
  runescape: "https://runescape.wiki",
  "old school runescape": "https://oldschool.runescape.wiki",
  "path of exile": "https://www.poewiki.net",
  "elite dangerous": "https://elite-dangerous.fandom.com",
  fortnite: "https://fortnite.fandom.com",
  "apex legends": "https://apexlegends.fandom.com",
  "destiny 2": "https://www.destinypedia.com",
  palworld: "https://palworld.wiki.gg",
  satisfactory: "https://satisfactory.wiki.gg",
  subnautica: "https://subnautica.fandom.com",
  "baldurs gate 3": "https://bg3.wiki",
  cyberpunk: "https://cyberpunk.fandom.com",
  skyrim: "https://elderscrolls.fandom.com",
  "the elder scrolls": "https://elderscrolls.fandom.com"
};

/** The wiki for a game: the longest known name it starts with, else a fandom guess. */
export function wikiFor(game: string): string {
  const g = simple(game).replace(/\b(v|vi|iv|\d+)$/, "").trim();
  const known = Object.keys(WIKIS)
    .filter((k) => g === k || g.startsWith(`${k} `) || g.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return known ? WIKIS[known] : `https://${g.replace(/\s+/g, "")}.fandom.com`;
}

const apiFor = (wiki: string) => (/fextralife|wargaming/.test(wiki) ? undefined : /\/mediawiki$/.test(wiki) ? `${wiki}/api.php` : `${wiki.replace(/\/$/, "")}/api.php`);

/** Searches a game's wiki and reads the best page. */
export interface WikiResult {
  wiki: string;
  results: { title: string; snippet: string; url: string }[];
  page?: { title: string; text: string; url: string };
  note?: string;
}

export async function wikiSearch(game: string, query: string): Promise<WikiResult> {
  const wiki = wikiFor(game);
  const api = apiFor(wiki);
  if (!api) return { wiki, results: [], page: undefined, note: "This wiki has no search API; use a web search on the site instead." };
  const found = await fetchJson<any>(`${api}?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=6&format=json&utf8=1`, HOUR);
  const results: WikiResult["results"] = (found.query?.search ?? []).map((r: any) => ({
    title: r.title as string,
    snippet: stripHtml(String(r.snippet ?? "")),
    url: `${api.replace(/api\.php$/, "")}index.php?title=${encodeURIComponent(r.title.replace(/ /g, "_"))}`
  }));
  let page: { title: string; text: string; url: string } | undefined;
  if (results[0]) {
    const parsed = await fetchJson<any>(`${api}?action=parse&page=${encodeURIComponent(results[0].title)}&prop=text&format=json&redirects=1&disableeditsection=1`, HOUR).catch(() => undefined);
    const html = parsed?.parse?.text?.["*"];
    if (html) page = { title: results[0].title, text: stripHtml(String(html)).slice(0, 6000), url: results[0].url };
  }
  return { wiki, results, page };
}
