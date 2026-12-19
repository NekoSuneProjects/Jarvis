export type IntegrationState =
  "disabled" | "disconnected" | "connecting" | "connected" | "error";

export interface IntegrationHealth {
  ok: boolean;
  detail?: string;
}

/** What an integration found it can do once connected. */
export interface IntegrationDiscovery {
  capabilities: string[];
  detail?: Record<string, unknown>;
}

export interface JarvisIntegration {
  readonly id: string;
  readonly name: string;
  readonly capabilities: string[];
  /** True for the stand-ins used by JARVIS_MOCK_INTEGRATIONS. */
  readonly mock?: boolean;
  state: IntegrationState;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  health(): Promise<IntegrationHealth>;
  discover?(): Promise<IntegrationDiscovery>;
}
