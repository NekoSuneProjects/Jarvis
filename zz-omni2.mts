import { config } from "./src/config.ts";
import { JarvisDatabase } from "./src/storage/database.ts";
import { SecretVault } from "./src/security/secret-vault.ts";
import { osKeyProtector } from "./src/security/key-store.ts";
const vault = new SecretVault(new JarvisDatabase(), config.dataDir, config.secretKey, config.keyStore === "os" ? osKeyProtector() : undefined);
const key = vault.get("ai.key.omniroute") ?? "";
const H = { "content-type": "application/json", authorization: `Bearer ${key}` };
const list = await (await fetch("https://omni.nekosunevr.co.uk/v1/models", { headers: H, signal: AbortSignal.timeout(60000) })).json();
const ids: string[] = list.data.map((m: any) => m.id);
console.log(ids.length, "models; auto/combos:", ids.filter((i) => /^auto|combo|:free$/.test(i)).slice(0, 30).join(" "));
const picks = [...new Set(["ps4llm/Qwen3.5-9B", ...ids.filter((i) => /^auto\//.test(i)).slice(0, 8), ...ids.filter((i) => /groq|cerebras|gemini-2\.5-flash|gpt-4o-mini|llama-3\.3-70b|qwen3-32b/i.test(i)).slice(0, 10)])];
await Promise.all(picks.map(async (model) => {
  const t = Date.now();
  try {
    const r = await fetch("https://omni.nekosunevr.co.uk/v1/chat/completions", { method: "POST", headers: H, signal: AbortSignal.timeout(30000), body: JSON.stringify({ model, messages: [{ role: "user", content: "Say hello in three words." }], max_tokens: 20 }) });
    const j: any = await r.json().catch(() => ({}));
    console.log(`${(Date.now() - t).toString().padStart(6)}ms ${r.status} ${model} -> ${j.model ?? ""} ${(j.choices?.[0]?.message?.content ?? j.error?.message ?? "").toString().slice(0, 60).replace(/\n/g, " ")}`);
  } catch (e) { console.log(`  FAIL ${(Date.now() - t)}ms ${model} ${(e as Error).message}`); }
}));
