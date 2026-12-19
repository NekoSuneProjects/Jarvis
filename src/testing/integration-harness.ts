import type {
  IntegrationState,
  JarvisIntegration,
} from "../integrations/types.js";

/** Test helpers for integrations: a fetch stub that records requests, and a contract check. */

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  json(): any;
}

export interface MockRoute {
  method?: string;
  /** A substring of the URL, or a pattern it must match. */
  match: string | RegExp;
  respond(
    request: RecordedRequest,
  ): Response | unknown | Promise<Response | unknown>;
}

/** A Response from a route's return value: Responses pass through, anything else is JSON. */
const toResponse = (value: unknown) =>
  value instanceof Response ? value : Response.json(value ?? null);

/**
 * Replaces globalThis.fetch while `body` runs. Requests matching no route get a 404, so a
 * test fails loudly instead of reaching a real service.
 */
export async function withMockFetch<T>(
  routes: MockRoute[],
  body: (requests: RecordedRequest[]) => Promise<T>,
): Promise<T> {
  const requests: RecordedRequest[] = [];
  const realFetch = globalThis.fetch;

  globalThis.fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = (
      init.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const body = typeof init.body === "string" ? init.body : undefined;
    const request: RecordedRequest = {
      method,
      url,
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body,
      json: () => JSON.parse(body ?? "null"),
    };
    requests.push(request);

    const route = routes.find(
      (candidate) =>
        (!candidate.method || candidate.method.toUpperCase() === method) &&
        (typeof candidate.match === "string"
          ? url.includes(candidate.match)
          : candidate.match.test(url)),
    );
    if (!route)
      return new Response(`No mock route for ${method} ${url}`, {
        status: 404,
      });
    return toResponse(await route.respond(request));
  };

  try {
    return await body(requests);
  } finally {
    globalThis.fetch = realFetch;
  }
}

const STATES: IntegrationState[] = [
  "disabled",
  "disconnected",
  "connecting",
  "connected",
  "error",
];

/**
 * Checks that an integration behaves the way IntegrationManager expects. Returns the
 * problems found; an empty list means it passed.
 */
export async function checkIntegrationContract(
  integration: JarvisIntegration,
  expect: { connects?: boolean } = {},
): Promise<string[]> {
  const problems: string[] = [];
  const check = (ok: boolean, problem: string) => {
    if (!ok) problems.push(problem);
  };

  check(
    typeof integration.id === "string" && /^[a-z0-9-]+$/.test(integration.id),
    "id must be lowercase-dashed",
  );
  check(
    typeof integration.name === "string" && integration.name.length > 0,
    "name must not be empty",
  );
  check(
    Array.isArray(integration.capabilities) &&
      integration.capabilities.every((item) => typeof item === "string"),
    "capabilities must be a list of strings",
  );
  check(
    STATES.includes(integration.state),
    `unknown starting state ${integration.state}`,
  );

  try {
    await integration.connect();
  } catch (error) {
    problems.push(
      `connect threw: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (expect.connects === true)
    check(
      integration.state === "connected",
      `expected connected, got ${integration.state}`,
    );
  if (expect.connects === false) {
    check(
      integration.state === "disabled",
      `an unconfigured integration should be disabled, got ${integration.state}`,
    );
  }

  try {
    const health = await integration.health();
    check(
      typeof health?.ok === "boolean",
      "health must return { ok: boolean }",
    );
    if (expect.connects === true)
      check(health.ok, `health failed: ${health.detail ?? "no detail"}`);
  } catch (error) {
    problems.push(
      `health threw instead of returning ok: false: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (integration.discover && integration.state === "connected") {
    try {
      const found = await integration.discover();
      check(
        Array.isArray(found.capabilities),
        "discover must return a capabilities list",
      );
    } catch (error) {
      problems.push(
        `discover threw: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  try {
    await integration.disconnect();
  } catch (error) {
    problems.push(
      `disconnect threw: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  check(
    integration.state !== "connected",
    "state must not stay connected after disconnect",
  );

  return problems;
}
