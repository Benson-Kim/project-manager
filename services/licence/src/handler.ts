import { buyCsp } from "./buy-page";
import { sameSecret } from "./crypto";
import { verifyPaddleSignature } from "./paddle";
import type { PurchaseService } from "./purchases";
import { MAX_REPORTED_USE, type LicenceService, type Outcome, type ServiceError } from "./service";

export type LogEvent = Record<string, string | number | boolean | null>;

export interface HandlerDeps {
  service: LicenceService;
  adminToken: string;
  readToken?: string;
  log?: (event: LogEvent) => void;
  adminPage: { html: string; style: string; script: string };
  /** Selling through Paddle; left out, the buy page and the webhook do not exist. */
  paddle?: {
    purchases: PurchaseService;
    webhookSecret: string;
    buyPage: { html: string; script: string };
  };
  /** Selling is set up but broken: its routes answer 503, so that Paddle sends its events again. */
  sellingBroken?: boolean;
  /** Settings the owner has to fix, shown on the admin page. */
  warnings?: readonly string[];
  strictClientIp?: boolean;
  healthCacheMs?: number;
  now?: () => number;
}

type Body = Record<string, unknown>;
type Route = (body: Body, client: string | null) => Promise<Response>;
type Scope = "read" | "mint";

const MAX_BODY = 16_384;
const MAX_WEBHOOK_BODY = 524_288;
const MAX_IP_LENGTH = 45;
const DEFAULT_HEALTH_CACHE_MS = 30_000;
const utf8Decoder = new TextDecoder();

/**
 * Validate and canonicalize a single IPv4 or IPv6 literal from `cf-connecting-ip`
 * using Web-Standards primitives only (no Node built-ins required).
 */
export function normalizeClientIp(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_IP_LENGTH) return null;
  if (/[\s%\u0000-\u001f\u007f]/u.test(trimmed)) return null;

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(trimmed)) {
    const octets = trimmed.split(".");
    for (const part of octets) {
      const value = Number(part);
      if (value < 0 || value > 255 || String(value) !== part) return null;
    }
    return trimmed;
  }

  if (trimmed.includes(":") && /^[0-9a-f:.]+$/i.test(trimmed)) {
    try {
      const parsed = new URL(`http://[${trimmed}]/`);
      if (parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")) {
        const canonical = parsed.hostname.slice(1, -1).toLowerCase();
        return canonical.length <= MAX_IP_LENGTH ? canonical : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

const PATTERNS = {
  email: /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/,
  machineHash: /^[0-9a-f]{64}$/,
  code: /^\d{6}$/,
  id: /^[A-Za-z0-9_-]{22}$/,
  purchase: /^(txn|sub)_[a-z0-9]{26}$/,
  nonce: /^[A-Za-z0-9_-]{16,64}$/,
  version: /^[0-9A-Za-z.+-]{1,32}$/,
  proof: /^[A-Za-z0-9_-]{43}$/,
} as const;

const STATUS: Record<ServiceError, number> = {
  invalid_code: 400,
  trial_used: 409,
  rate_limited: 429,
  unknown_licence: 404,
  not_found: 404,
  not_convertible: 409,
  mail_unavailable: 503,
};

const SECURITY_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

class InvalidRequest extends Error {}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8" },
  });
}

function sellingUnavailable(): Response {
  return new Response("Buying is not available right now. Please try again later.", {
    status: 503,
    headers: { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

const SELLING_PATHS = ["/v1/paddle/webhook", "/buy", "/buy.js"];

function reply<T>(outcome: Outcome<T>): Response {
  return outcome.ok
    ? json(200, outcome.value ?? {})
    : json(STATUS[outcome.error], { error: outcome.error });
}

function match(body: Body, name: string, pattern: RegExp): string {
  const value = body[name];
  if (typeof value !== "string" || !pattern.test(value)) throw new InvalidRequest(name);
  return value;
}

function duration(body: Body, name: string, max: number): number {
  const value = body[name] ?? 0;
  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > max) {
    throw new InvalidRequest(name);
  }
  return value as number;
}

function text(body: Body, name: string, min: number, max: number): string {
  const value = body[name] ?? "";
  if (typeof value !== "string") throw new InvalidRequest(name);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) throw new InvalidRequest(name);
  return trimmed;
}

function oneOf<T extends string>(body: Body, name: string, values: readonly T[]): T {
  const value = body[name];
  if (typeof value !== "string" || !values.includes(value as T)) throw new InvalidRequest(name);
  return value as T;
}

function flag(body: Body, name: string): boolean {
  const value = body[name];
  if (typeof value !== "boolean") throw new InvalidRequest(name);
  return value;
}

function exact(body: Body, fields: readonly string[]): void {
  for (const key of Object.keys(body)) if (!fields.includes(key)) throw new InvalidRequest(key);
}

async function readLimitedText(request: Request, max = MAX_BODY): Promise<string> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > max) throw new InvalidRequest("size");
  }
  if (!request.body) {
    const raw = await request.text();
    if (raw.length > max) throw new InvalidRequest("size");
    return raw;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new InvalidRequest("size");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return utf8Decoder.decode(combined);
}

