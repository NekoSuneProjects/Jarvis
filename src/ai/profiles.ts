import { randomUUID } from "node:crypto";
import { z } from "zod";
import { testAiConnection } from "./connection-test.js";
import { createProvider } from "./factory.js";
import { FallbackProvider } from "./fallback.js";
import { AI_PRESETS, AI_PROVIDERS, resolveAiSettings, type AiSettings } from "./settings.js";
import type { AiProvider } from "./types.js";

/**
 * Lets the AI provider change while Jarvis runs. Everything holds [provider],
 * a stand-in that passes each call to whichever provider is current, so the
 * agent, voice and API pick up a switch on their next request.
 */
export class AiSwitch {
  private current: AiProvider;
  readonly provider: AiProvider;

  constructor(initial: AiProvider) {
    this.current = initial;
    // A Proxy rather than a class, so optional methods (chatStream, models, vision)
    // exist exactly when the current provider has them.
    this.provider = new Proxy({} as AiProvider, {
      get: (_target, property) => {
        const value = (this.current as any)[property];
        return typeof value === "function" ? value.bind(this.current) : value;
      },
      has: (_target, property) => property in (this.current as object)
    });
  }

  set(next: AiProvider) {
    this.current = next;
  }

  get active(): AiProvider {
    return this.current;
  }
}

export const profileInputSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  label: z.string().min(1).max(60),
  provider: z.enum(AI_PROVIDERS),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  /** Leave out to keep the stored key; an empty string removes it. */
  apiKey: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  headers: z.record(z.string()).optional(),
  requestTemplate: z.string().optional(),
  responsePath: z.string().optional(),
  /** How long to wait for an answer; slow servers need longer, and a short limit lets the backup take over sooner. */
  timeoutSeconds: z.number().int().min(5).max(600).optional()
});
export type ProfileInput = z.input<typeof profileInputSchema>;

interface StoredProfile {
  id: string;
  label: string;
  provider: (typeof AI_PROVIDERS)[number];
  baseUrl?: string;
  model?: string;
  temperature?: number;
  headers?: Record<string, string>;
  requestTemplate?: string;
  responsePath?: string;
  timeoutSeconds?: number;
}

export interface ProfileView extends StoredProfile {
  builtIn: boolean;
  hasKey: boolean;
  active: boolean;
  /** Used when the active profile fails or runs out of time. */
  backup: boolean;
}

interface SettingsStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

interface KeyStore {
  get(name: string): string | undefined;
  set(name: string, value: string): unknown;
  delete(name: string): unknown;
}

export const ENV_PROFILE = "env";
const keyName = (id: string) => `ai.key.${id}`;

/** Saved AI providers. Keys live in the encrypted vault; the rest in settings. */
export class AiProfiles {
  constructor(
    private readonly settings: SettingsStore,
    private readonly keys: KeyStore,
    /** The provider set up in .env, always available as the "env" profile. */
    private readonly envSettings: AiSettings & { fallbacks: AiSettings[] },
    private readonly aiSwitch: AiSwitch,
    private readonly onSwitch: (view: ProfileView) => void = () => undefined
  ) {}

  private stored(): StoredProfile[] {
    return this.settings.get<StoredProfile[]>("ai.profiles", []);
  }

  activeId(): string {
    const id = this.settings.get<string>("ai.active", ENV_PROFILE);
    return id === ENV_PROFILE || this.stored().some((p) => p.id === id) ? id : ENV_PROFILE;
  }

  list(): ProfileView[] {
    const active = this.activeId();
    const env = this.envSettings;
    return [
      {
        id: ENV_PROFILE,
        label: `${env.label} (from .env)`,
        provider: env.provider,
        baseUrl: env.baseUrl,
        model: env.model,
        builtIn: true,
        hasKey: Boolean(env.apiKey),
        active: active === ENV_PROFILE,
        backup: this.backupId() === ENV_PROFILE
      },
      ...this.stored().map((p) => ({ ...p, builtIn: false, hasKey: Boolean(this.keys.get(keyName(p.id))), active: active === p.id, backup: this.backupId() === p.id }))
    ];
  }

  /** Settings for a saved profile, or for unsaved input (to test before saving). */
  settingsFor(profile: StoredProfile, apiKey?: string): AiSettings {
    return resolveAiSettings(
      {
        provider: profile.provider,
        baseUrl: profile.baseUrl || undefined,
        model: profile.model || undefined,
        apiKey: apiKey ?? this.keys.get(keyName(profile.id)) ?? "",
        temperature: profile.temperature,
        headers: profile.headers,
        requestTemplate: profile.requestTemplate,
        responsePath: profile.responsePath,
        timeoutMs: profile.timeoutSeconds ? profile.timeoutSeconds * 1000 : undefined
      },
      process.env
    );
  }

