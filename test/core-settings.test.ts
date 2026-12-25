import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { z } from "zod";
import { CoreSettings, parseEnv, parseHelp, updateEnv } from "../src/utils/core-settings.js";

test(".env lines are changed, added and removed in place", () => {
  const text = "# port\nJARVIS_PORT=3000\nAI_MODEL=qwen\n";
  assert.equal(updateEnv(text, { JARVIS_PORT: "3100", AI_MODEL: null, JARVIS_NAME: "Alex Test" }), "# port\nJARVIS_PORT=3100\nJARVIS_NAME='Alex Test'\n");
  assert.equal(parseEnv("A='x # y'\nB=1 # note\nC=\"{\\\"a\\\":1}\"").get("B"), "1");
  assert.equal(parseEnv("A='x # y'").get("A"), "x # y");
  assert.equal(parseHelp("# The port\nJARVIS_PORT=3000\n\nX=1").get("JARVIS_PORT"), "The port");
});

test("settings are checked, saved and watched", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-env-"));
  const file = path.join(dir, ".env");
  fs.writeFileSync(file, "PORT_X=1\n");
  const schema = z.object({ PORT_X: z.coerce.number().int().default(1), FLAG: z.string().default("false"), MODE: z.enum(["a", "b"]).default("a"), API_KEY: z.string().default("") });
  const settings = new CoreSettings(schema, { file, example: path.join(dir, "none") });
  const kinds = Object.fromEntries(settings.list().groups.flatMap((g) => g.settings).map((s) => [s.key, s.kind]));
  assert.deepEqual(kinds, { PORT_X: "number", FLAG: "switch", MODE: "choice", API_KEY: "text" });
  assert.throws(() => settings.save({ PORT_X: "abc" }));
  assert.throws(() => settings.save({ NOT_A_SETTING: "1" }));
  const seen: boolean[] = [];
  const stop = settings.watch((c) => seen.push(c.outside));
  settings.save({ API_KEY: "secret-value" });
  assert.equal(settings.list().groups.flatMap((g) => g.settings).find((s) => s.key === "API_KEY")?.value, "");
  await new Promise((r) => setTimeout(r, 2000));
  fs.appendFileSync(file, "MODE=b\n");
  await new Promise((r) => setTimeout(r, 2500));
  stop();
  assert.deepEqual(seen, [false, true]);
  fs.rmSync(dir, { recursive: true, force: true });
});
