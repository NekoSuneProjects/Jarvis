import { config } from "../config.js";
import type { SecretVault } from "./secret-vault.js";

const ENVIRONMENT = {
  HOME_ASSISTANT_TOKEN: config.homeAssistant.token,
  MQTT_PASSWORD: config.mqtt.password,
  SPOTIFY_ACCESS_TOKEN: config.spotifyAccessToken,
  SPOTIFY_CLIENT_ID: config.spotifyClientId,
  GOOGLE_ACCESS_TOKEN: config.googleAccessToken,
  GOOGLE_CLIENT_ID: config.googleClientId,
  GOOGLE_CLIENT_SECRET: config.googleClientSecret,
  DISCORD_BOT_TOKEN: config.discordBotToken,
  GITHUB_TOKEN: config.githubToken,
  JELLYFIN_API_KEY: config.jellyfin.apiKey,
  PLEX_TOKEN: config.plex.token,
  KODI_PASSWORD: config.kodi.password,
  HUE_USERNAME: config.hue.username,
  OMNIROUTE_API_KEY: config.search.omniroute.apiKey,
  CUSTOM_TTS_API_KEY: config.tts.customApiKey,
  OBS_WEBSOCKET_PASSWORD: config.obs.password
};

export type CredentialName = keyof typeof ENVIRONMENT;

/** Looks up a credential in the encrypted vault, falling back to the environment. */
export class Credentials {
  private readonly warned = new Set<string>();

  constructor(private readonly vault: SecretVault) {}

  get(name: CredentialName): string {
    return this.stored(name) || ENVIRONMENT[name];
  }

  /** A vault secret with a name of its own, such as SSH_PASSWORD_NAS, else `fallback`. */
  named(name: string, fallback = ""): string {
    return this.stored(name) || fallback;
  }

  /** A lookup that is repeated on every use, so vault changes apply without a restart. */
  source(name: CredentialName): () => string {
    return () => this.get(name);
  }

  private stored(name: string): string | undefined {
    try {
      return this.vault.get(name);
    } catch {
      if (!this.warned.has(name)) {
        this.warned.add(name);
        console.warn(`Could not decrypt ${name}. Was JARVIS_SECRET_KEY or data/secrets.key changed?`);
      }
      return undefined;
    }
  }
}

/** The vault name for a device's secret: deviceSecretName("SSH_PASSWORD", "nas") is SSH_PASSWORD_NAS. */
export function deviceSecretName(prefix: string, name: string): string {
  return `${prefix}_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;
}
