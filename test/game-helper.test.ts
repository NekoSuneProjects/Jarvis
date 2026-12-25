import assert from "node:assert/strict";
import test from "node:test";
import { parsePlayStation, parseXbox } from "../src/games/consoles.js";
import { bestMatch, ccuPath, insurance, parseStarHangar, wikiFor, type Ship } from "../src/games/game-data.js";

const ship = (name: string, msrp: number, sale?: number): Ship => ({
  name,
  slug: name,
  msrp,
  loaners: [],
  skus: sale ? [{ title: `${name} - Warbond`, price: sale, warbond: true, package: false, available: true, upgrade: false }] : [],
  ingame: { buy: [], rent: [] }
});

test("CCU paths step through ships with warbond savings", () => {
  const ships = [ship("Avenger Titan", 60), ship("Cutlass Black", 110, 100), ship("Constellation Andromeda", 240), ship("Carrack", 600)];
  const path = ccuPath(ships, "avenger titan", "carrack");
  assert.equal(path.direct, 540);
  assert.equal(path.saves, 10);
  assert.deepEqual(path.steps.map((s) => s.to), ["Cutlass Black", "Carrack"]);
  assert.throws(() => ccuPath(ships, "carrack", "avenger titan"));
});

test("names match with small misspellings", () => {
  assert.equal(bestMatch(["Quantainium", "Laranite"], "quantanium", (n) => n), "Quantainium");
  assert.equal(bestMatch(["Carrack", "Carrack Expedition"], "carrack", (n) => n), "Carrack");
  assert.equal(insurance("Carrack LTI"), "LTI");
  assert.equal(insurance("Carrack - 10 Year"), "10 Year");
});

test("each game finds its wiki", () => {
  assert.equal(wikiFor("No Man's Sky"), "https://nomanssky.fandom.com");
  assert.equal(wikiFor("Grand Theft Auto VI"), "https://gta.fandom.com");
  assert.equal(wikiFor("Arknights: Endfield"), "https://endfield.wiki.gg");
  assert.equal(wikiFor("Some Game"), "https://somegame.fandom.com");
});

test("Star-Hangar listings are read", () => {
  const html = `<div class="product-item-info" id="x"><span class="seller-name"><a href='s'>Seller A</a></span><a class="product-item-link"
     href="https://star-hangar.com/1.html">
     Carrack LTI   </a><span class="attribute-value">CCU'ed Product</span><span data-price-amount="469.99"></span></div>`;
  assert.deepEqual(parseStarHangar(html), [{ name: "Carrack LTI", price: 469.99, currency: "USD", seller: "Seller A", details: ["CCU'ed Product"], insurance: "LTI", url: "https://star-hangar.com/1.html" }]);
});

test("console answers on the network are read", () => {
  const on = parsePlayStation("HTTP/1.1 200 Ok\nhost-id:ABC\nhost-type:PS5\nhost-name:PS5-Living\nrunning-app-name:Grand Theft Auto VI\n", "192.168.1.20");
  assert.equal(on?.state, "on");
  assert.equal(on?.runningApp, "Grand Theft Auto VI");
  assert.equal(parsePlayStation("HTTP/1.1 620 Server Standby\nhost-type:PS5\n", "x")?.state, "rest");
  const name = Buffer.from("Xbox");
  const packet = Buffer.concat([Buffer.from([0xdd, 0x01, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, name.length]), name, Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0])]);
  assert.equal(parseXbox(packet, "h")?.name, "Xbox");
});
