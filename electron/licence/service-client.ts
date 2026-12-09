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
    const reply = await readBoundedJsonResponse(response);
    if (!response.ok) throw new LicenceServiceError(errorCode(reply.error));
    return reply;
  }
}

async function readBoundedJsonResponse(response: Response): Promise<{ error?: unknown }> {
  const declared = response.headers?.get("content-length");
  if (declared !== null && declared !== undefined) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_SERVICE_RESPONSE_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return {};
    }
  }
  if (!response.body) {
    return (await response.json().catch(() => ({}))) as { error?: unknown };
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
        return {};
      }
      chunks.push(value);
    }
  } catch {
    return {};
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed = JSON.parse(utf8Decoder.decode(combined)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as { error?: unknown })
      : {};
  } catch {
    return {};
  }
}
