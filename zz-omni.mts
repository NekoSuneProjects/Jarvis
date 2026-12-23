import { config } from "./src/config.ts";
import { JarvisDatabase } from "./src/storage/database.ts";
import { SecretVault } from "./src/security/secret-vault.ts";
import { osKeyProtector } from "./src/security/key-store.ts";
const db = new JarvisDatabase();
const vault = new SecretVault(db, config.dataDir, config.secretKey, config.keyStore === "os" ? osKeyProtector() : undefined);
const key = vault.get("ai.key.omniroute") ?? "";
console.log("key present:", Boolean(key));
async function trial(model: string, tools: number) {
  const t = Date.now(); let first = 0; let text = "";
  const toolDefs = Array.from({ length: tools }, (_, i) => ({ type: "function", function: { name: `tool_${i}`, description: "Does something useful for the user when asked about item " + i, parameters: { type: "object", properties: { q: { type: "string" } } } } }));
  try {
    const r = await fetch("https://omni.nekosunevr.co.uk/v1/chat/completions", { method: "POST", signal: AbortSignal.timeout(150_000), headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, stream: true, messages: [{ role: "user", content: "Say hello in three words." }], ...(tools ? { tools: toolDefs } : {}) }) });
    const reader = r.body!.getReader(); const dec = new TextDecoder();
    for (;;) { const { done, value } = await reader.read(); if (done) break; if (!first) first = Date.now() - t; text += dec.decode(value); }
    const m = [...text.matchAll(/"model":"([^"]+)"/g)].map((x) => x[1]); 
    console.log(`${model} tools=${tools}: HTTP ${r.status} first byte ${first}ms, total ${Date.now() - t}ms, served by ${[...new Set(m)].join(",")} ${text.slice(0, 160).replace(/\n/g, " ")}`);
  } catch (e) { console.log(`${model} tools=${tools}: FAIL after ${Date.now() - t}ms ${(e as Error).message}`); }
}
await trial("auto/coding:free", 0);
await trial("auto/coding:free", 20);
