import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export interface RequestContext {
  requestId: string;
  userId?: number;
  path?: string;
}

export type RequestHeaderReader = () => Promise<{ get(name: string): string | null } | null>;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.-]{8,64}$/;
const storage = new AsyncLocalStorage<RequestContext>();
let headerReader: RequestHeaderReader | undefined;

/** Validate an incoming correlation ID header or return undefined when missing/invalid. */
export function normalizeRequestId(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

/** Generate a fresh 128-bit correlation ID. */
export function mintRequestId(): string {
  return randomBytes(16).toString("hex");
}

/** Current request correlation context when running inside `runWithRequestContext`. */
export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Merge extra fields (such as authenticated userId) into an active request context. */
export function enrichRequestContext(patch: Partial<Omit<RequestContext, "requestId">>): void {
  const store = storage.getStore();
  if (!store) return;
  if (patch.userId !== undefined) store.userId = patch.userId;
  if (patch.path !== undefined) store.path = patch.path;
}

/**
 * Registers a lazy Next.js `headers()` reader at server startup so non-action code paths
 * (such as RSC renders triggering `db.slow_query`) can read the proxy-stamped `x-request-id`
 * without pulling `next/headers` into shared or Electron bundles.
 */
export function setRequestHeaderReader(reader: RequestHeaderReader | undefined): void {
  headerReader = reader;
}

/** Resolves the active request's correlation ID from ALS first, then registered request headers. */
export async function resolveRequestId(): Promise<string | undefined> {
  const existing = storage.getStore()?.requestId;
  if (existing) return existing;
  if (!headerReader) return undefined;
  try {
    const hdrs = await headerReader();
    return normalizeRequestId(hdrs?.get("x-request-id"));
  } catch {
    return undefined;
  }
}

/** Execute `fn` with a bound per-request correlation context across async awaits. */
export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/** Bind a Route Handler request's `x-request-id` (or newly minted ID) and path across execution. */
export function withRequestContext<T>(
  request: { headers?: { get?: (name: string) => string | null }; url?: string } | undefined,
  fn: () => T,
): T {
  const existing = storage.getStore();
  if (existing) return fn();
  let incoming: string | null | undefined;
  let routePath: string | undefined;
  try {
    incoming = request?.headers?.get?.("x-request-id");
  } catch {
    incoming = undefined;
  }
  try {
    routePath = request?.url ? new URL(request.url, "http://localhost").pathname : undefined;
  } catch {
    routePath = undefined;
  }
  const requestId = normalizeRequestId(incoming) ?? mintRequestId();
  return storage.run({ requestId, ...(routePath ? { path: routePath } : {}) }, fn);
}
