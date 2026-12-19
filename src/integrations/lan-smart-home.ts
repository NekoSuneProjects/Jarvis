export interface NamedHttpDevice {
  url: string;
  username?: string;
  password?: string;
}

function basicHeaders(device: NamedHttpDevice): Record<string, string> {
  if (!device.username && !device.password) return {};
  return {
    authorization: `Basic ${Buffer.from(`${device.username ?? ""}:${device.password ?? ""}`).toString("base64")}`,
  };
}

function passwordSource(device: NamedHttpDevice, vaultValue: string) {
  return vaultValue ? "vault" : device.password ? "env" : "none";
}

export class HueIntegration {
  constructor(
    private readonly baseUrl: string,
    private readonly username: () => string,
  ) {}

  get configured() {
    return Boolean(this.baseUrl && this.username());
  }

  private async request(path: string, init: RequestInit = {}) {
    if (!this.configured) throw new Error("Hue bridge is not configured");
    const response = await fetch(
      `${this.baseUrl.replace(/\/$/, "")}/api/${encodeURIComponent(this.username())}${path}`,
      {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok)
      throw new Error(`Hue HTTP ${response.status}: ${await response.text()}`);
    const body = await response.json();
    if (Array.isArray(body) && body.some((item: any) => item?.error)) {
      throw new Error(`Hue API error: ${JSON.stringify(body)}`);
    }
    return body;
  }

  lights() {
    return this.request("/lights");
  }
  groups() {
    return this.request("/groups");
  }
  scenes() {
    return this.request("/scenes");
  }
  async entertainmentZones() {
    const groups = (await this.groups()) as Record<string, any>;
    return Object.entries(groups)
      .filter(([, group]) => group?.type === "Entertainment")
      .map(([id, group]) => ({ id, ...group }));
  }

  static async pair(baseUrl: string, deviceType = "nekosune_jarvis#assistant") {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ devicetype: deviceType }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Hue pairing HTTP ${response.status}`);
    return response.json();
  }

  lightState(id: string, state: Record<string, unknown>) {
    return this.request(`/lights/${encodeURIComponent(id)}/state`, {
      method: "PUT",
      body: JSON.stringify(state),
    });
  }

  groupAction(id: string, state: Record<string, unknown>) {
    return this.request(`/groups/${encodeURIComponent(id)}/action`, {
      method: "PUT",
      body: JSON.stringify(state),
    });
  }
}

export class ShellyIntegration {
  constructor(
    private readonly devices: Record<string, NamedHttpDevice>,
    /** Vault lookup by device name; a vault value wins over a password in .env. */
    private readonly secret: (name: string) => string = () => "",
  ) {}

  list() {
    return Object.entries(this.devices).map(([name, device]) => ({
      name,
      url: device.url,
      passwordSource: passwordSource(device, this.secret(name)),
    }));
  }

  private device(name: string): NamedHttpDevice {
    const device = this.devices[name];
    if (!device) throw new Error(`Unknown Shelly device: ${name}`);
    return { ...device, password: this.secret(name) || device.password };
  }

  async rpc(
    name: string,
    method: string,
    params: Record<string, unknown> = {},
  ) {
    const device = this.device(name);
    const response = await fetch(`${device.url.replace(/\/$/, "")}/rpc`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...basicHeaders(device),
      } satisfies Record<string, string>,
      body: JSON.stringify({ id: 1, method, params }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw new Error(
        `Shelly HTTP ${response.status}: ${await response.text()}`,
      );
    const body = (await response.json()) as any;
    if (body.error)
      throw new Error(`Shelly RPC error: ${JSON.stringify(body.error)}`);
    return body.result;
  }

  status(name: string) {
    return this.rpc(name, "Shelly.GetStatus");
  }
  info(name: string) {
    return this.rpc(name, "Shelly.GetDeviceInfo");
  }
  switchSet(name: string, id: number, on: boolean, toggleAfter?: number) {
    return this.rpc(name, "Switch.Set", {
      id,
      on,
      ...(toggleAfter !== undefined ? { toggle_after: toggleAfter } : {}),
    });
  }

  async gen1(name: string, path: string) {
    const device = this.device(name);
    const response = await fetch(`${device.url.replace(/\/$/, "")}${path}`, {
      headers: basicHeaders(device),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok)
      throw new Error(
        `Shelly Gen1 HTTP ${response.status}: ${await response.text()}`,
      );
    return response.json();
  }

  gen1Status(name: string) {
    return this.gen1(name, "/status");
  }
  gen1Relay(name: string, id: number, on: boolean) {
    return this.gen1(name, `/relay/${id}?turn=${on ? "on" : "off"}`);
  }
}

export class TasmotaIntegration {
  constructor(
    private readonly devices: Record<string, NamedHttpDevice>,
    /** Vault lookup by device name; a vault value wins over a password in .env. */
    private readonly secret: (name: string) => string = () => "",
  ) {}

  list() {
    return Object.entries(this.devices).map(([name, device]) => ({
      name,
      url: device.url,
      passwordSource: passwordSource(device, this.secret(name)),
    }));
  }

  private device(name: string): NamedHttpDevice {
    const device = this.devices[name];
    if (!device) throw new Error(`Unknown Tasmota device: ${name}`);
    return { ...device, password: this.secret(name) || device.password };
  }

  async command(name: string, command: string) {
    const device = this.device(name);
    const url = new URL("/cm", device.url);
    url.searchParams.set("cmnd", command);
    if (device.username) url.searchParams.set("user", device.username);
    if (device.password) url.searchParams.set("password", device.password);

    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok)
      throw new Error(
        `Tasmota HTTP ${response.status}: ${await response.text()}`,
      );
    return response.json();
  }

  status(name: string) {
    return this.command(name, "Status 0");
  }
  power(name: string, on: boolean, index = 1) {
    return this.command(
      name,
      `Power${index > 1 ? index : ""} ${on ? "ON" : "OFF"}`,
    );
  }
  dimmer(name: string, percent: number) {
    return this.command(
      name,
      `Dimmer ${Math.max(0, Math.min(100, Math.round(percent)))}`,
    );
  }
}
