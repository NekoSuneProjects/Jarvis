import type {
  JarvisIntegration,
  IntegrationDiscovery,
  IntegrationHealth,
  IntegrationState
} from "./types.js";
import { offlineCache } from "../utils/offline-cache.js";

// Home Assistant templates that print JSON: areas with their devices and entities, and devices.
const AREAS_TEMPLATE =
  '{% set ns = namespace(items=[]) %}{% for area in areas() %}' +
  '{% set ns.items = ns.items + [{"id": area, "name": area_name(area), "devices": area_devices(area), "entities": area_entities(area)}] %}' +
  "{% endfor %}{{ ns.items | tojson }}";

const DEVICES_TEMPLATE =
  "{% set ns = namespace(ids=[], items=[]) %}{% for s in states %}{% set d = device_id(s.entity_id) %}" +
  "{% if d and d not in ns.ids %}{% set ns.ids = ns.ids + [d] %}{% endif %}{% endfor %}" +
  '{% for d in ns.ids %}{% set ns.items = ns.items + [{"id": d, "name": device_attr(d, "name_by_user") or device_attr(d, "name"), ' +
  '"manufacturer": device_attr(d, "manufacturer"), "model": device_attr(d, "model"), "area": area_name(d), "entities": device_entities(d)}] %}' +
  "{% endfor %}{{ ns.items | tojson }}";

export interface HomeAssistantArea {
  id: string;
  name: string;
  devices: string[];
  entities: string[];
}

export interface HomeAssistantDevice {
  id: string;
  name: string | null;
  manufacturer: string | null;
  model: string | null;
  area: string | null;
  entities: string[];
}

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
      "content-type": "application/json"
    };
  }

  protected async request(path:string, init:RequestInit={}): Promise<any> {
    const response = await fetch(`${this.options.baseUrl.replace(/\/$/,"")}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init.headers ?? {}) }
    });
    if (!response.ok) throw new Error(`Home Assistant HTTP ${response.status}: ${await response.text()}`);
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
      return { ok:false, detail:error instanceof Error ? error.message : "Unknown error" };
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
        services: services.reduce((count, item) => count + Object.keys(item.services ?? {}).length, 0),
        entities: Array.isArray(states) ? states.length : 0
      }
    };
  }

  // Reads fall back to the last answer while Home Assistant cannot be reached.
  async states() {
    return offlineCache.wrap(`home-assistant:${this.options.baseUrl}:states`, () =>
      this.request("/api/states")
    );
  }

  async entityState(entityId:string) {
    return offlineCache.wrap(`home-assistant:${this.options.baseUrl}:state:${entityId}`, () =>
      this.request(`/api/states/${encodeURIComponent(entityId)}`)
    );
  }

  async callService(domain:string, service:string, data:Record<string,unknown>={}) {
    return this.request(`/api/services/${encodeURIComponent(domain)}/${encodeURIComponent(service)}`, {
      method:"POST",
      body:JSON.stringify(data)
    });
  }

  async turnOn(entityId:string, data:Record<string,unknown>={}) {
    const domain=entityId.split(".")[0] ?? "homeassistant";
    return this.callService(domain,"turn_on",{entity_id:entityId,...data});
  }

  async turnOff(entityId:string) {
    const domain=entityId.split(".")[0] ?? "homeassistant";
    return this.callService(domain,"turn_off",{entity_id:entityId});
  }

  /** Renders a template in Home Assistant. The templates used here print JSON. */
  async renderTemplate(template:string):Promise<unknown> {
    return this.request("/api/template",{method:"POST",body:JSON.stringify({template})});
  }

  /** Checks the URL and token, and reports the version and how long it took to answer. */
  async testConnection() {
    if (!this.options.baseUrl || !this.options.token) {
      return { ok:false, error:"Home Assistant is not set up. Set HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN." };
    }
    const started=Date.now();
    try{
      const info=(await this.request("/api/config")) as {version?:string;location_name?:string;time_zone?:string}|null;
      return {
        ok:true,
        ms:Date.now()-started,
        version:info?.version ?? null,
        location:info?.location_name ?? null,
        timeZone:info?.time_zone ?? null
      };
    }catch(error){
      return {ok:false,ms:Date.now()-started,error:error instanceof Error?error.message:String(error)};
    }
  }

  async areas():Promise<HomeAssistantArea[]> {
    return offlineCache.wrap(`home-assistant:${this.options.baseUrl}:areas`,async ()=>
      (await this.renderTemplate(AREAS_TEMPLATE)) as HomeAssistantArea[]
    );
  }

  async devices():Promise<HomeAssistantDevice[]> {
    return offlineCache.wrap(`home-assistant:${this.options.baseUrl}:devices`,async ()=>
      (await this.renderTemplate(DEVICES_TEMPLATE)) as HomeAssistantDevice[]
    );
  }
}
