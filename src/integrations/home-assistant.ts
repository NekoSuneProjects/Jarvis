import type {
  JarvisIntegration,
  IntegrationDiscovery,
  IntegrationHealth,
  IntegrationState,
} from "./types.js";
import { offlineCache } from "../utils/offline-cache.js";

export interface HomeAssistantOptions {
  baseUrl: string;
  token: string;
}

export class HomeAssistantIntegration implements JarvisIntegration {
  readonly id = "home-assistant";
  readonly name = "Home Assistant";
  readonly capabilities = ["smart-home.read", "smart-home.control"];
  readonly mock: boolean = false;
  state: IntegrationState = "disconnected";

  constructor(private readonly options: HomeAssistantOptions) {}

  private headers() {
    return {
      authorization: `Bearer ${this.options.token}`,
      "content-type": "application/json",
    };
  }

  protected async request(path: string, init: RequestInit = {}): Promise<any> {
    const response = await fetch(
      `${this.options.baseUrl.replace(/\/$/, "")}${path}`,
      {
        ...init,
        headers: { ...this.headers(), ...(init.headers ?? {}) },
      },
    );
    if (!response.ok)
      throw new Error(
        `Home Assistant HTTP ${response.status}: ${await response.text()}`,
      );
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async connect(): Promise<void> {
    if (!this.options.baseUrl || !this.options.token) {
      this.state = "disabled";
      return;
    }
    this.state = "connecting";
    await this.request("/api/");
    this.state = "connected";
  }

  async disconnect(): Promise<void> {
    this.state = this.options.baseUrl ? "disconnected" : "disabled";
  }

  async health(): Promise<IntegrationHealth> {
    try {
      await this.request("/api/");
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : "Unknown error",
      };
    }
  }

  /** The service domains Home Assistant offers, such as light, climate or media_player. */
  async discover(): Promise<IntegrationDiscovery> {
    const services = (await this.request("/api/services")) as Array<{
      domain: string;
      services?: Record<string, unknown>;
    }>;
    const states = (await this.request("/api/states")) as unknown[];
    const domains = services.map((item) => item.domain).sort();
    return {
      capabilities: domains.map((domain) => `home-assistant.${domain}`),
      detail: {
        domains,
        services: services.reduce(
          (count, item) => count + Object.keys(item.services ?? {}).length,
          0,
        ),
        entities: Array.isArray(states) ? states.length : 0,
      },
    };
  }

  // Reads fall back to the last answer while Home Assistant cannot be reached.
  async states() {
    return offlineCache.wrap(
      `home-assistant:${this.options.baseUrl}:states`,
      () => this.request("/api/states"),
    );
  }

  async config() {
    return this.request("/api/config");
  }
  async services() {
    return this.request("/api/services");
  }

  async devices() {
    const states = (await this.states()) as Array<any>;
    const grouped = new Map<string, { device: string; entities: any[] }>();
    for (const state of states) {
      const device =
        state.attributes?.device_class ??
        state.entity_id?.split(".")[0] ??
        "unknown";
      const item = grouped.get(device) ?? { device, entities: [] as any[] };
      item.entities.push(state);
      grouped.set(device, item);
    }
    return [...grouped.values()];
  }

  async areas() {
    const states = (await this.states()) as Array<any>;
    const grouped = new Map<string, any[]>();
    for (const state of states) {
      const area =
        state.attributes?.area_id ??
        state.attributes?.room ??
        state.attributes?.friendly_name?.split(" ")[0] ??
        "unassigned";
      const items = grouped.get(area) ?? [];
      items.push(state);
      grouped.set(area, items);
    }
    return [...grouped.entries()].map(([area, entities]) => ({
      area,
      entities,
    }));
  }

  async presence() {
    const states = (await this.states()) as Array<any>;
    return states.filter(
      (state) =>
        state.entity_id?.startsWith("person.") ||
        state.entity_id?.startsWith("device_tracker."),
    );
  }

  async alarms() {
    const states = (await this.states()) as Array<any>;
    return states.filter((state) =>
      state.entity_id?.startsWith("alarm_control_panel."),
    );
  }

  async mediaPlayers() {
    const states = (await this.states()) as Array<any>;
    return states.filter((state) =>
      state.entity_id?.startsWith("media_player."),
    );
  }

  async entityState(entityId: string) {
    return offlineCache.wrap(
      `home-assistant:${this.options.baseUrl}:state:${entityId}`,
      () => this.request(`/api/states/${encodeURIComponent(entityId)}`),
    );
  }

  async callService(
    domain: string,
    service: string,
    data: Record<string, unknown> = {},
  ) {
    return this.request(
      `/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  }

  async turnOn(entityId: string, data: Record<string, unknown> = {}) {
    const domain = entityId.split(".")[0] ?? "homeassistant";
    return this.callService(domain, "turn_on", {
      entity_id: entityId,
      ...data,
    });
  }

  async turnOff(entityId: string) {
    const domain = entityId.split(".")[0] ?? "homeassistant";
    return this.callService(domain, "turn_off", { entity_id: entityId });
  }
}
