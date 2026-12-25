import assert from "node:assert/strict";
import test from "node:test";
import { findGame, vdfValues, type InstalledGame } from "../src/games/library.js";

test("Steam manifests are read", () => {
  const acf = '"AppState"\n{\n\t"appid"\t\t"275850"\n\t"name"\t\t"No Man\'s Sky"\n\t"installdir"\t\t"No Man\'s Sky"\n}';
  assert.deepEqual(vdfValues(acf, "appid"), ["275850"]);
  assert.deepEqual(vdfValues('"path"\t\t"D:\\\\SteamLibrary"', "path"), ["D:\\SteamLibrary"]);
});

test("games are found by how people say them", () => {
  const g = (name: string, store: InstalledGame["store"] = "steam"): InstalledGame => ({ id: name, name, store, folder: "x" });
  const games = [g("Minecraft for Windows", "microsoft"), g("Minecraft Launcher", "microsoft"), g("CurseForge", "launcher"), g("Grand Theft Auto V Enhanced"), g("No Man's Sky"), g("HELLDIVERS™ 2"), g("Star Citizen", "rsi")];
  assert.equal(findGame(games, "minecraft")?.name, "Minecraft Launcher");
  assert.equal(findGame(games, "minecraft with curseforge")?.name, "CurseForge");
  assert.equal(findGame(games, "GTA 5")?.name, "Grand Theft Auto V Enhanced");
  assert.equal(findGame(games, "no mans sky")?.name, "No Man's Sky");
  assert.equal(findGame(games, "helldivers 2")?.name, "HELLDIVERS™ 2");
  assert.equal(findGame(games, "star citizen")?.name, "Star Citizen");
  assert.equal(findGame(games, "genshin"), undefined);
});
