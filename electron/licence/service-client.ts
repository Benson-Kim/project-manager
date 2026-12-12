const TIMEOUT = 15_000;
export const MAX_SERVICE_RESPONSE_BYTES = 262_144;
const utf8Decoder = new TextDecoder();

export class LicenceServiceError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const ERROR_CODE = /^[a-z_]{1,32}$/;

function errorCode(value: unknown): string {
  return typeof value === "string" && ERROR_CODE.test(value) ? value : "failed";
}

export function serviceBase(url: string | undefined): URL | null {
  if (!url) return null;
  try {
    const base = new URL(url);
    return base.protocol === "https:" && !base.username && !base.password && !base.search
      ? base
      : null;
  } catch {
    return null;
  }
}

export function resolveServiceUrl(
  built: string,
  enforce: boolean,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return enforce ? built : env.PM_LICENCE_URL || built;
}

export class LicenceServiceClient {
  constructor(
    private readonly base: URL,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async post(path: string, body: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(new URL(path, this.base), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new LicenceServiceError("offline");
    }
    const result = await readBoundedJsonResponse(response);
    if (!response.ok) {
      throw new LicenceServiceError(result.ok ? errorCode(result.data.error) : "failed");
    }
    if (!result.ok) {
      throw new LicenceServiceError("failed");
    }
    return result.data;
  }
}

type BoundedJsonResult =
  { ok: true; data: { error?: unknown } & Record<string, unknown> } | { ok: false };

function parseJsonObject(raw: string): BoundedJsonResult {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? { ok: true, data: parsed as { error?: unknown } & Record<string, unknown> }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

async function readBoundedJsonResponse(response: Response): Promise<BoundedJsonResult> {
  const declared = response.headers?.get("content-length");
  if (declared !== null && declared !== undefined) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_SERVICE_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false };
    }
  }
  if (!response.body) {
    try {
      const raw = await response.text();
      if (Buffer.byteLength(raw, "utf8") > MAX_SERVICE_RESPONSE_BYTES) {
        return { ok: false };
      }
      return parseJsonObject(raw);
    } catch {
      return { ok: false };
    }
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_SERVICE_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { ok: false };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false };
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return parseJsonObject(utf8Decoder.decode(combined));
}
