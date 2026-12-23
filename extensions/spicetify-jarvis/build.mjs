// Builds the Spicetify extension to dist/jarvis.js (one plain script, as Spicetify loads it).
import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(await readFile(path.join(here, "package.json"), "utf8"));

await build({
  entryPoints: [path.join(here, "src", "jarvis.ts")],
  outfile: path.join(here, "dist", "jarvis.js"),
  bundle: true,
  format: "iife",
  target: "es2020",
  platform: "browser",
  legalComments: "inline",
  banner: { js: `// Jarvis for Spotify ${pkg.version} - Spicetify extension. Built from extensions/spicetify-jarvis.` }
});
// The version placeholder is a string in the source, so it is replaced after the build.
const out = path.join(here, "dist", "jarvis.js");
await writeFile(out, (await readFile(out, "utf8")).replace("__JARVIS_EXT_VERSION__", pkg.version));
console.log(`Built ${path.relative(process.cwd(), out)} (${pkg.version})`);
