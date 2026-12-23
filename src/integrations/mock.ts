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
  climate: ["set_temperature", "set_hvac_mode"],
  scene: ["turn_on"],
  script: ["turn_on", "turn_off"],
  automation: ["trigger", "turn_on", "turn_off"],
  media_player: [
    "media_play",
    "media_pause",
    "media_play_pause",
    "media_stop",
    "media_next_track",
    "media_previous_track",
    "volume_set",
    "volume_mute",
    "turn_on",
    "turn_off"
  ],
  alarm_control_panel: ["alarm_arm_home", "alarm_arm_away", "alarm_arm_night", "alarm_arm_vacation", "alarm_disarm", "alarm_trigger"],
  homeassistant: ["turn_on", "turn_off", "toggle"]
};

const ALARM_STATES: Record<string, string> = {
  alarm_arm_home: "armed_home",
  alarm_arm_away: "armed_away",
  alarm_arm_night: "armed_night",
  alarm_arm_vacation: "armed_vacation",
  alarm_disarm: "disarmed",
  alarm_trigger: "triggered"
};

const MEDIA_STATES: Record<string, string> = {
  media_play: "playing",
  media_pause: "paused",
  media_stop: "idle",
  turn_on: "on",
  turn_off: "off"
};

const MOCK_AREAS = [
  {
    id: "living_room",
    name: "Living Room",
    devices: ["dev_living_light", "dev_tv"],
    entities: ["light.living_room", "sensor.living_room_temperature", "sensor.living_room_humidity", "media_player.living_room_tv"]
  },
  { id: "kitchen", name: "Kitchen", devices: ["dev_kitchen_light"], entities: ["light.kitchen", "switch.coffee_maker"] }
];

const MOCK_DEVICES = [
  { id: "dev_living_light", name: "Living Room Light", manufacturer: "Signify", model: "Hue colour bulb", area: "Living Room", entities: ["light.living_room"] },
  { id: "dev_kitchen_light", name: "Kitchen Light", manufacturer: "IKEA", model: "TRADFRI bulb", area: "Kitchen", entities: ["light.kitchen"] },
  { id: "dev_tv", name: "Living Room TV", manufacturer: "LG", model: "OLED55", area: "Living Room", entities: ["media_player.living_room_tv"] }
];

function initialEntities(): EntityState[] {
  const at = new Date().toISOString();
  const entity = (entity_id: string, state: string, attributes: Record<string, unknown>) => ({
    entity_id,
    state,
    attributes,
    last_changed: at
  });
  return [
    entity("light.living_room", "off", { friendly_name: "Living Room Light", brightness: 0 }),
    entity("light.kitchen", "on", { friendly_name: "Kitchen Light", brightness: 180 }),
    entity("switch.coffee_maker", "off", { friendly_name: "Coffee Maker" }),
    entity("sensor.living_room_temperature", "21.5", {
      friendly_name: "Living Room Temperature",
      unit_of_measurement: "°C",
      device_class: "temperature"
    }),
    entity("sensor.living_room_humidity", "45", {
      friendly_name: "Living Room Humidity",
      unit_of_measurement: "%",
      device_class: "humidity"
    }),
    entity("binary_sensor.front_door", "off", { friendly_name: "Front Door", device_class: "door" }),
    entity("climate.hallway", "heat", { friendly_name: "Hallway Thermostat", temperature: 20 }),
    entity("scene.movie_night", "scening", { friendly_name: "Movie Night" }),
    entity("script.goodnight", "off", { friendly_name: "Goodnight" }),
    entity("automation.morning_lights", "on", { friendly_name: "Morning Lights", last_triggered: null }),
    entity("media_player.living_room_tv", "paused", { friendly_name: "Living Room TV", volume_level: 0.3, is_volume_muted: false }),
    entity("alarm_control_panel.home", "disarmed", { friendly_name: "Home Alarm" }),
    entity("person.alex", "home", { friendly_name: "Alex" })
  ];
}