async function readBody(request: Request): Promise<Body> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) throw new InvalidRequest("content-type");
  const raw = await readLimitedText(request);
  if (raw.length > MAX_BODY) throw new InvalidRequest("size");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InvalidRequest("json");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InvalidRequest("json");
  }
  return parsed as Body;
}

export function createHandler(deps: HandlerDeps): (request: Request) => Promise<Response> {
  const { service } = deps;
  const kinds = ["free", "full"] as const;

  const strict =
    (fields: readonly string[], route: Route): Route =>
    (body, client) => {
      exact(body, fields);
      return route(body, client);
    };

  const publicRoutes: Record<string, Route> = {
    "/v1/trial/start": strict(["email", "machineHash"], async (b, client) => {
      const outcome = await service.startTrial(
        match(b, "email", PATTERNS.email),
        match(b, "machineHash", PATTERNS.machineHash),
        client,
      );
      return outcome.ok || !["rate_limited", "mail_unavailable"].includes(outcome.error)
        ? json(202, {})
        : reply(outcome);
    }),
    "/v1/trial/verify": strict(["email", "machineHash", "code"], async (b, client) =>
      reply(
        await service.verifyTrial(
          match(b, "email", PATTERNS.email),
          match(b, "machineHash", PATTERNS.machineHash),
          match(b, "code", PATTERNS.code),
          client,
        ),
      ),
    ),
    "/v1/checkin": strict(
      ["licenceId", "machineHash", "nonce", "usedMs", "proof"],
      async (b, client) =>
        reply(
          await service.checkIn(
            match(b, "licenceId", PATTERNS.id),
            match(b, "machineHash", PATTERNS.machineHash),
            match(b, "nonce", PATTERNS.nonce),
            duration(b, "usedMs", MAX_REPORTED_USE),
            match(b, "proof", PATTERNS.proof),
            client,
          ),
        ),
    ),
    "/v1/licence/redeem": strict(["code", "machineHash"], async (b, client) =>
      reply(
        await service.redeem(
          match(b, "code", PATTERNS.id),
          match(b, "machineHash", PATTERNS.machineHash),
          client,
        ),
      ),
    ),
    "/v1/feedback": strict(
      ["licenceId", "machineHash", "body", "appVersion", "proof"],
      async (b, client) =>
        reply(
          await service.recordFeedback(
            match(b, "licenceId", PATTERNS.id),
            match(b, "machineHash", PATTERNS.machineHash),
            text(b, "body", 1, 5000),
            match(b, "appVersion", PATTERNS.version),
            match(b, "proof", PATTERNS.proof),
            client,
          ),
        ),
    ),
    "/v1/consent": strict(
      ["licenceId", "machineHash", "kind", "granted", "quote", "displayName", "proof"],
      async (b, client) =>
        reply(
          await service.recordConsent(
            match(b, "licenceId", PATTERNS.id),
            match(b, "machineHash", PATTERNS.machineHash),
            {
              kind: oneOf(b, "kind", ["testimonial", "name"] as const),
              granted: flag(b, "granted"),
              quote: text(b, "quote", 0, 2000),
              displayName: text(b, "displayName", 0, 120) || null,
            },
            match(b, "proof", PATTERNS.proof),
            client,
          ),
        ),
    ),
  };

  const adminRoutes: Record<
    string,
    {
      scope: Scope;
      run: (
        body: Body,
        client: string,
        scope: Scope,
      ) => Promise<{ response: Response; audited?: boolean }>;
    }
  > = {
    "/v1/admin/testers": {
      scope: "read",
      run: async (b) => {
        exact(b, []);
        return {
          response: json(200, {
            testers: await service.listTesters(),
            trial: service.trial,
            warnings: deps.warnings ?? [],
          }),
        };
      },
    },
    "/v1/admin/feedback": {
      scope: "read",
      run: async (b) => {
        exact(b, ["licenceId"]);
        return {
          response: json(200, {
            feedback: await service.listFeedback(match(b, "licenceId", PATTERNS.id)),
          }),
        };
      },
    },
    "/v1/admin/history": {
      scope: "read",
      run: async (b) => {
        exact(b, ["licenceId"]);
        return {
          response: json(200, {
            events: await service.listLicenceEvents(match(b, "licenceId", PATTERNS.id)),
          }),
        };
      },
    },
    "/v1/admin/convert": {
      scope: "mint",
      run: async (b, client, scope) => {
        exact(b, ["licenceId", "kind", "confirm"]);
        const licenceId = match(b, "licenceId", PATTERNS.id);
        const kind = oneOf(b, "kind", [...kinds, "trial"] as const);
        // A trial ends a licence's full use, so the request has to name the licence a second time.
        if (kind === "trial" && b.confirm !== licenceId) {
          return { response: json(400, { error: "not_confirmed" }) };
        }
        const outcome = await service.convert(licenceId, kind, {
          action: "/v1/admin/convert",
          scope,
          client,
          detail: auditDetail(b),
        });
        return { response: reply(outcome), audited: outcome.ok };
      },
    },
    "/v1/admin/issue": {
      scope: "mint",
      run: async (b, client, scope) => {
        exact(b, ["kind"]);
        const outcome = await service.issueRedeemable(oneOf(b, "kind", kinds), {
          action: "/v1/admin/issue",
          scope,
          client,
          detail: auditDetail(b),
        });
        return { response: reply(outcome), audited: outcome.ok };
      },
    },
    "/v1/admin/purchase/resend": {
      scope: "mint",
      run: async (b) => {
        exact(b, ["purchaseId"]);
        if (deps.sellingBroken) return { response: sellingUnavailable() };
        const sent = await deps.paddle?.purchases.resend(match(b, "purchaseId", PATTERNS.purchase));
        return { response: sent ? json(200, {}) : json(404, { error: "not_found" }) };
      },
    },
  };

  const log = (event: LogEvent) => deps.log?.(event);

  async function scopeOf(request: Request): Promise<Scope | null> {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const full = deps.adminToken.length >= 32 && (await sameSecret(token, deps.adminToken));
    const read =
      deps.readToken !== undefined &&
      deps.readToken.length >= 32 &&
      (await sameSecret(token, deps.readToken));
    return full ? "mint" : read ? "read" : null;
  }

  /** `refused` is the status of a request that changed nothing, which a success never carries. */
  function auditDetail(body: Body, refused?: number): string | null {
    const detail: Record<string, string | number> = {};
    const id = body.licenceId;
    if (typeof id === "string" && PATTERNS.id.test(id)) detail.licenceId = id;
    const purchase = body.purchaseId;
    if (typeof purchase === "string" && PATTERNS.purchase.test(purchase)) {
      detail.purchaseId = purchase;
    }
    if (body.kind === "free" || body.kind === "full" || body.kind === "trial") {
      detail.kind = body.kind;
    }
    if (refused !== undefined) detail.refused = refused;
    return Object.keys(detail).length > 0 ? JSON.stringify(detail) : null;
  }

  async function handleAdmin(
    request: Request,
    pathname: string,
    route: {
      scope: Scope;
      run: (
        body: Body,
        client: string,
        scope: Scope,
      ) => Promise<{ response: Response; audited?: boolean }>;
    },
    client: string,
  ): Promise<Response> {
    if (await service.adminBlocked(client)) {
      log({ event: "admin_blocked", path: pathname, client });
      return json(429, { error: "rate_limited" });
    }
    const scope = await scopeOf(request);
    if (!scope) {
      const blocked = await service.noteAdminFailure(client);
      if (blocked) {
        await service
          .recordAdminEvent({ action: pathname, scope: "blocked", client, detail: null })
          .catch(() => undefined);
        log({ event: "admin_blocked", path: pathname, client });
        return json(429, { error: "rate_limited" });
      }
      await service
        .recordAdminEvent({ action: pathname, scope: "denied", client, detail: null })
        .catch(() => undefined);
      log({ event: "admin_denied", path: pathname, client });
      return json(401, { error: "unauthorised" });
    }
    if (route.scope === "mint" && scope !== "mint") {
      await service
        .recordAdminEvent({ action: pathname, scope: "forbidden", client, detail: null })
        .catch(() => undefined);
      log({ event: "admin_forbidden", path: pathname, client });
      return json(403, { error: "forbidden" });
    }
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
    const body = await readBody(request);
    const { response, audited } = await route.run(body, client, scope);
    if (!audited) {
      await service.recordAdminEvent({
        action: pathname,
        scope,
        client,
        detail: auditDetail(body, response.ok ? undefined : response.status),
      });
    }
    log({ event: "admin_action", path: pathname, scope, client, status: response.status });
    return response;
  }

  async function paddleWebhook(
    request: Request,
    paddle: NonNullable<HandlerDeps["paddle"]>,
  ): Promise<Response> {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
    const raw = await readLimitedText(request, MAX_WEBHOOK_BODY);
    const signature = request.headers.get("paddle-signature");
    if (!(await verifyPaddleSignature(raw, signature, paddle.webhookSecret, clockNow()))) {
      log({ event: "paddle_signature_refused" });
      return json(401, { error: "unauthorised" });
    }
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      throw new InvalidRequest("json");
    }
    const { unlisted, ...result } = await paddle.purchases.handle(event);
    log({ event: "paddle_event", ...result });
    if (unlisted) {
      log({ event: "paddle_unlisted_price", purchase: result.purchase, prices: unlisted });
    }
    return json(200, {});
  }

  const healthCacheMs = deps.healthCacheMs ?? DEFAULT_HEALTH_CACHE_MS;
  const clockNow = deps.now ?? (() => Date.now());
  let lastHealthyAt = -Infinity;

  // Selling being off does not fail the check, which is about check-ins. /buy already shows it.
  const healthy = () =>
    json(200, { status: "ok", ...(deps.sellingBroken && { selling: "unavailable" }) });

  async function health(method: string): Promise<Response> {
    if (method !== "GET") return json(405, { error: "method_not_allowed" });
    const now = clockNow();
    if (healthCacheMs > 0 && now - lastHealthyAt < healthCacheMs) {
      return healthy();
    }
    try {
      await service.checkHealth();
      lastHealthyAt = clockNow();
      return healthy();
    } catch (error) {
      lastHealthyAt = -Infinity;
      log({ event: "health_failed", error: error instanceof Error ? error.name : "unknown" });
      return json(503, { status: "unavailable" });
    }
  }

  return async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const parsedClient = normalizeClientIp(request.headers.get("cf-connecting-ip"));
    try {
      if (pathname === "/health") return await health(request.method);
      if (request.method === "GET" && pathname === "/admin")
        return adminAsset(deps.adminPage.html, "text/html");
      if (request.method === "GET" && pathname === "/admin.css") {
        return adminAsset(deps.adminPage.style, "text/css");
      }
      if (request.method === "GET" && pathname === "/admin.js") {
        return adminAsset(deps.adminPage.script, "text/javascript");
      }
      if (deps.sellingBroken && SELLING_PATHS.includes(pathname)) {
        log({ event: "selling_unavailable", path: pathname });
        return sellingUnavailable();
      }
      if (deps.paddle) {
        if (pathname === "/v1/paddle/webhook") return await paddleWebhook(request, deps.paddle);
        if (request.method === "GET" && pathname === "/buy") {
          return pageAsset(deps.paddle.buyPage.html, "text/html", buyCsp);
        }
        if (request.method === "GET" && pathname === "/buy.js") {
          return pageAsset(deps.paddle.buyPage.script, "text/javascript", buyCsp);
        }
      }
      const publicRoute = publicRoutes[pathname];
      const adminRoute = adminRoutes[pathname];
      if (!publicRoute && !adminRoute) return json(404, { error: "not_found" });
      if (deps.strictClientIp && !parsedClient) {
        log({ event: "invalid_client_ip", path: pathname });
        return json(400, { error: "invalid_client_ip" });
      }
      const client = parsedClient ?? "unknown";
      if (adminRoute) return await handleAdmin(request, pathname, adminRoute, client);
      if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
      const response = await publicRoute(await readBody(request), client);
      if (response.status === 429) log({ event: "rate_limited", path: pathname, client });
      return response;
    } catch (error) {
      if (error instanceof InvalidRequest) return json(400, { error: "invalid_request" });
      log({
        event: "internal_error",
        path: pathname,
        error: error instanceof Error ? error.name : "unknown",
      });
      return json(500, { error: "internal" });
    }
  };
}

const adminCsp =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function adminAsset(body: string, type: string): Response {
  return pageAsset(body, type, adminCsp);
}

function pageAsset(body: string, type: string, csp: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": `${type}; charset=utf-8`,
      "content-security-policy": csp,
      "x-frame-options": "DENY",
    },
  });
}