  save(input: ProfileInput): ProfileView {
    const value = profileInputSchema.parse(input);
    if (value.id === ENV_PROFILE) throw new Error("The .env profile is changed in the .env file");
    const id = value.id ?? (value.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || randomUUID().slice(0, 8));
    const profile: StoredProfile = {
      id,
      label: value.label,
      provider: value.provider,
      baseUrl: value.baseUrl?.trim() || undefined,
      model: value.model?.trim() || undefined,
      temperature: value.temperature,
      headers: value.headers,
      requestTemplate: value.requestTemplate,
      responsePath: value.responsePath,
      timeoutSeconds: value.timeoutSeconds
    };
    const key = value.apiKey === undefined ? this.keys.get(keyName(id)) : value.apiKey;
    // Throws with a clear message when the provider needs a key, model or URL.
    this.settingsFor(profile, key ?? "");
    if (value.apiKey !== undefined) {
      if (value.apiKey) this.keys.set(keyName(id), value.apiKey);
      else this.keys.delete(keyName(id));
    }
    this.settings.set("ai.profiles", [...this.stored().filter((p) => p.id !== id), profile]);
    // Editing the live profile takes effect straight away.
    if (this.activeId() === id) this.activate(id);
    return this.list().find((p) => p.id === id)!;
  }

  remove(id: string): boolean {
    if (id === ENV_PROFILE) throw new Error("The .env profile cannot be removed");
    const before = this.stored();
    if (!before.some((p) => p.id === id)) return false;
    const wasActive = this.activeId() === id;
    this.settings.set("ai.profiles", before.filter((p) => p.id !== id));
    this.keys.delete(keyName(id));
    if (wasActive) this.activate(ENV_PROFILE);
    return true;
  }

  /** The profile used when the active one fails or is too slow, if one is chosen. */
  backupId(): string | null {
    const id = this.settings.get<string | null>("ai.backup", null);
    return id && (id === ENV_PROFILE || this.stored().some((p) => p.id === id)) ? id : null;
  }

  setBackup(id: string | null) {
    if (id && id !== ENV_PROFILE && !this.stored().some((p) => p.id === id)) throw new Error(`No AI profile called "${id}"`);
    this.settings.set("ai.backup", id || null);
    // Rebuild the live chain so the backup applies straight away.
    this.activate(this.activeId());
  }

  private settingsOf(id: string): AiSettings {
    if (id === ENV_PROFILE) return this.envSettings;
    const profile = this.stored().find((p) => p.id === id);
    if (!profile) throw new Error(`No AI profile called "${id}"`);
    return this.settingsFor(profile);
  }

  /** The provider for a profile, with the chosen backup and the .env fallbacks behind it. */
  build(id: string): AiProvider {
    const primary = this.settingsOf(id);
    const backup = this.backupId();
    const extra = backup && backup !== id ? [this.settingsOf(backup)] : [];
    const same = (a: AiSettings, b: AiSettings) => a.baseUrl === b.baseUrl && a.model === b.model && a.provider === b.provider;
    const chain: AiSettings[] = [];
    for (const settings of [primary, ...extra, ...this.envSettings.fallbacks]) if (!chain.some((c) => same(c, settings))) chain.push(settings);
    const built = chain.map(createProvider);
    return built.length === 1 ? built[0] : new FallbackProvider(built);
  }


  activate(id: string): ProfileView {
    this.aiSwitch.set(this.build(id));
    this.settings.set("ai.active", id);
    const view = this.list().find((p) => p.id === id)!;
    this.onSwitch(view);
    return view;
  }

  /** At start-up: switch to the profile chosen last time, if it is not the .env one. */
  restore(): void {
    const id = this.activeId();
    if (id === ENV_PROFILE) return;
    try {
      this.activate(id);
    } catch {
      this.settings.set("ai.active", ENV_PROFILE);
    }
  }

  /** Tries a saved profile, or unsaved input, without switching to it. */
  async test(input: { id?: string } & Partial<ProfileInput>, chat = true) {
    let provider: AiProvider;
    if (input.id && !input.provider) {
      provider = this.build(input.id);
    } else {
      const value = profileInputSchema.parse({ label: "test", ...input });
      const stored = value.id ? this.keys.get(keyName(value.id)) : undefined;
      provider = createProvider(this.settingsFor({ id: value.id ?? "test", label: value.label, provider: value.provider, baseUrl: value.baseUrl, model: value.model, headers: value.headers, requestTemplate: value.requestTemplate, responsePath: value.responsePath }, value.apiKey || stored || ""));
    }
    return testAiConnection(provider, chat);
  }

  /** Models a profile's server offers, for the model picker. */
  async models(input: { id?: string } & Partial<ProfileInput>) {
    const value = input.provider ? profileInputSchema.parse({ label: "models", ...input }) : undefined;
    const provider = value
      ? createProvider(this.settingsFor({ id: value.id ?? "models", label: "models", provider: value.provider, baseUrl: value.baseUrl, model: value.model || "x" }, value.apiKey || (value.id ? this.keys.get(keyName(value.id)) : undefined) || ""))
      : this.build(input.id ?? this.activeId());
    if (!provider.models) return [];
    return provider.models();
  }

  static presets() {
    return Object.entries(AI_PRESETS).map(([id, preset]) => ({
      id,
      label: preset.label,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      model: preset.model,
      requiresModel: Boolean(preset.requiresModel),
      requiresApiKey: Boolean(preset.requiresApiKey)
    }));
  }
}