/** An in-memory Home Assistant with a few lights, switches and sensors, for development. */
export class MockHomeAssistantIntegration extends HomeAssistantIntegration {
  override readonly mock = true;
  private readonly entities = new Map(initialEntities().map((entity) => [entity.entity_id, entity]));

  constructor() {
    super({ baseUrl: "mock://home-assistant", token: "mock" });
  }

  private apply(domain: string, service: string, data: Record<string, unknown>) {
    if (!SERVICES[domain]?.includes(service)) {
      throw new Error(`Home Assistant HTTP 400: unknown service ${domain}.${service}`);
    }
    const ids = ([] as unknown[]).concat(data.entity_id ?? []).map(String);
    const changed: EntityState[] = [];
    for (const id of ids) {
      const entity = this.entities.get(id);
      if (!entity) continue;
      const on = service === "turn_on" || (service === "toggle" && entity.state !== "on");
      const now = new Date().toISOString();
      if (domain === "climate") {
        if (data.temperature !== undefined) entity.attributes = { ...entity.attributes, temperature: Number(data.temperature) };
        if (data.hvac_mode) entity.state = String(data.hvac_mode);
      } else if (domain === "scene" || domain === "script") {
        entity.attributes = { ...entity.attributes, last_triggered: now };
      } else if (domain === "automation") {
        if (service === "trigger") entity.attributes = { ...entity.attributes, last_triggered: now };
        else entity.state = on ? "on" : "off";
      } else if (domain === "media_player") {
        if (service === "volume_set") entity.attributes = { ...entity.attributes, volume_level: Number(data.volume_level) };
        else if (service === "volume_mute") entity.attributes = { ...entity.attributes, is_volume_muted: Boolean(data.is_volume_muted) };
        else if (service === "media_play_pause") entity.state = entity.state === "playing" ? "paused" : "playing";
        else if (MEDIA_STATES[service]) entity.state = MEDIA_STATES[service];
      } else if (domain === "alarm_control_panel") {
        entity.state = ALARM_STATES[service];
      } else {
        entity.state = on ? "on" : "off";
        if (id.startsWith("light.")) {
          const brightness =
            data.brightness_pct !== undefined
              ? Math.round(Number(data.brightness_pct) * 2.55)
              : Number(data.brightness ?? entity.attributes.brightness ?? 255);
          entity.attributes = {
            ...entity.attributes,
            brightness: on ? brightness || 255 : 0,
            ...(data.rgb_color ? { rgb_color: data.rgb_color } : {}),
            ...(data.color_name ? { color_name: data.color_name } : {}),
            ...(data.color_temp_kelvin ? { color_temp_kelvin: data.color_temp_kelvin } : {})
          };
        }
      }
      entity.last_changed = new Date().toISOString();
      changed.push({ ...entity });
    }
    return changed;
  }

  protected override async request(path: string, init: RequestInit = {}): Promise<any> {
    if (path === "/api/") return { message: "API running." };
    if (path === "/api/states") return [...this.entities.values()].map((entity) => ({ ...entity }));
    if (path === "/api/services") {
      return Object.entries(SERVICES).map(([domain, services]) => ({
        domain,
        services: Object.fromEntries(services.map((service) => [service, {}]))
      }));
    }
    if (path === "/api/config") return { version: "2026.12.0-mock", location_name: "Mock Home", time_zone: "UTC" };
    if (path === "/api/template" && init.method === "POST") {
      const template = String(JSON.parse(String(init.body ?? "{}")).template ?? "");
      if (template.includes("areas()")) return structuredClone(MOCK_AREAS);
      if (template.includes("device_attr")) return structuredClone(MOCK_DEVICES);
      return template;
    }
    const state = /^\/api\/states\/(.+)$/.exec(path);
    if (state) {
      const entity = this.entities.get(decodeURIComponent(state[1]));
      if (!entity) throw new Error("Home Assistant HTTP 404: Entity not found.");
      return { ...entity };
    }
    const service = /^\/api\/services\/([^/]+)\/([^/]+)$/.exec(path);
    if (service && init.method === "POST") {
      const data = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
      return this.apply(decodeURIComponent(service[1]), decodeURIComponent(service[2]), data);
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
    this.connected();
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
