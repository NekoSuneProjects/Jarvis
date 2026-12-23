import type { EventBus, JarvisEvent } from "../events/event-bus.js";
import type { MqttIntegration } from "./mqtt.js";

export interface MqttBridgeOptions {
  /** Topics start with this, such as jarvis/status and jarvis/events/timer/finished. */
  baseTopic: string;
  /** Event type prefixes to publish, such as voice. or timer. Empty publishes none. */
  publish: string[];
  /** Announce Jarvis to Home Assistant through MQTT discovery. */
  homeAssistantDiscovery: boolean;
  discoveryPrefix: string;
  nodeId: string;
  name: string;
  version: string;
}

export const DEFAULT_MQTT_EVENTS = ["voice.", "timer.", "alarm.", "reminder.", "routine.", "assistant.state"];

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "jarvis";

/**
 * Publishes Jarvis's state and events to MQTT: an online/offline status (retained, with a
 * last will so it reads offline if Jarvis dies), chosen events as JSON, and optional Home
 * Assistant discovery so Jarvis shows up there as a device.
 */
export class MqttBridge {
  private unsubscribe?: () => void;
  readonly statusTopic: string;

  constructor(private readonly mqtt: MqttIntegration, private readonly events: EventBus, private readonly options: MqttBridgeOptions) {
    this.statusTopic = `${options.baseTopic}/status`;
  }

  eventTopic(type: string): string {
    return `${this.options.baseTopic}/events/${type.split(".").map(slug).join("/")}`;
  }

  start(): void {
    if (this.unsubscribe) return;
    this.mqtt.onConnected(() => this.announce());
    this.unsubscribe = this.events.subscribe((event) => void this.forward(event));
    if (this.mqtt.state === "connected") void this.announce();
  }

  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.mqtt.state === "connected") {
      await this.mqtt.publish(this.statusTopic, "offline", { retain: true, qos: 1 }).catch(() => {});
    }
  }

  private wanted(type: string): boolean {
    // Never echo MQTT back onto MQTT.
    if (type.startsWith("mqtt.")) return false;
    return this.options.publish.some((prefix) => type === prefix || type.startsWith(prefix));
  }

  private async forward(event: JarvisEvent): Promise<void> {
    if (this.mqtt.state !== "connected" || !this.wanted(event.type)) return;
    const body = JSON.stringify({ type: event.type, at: event.at ?? new Date().toISOString(), payload: event.payload ?? null });
    await this.mqtt.publish(this.eventTopic(event.type), body, { qos: 0 }).catch(() => {});
    await this.mqtt.publish(`${this.options.baseTopic}/last_event`, body, { retain: true, qos: 0 }).catch(() => {});
  }

  /** Discovery messages for Home Assistant: a connectivity sensor and a last-event sensor. */
  discoveryMessages(): Array<{ topic: string; payload: Record<string, unknown> }> {
    const node = slug(this.options.nodeId);
    const device = {
      identifiers: [`jarvis_${node}`],
      name: this.options.name,
      manufacturer: "NekoSune",
      model: "Jarvis Core",
      sw_version: this.options.version
    };
    const prefix = this.options.discoveryPrefix;
    return [
      {
        topic: `${prefix}/binary_sensor/jarvis_${node}/status/config`,
        payload: {
          name: "Status",
          unique_id: `jarvis_${node}_status`,
          state_topic: this.statusTopic,
          payload_on: "online",
          payload_off: "offline",
          device_class: "connectivity",
          device
        }
      },
      {
        topic: `${prefix}/sensor/jarvis_${node}/last_event/config`,
        payload: {
          name: "Last event",
          unique_id: `jarvis_${node}_last_event`,
          state_topic: `${this.options.baseTopic}/last_event`,
          value_template: "{{ value_json.type }}",
          json_attributes_topic: `${this.options.baseTopic}/last_event`,
          json_attributes_template: "{{ value_json.payload | tojson }}",
          availability_topic: this.statusTopic,
          icon: "mdi:robot",
          device
        }
      }
    ];
  }

  private async announce(): Promise<void> {
    await this.mqtt.publish(this.statusTopic, "online", { retain: true, qos: 1 }).catch(() => {});
    if (!this.options.homeAssistantDiscovery) return;
    for (const message of this.discoveryMessages()) {
      await this.mqtt.publish(message.topic, JSON.stringify(message.payload), { retain: true, qos: 1 }).catch(() => {});
    }
  }
}
