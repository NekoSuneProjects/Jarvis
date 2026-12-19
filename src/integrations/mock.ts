import type { EventBus } from "../events/event-bus.js";
import { HomeAssistantIntegration } from "./home-assistant.js";
import { MqttIntegration, mqttTopicMatches } from "./mqtt.js";

type EntityState = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
};

const SERVICES: Record<string, string[]> = {
  light: ["turn_on", "turn_off", "toggle"],
  switch: ["turn_on", "turn_off", "toggle"],
  climate: ["set_temperature"],
  homeassistant: ["turn_on", "turn_off", "toggle"],
};

function initialEntities(): EntityState[] {
  const at = new Date().toISOString();
  const entity = (
    entity_id: string,
    state: string,
    attributes: Record<string, unknown>,
  ) => ({
    entity_id,
    state,
    attributes,
    last_changed: at,
  });
  return [
    entity("light.living_room", "off", {
      friendly_name: "Living Room Light",
      brightness: 0,
    }),
    entity("light.kitchen", "on", {
      friendly_name: "Kitchen Light",
      brightness: 180,
    }),
    entity("switch.coffee_maker", "off", { friendly_name: "Coffee Maker" }),
    entity("sensor.living_room_temperature", "21.5", {
      friendly_name: "Living Room Temperature",
      unit_of_measurement: "°C",
    }),
    entity("binary_sensor.front_door", "off", {
      friendly_name: "Front Door",
      device_class: "door",
    }),
    entity("climate.hallway", "heat", {
      friendly_name: "Hallway Thermostat",
      temperature: 20,
    }),
  ];
}

/** An in-memory Home Assistant with a few lights, switches and sensors, for development. */
export class MockHomeAssistantIntegration extends HomeAssistantIntegration {
  override readonly mock = true;
  private readonly entities = new Map(
    initialEntities().map((entity) => [entity.entity_id, entity]),
  );

  constructor() {
    super({ baseUrl: "mock://home-assistant", token: "mock" });
  }

  private apply(
    domain: string,
    service: string,
    data: Record<string, unknown>,
  ) {
    if (!SERVICES[domain]?.includes(service)) {
      throw new Error(
        `Home Assistant HTTP 400: unknown service ${domain}.${service}`,
      );
    }
    const ids = ([] as unknown[]).concat(data.entity_id ?? []).map(String);
    const changed: EntityState[] = [];
    for (const id of ids) {
      const entity = this.entities.get(id);
      if (!entity) continue;
      const on =
        service === "turn_on" ||
        (service === "toggle" && entity.state !== "on");
      if (service === "set_temperature") {
        entity.attributes = {
          ...entity.attributes,
          temperature: Number(data.temperature),
        };
      } else {
        entity.state = on ? "on" : "off";
        if (id.startsWith("light.")) {
          entity.attributes = {
            ...entity.attributes,
            brightness: on
              ? Number(
                  data.brightness ?? entity.attributes.brightness ?? 255,
                ) || 255
              : 0,
          };
        }
      }
      entity.last_changed = new Date().toISOString();
      changed.push({ ...entity });
    }
    return changed;
  }

  protected override async request(
    path: string,
    init: RequestInit = {},
  ): Promise<any> {
    if (path === "/api/") return { message: "API running." };
    if (path === "/api/states")
      return [...this.entities.values()].map((entity) => ({ ...entity }));
    if (path === "/api/services") {
      return Object.entries(SERVICES).map(([domain, services]) => ({
        domain,
        services: Object.fromEntries(services.map((service) => [service, {}])),
      }));
    }
    const state = /^\/api\/states\/(.+)$/.exec(path);
    if (state) {
      const entity = this.entities.get(decodeURIComponent(state[1]));
      if (!entity)
        throw new Error("Home Assistant HTTP 404: Entity not found.");
      return { ...entity };
    }
    const service = /^\/api\/services\/([^/]+)\/([^/]+)$/.exec(path);
    if (service && init.method === "POST") {
      const data = JSON.parse(String(init.body ?? "{}")) as Record<
        string,
        unknown
      >;
      return this.apply(
        decodeURIComponent(service[1]),
        decodeURIComponent(service[2]),
        data,
      );
    }
    throw new Error(`Home Assistant HTTP 404: ${path}`);
  }
}

/** An in-process MQTT broker: published messages reach Jarvis's own subscriptions. */
export class MockMqttIntegration extends MqttIntegration {
  override readonly mock = true;
  private readonly subscriptions = new Set<string>();

  constructor(events: EventBus) {
    super({ url: "mock://mqtt" }, events);
  }

  override async connect(): Promise<void> {
    this.state = "connected";
  }

  override async disconnect(): Promise<void> {
    this.state = "disconnected";
  }

  override async health() {
    return { ok: this.state === "connected", detail: this.state };
  }

  override async publish(topic: string, payload: string): Promise<void> {
    if (this.state !== "connected") throw new Error("MQTT is not connected");
    for (const pattern of this.subscriptions) {
      if (mqttTopicMatches(pattern, topic)) {
        this.events.publish("mqtt.message", { topic, payload });
        return;
      }
    }
  }

  override async subscribe(topic: string): Promise<void> {
    if (this.state !== "connected") throw new Error("MQTT is not connected");
    this.subscriptions.add(topic);
  }
}
