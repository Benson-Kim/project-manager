import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { isSameOrigin } from "@/lib/files/http";
import { safeErrorMeta } from "@/lib/log";
import { takeUserSlot } from "@/lib/rate-limit";
import { enrichRequestContext, withRequestContext } from "@/lib/request-context";
import { releaseEditSession } from "@/modules/edit-sessions/repository/edit-sessions";
import {
  permissionFor,
  releaseEditSessionInput,
  type ReleaseEditSessionInput,
} from "@/modules/edit-sessions/schemas/edit-session";

/**
 * POST /api/edit-sessions/release — an editor closing: the page's last word as it goes, sent with
 * navigator.sendBeacon, which can only post to a URL. It removes the caller's own presence row for
 * one record and nothing else. Same-origin and a session are checked here as well as in the proxy;
 * the record's read permission as for the heartbeat. Nothing is answered but a status.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX = 1024;

const status = (code: number) => new Response(null, { status: code, headers: NO_STORE });

type BodyRead = { ok: true; text: string } | { ok: false; status: 400 | 413 };

/** Reads at most BODY_MAX bytes: a larger declared or streamed body is dropped, never buffered. */
async function readCapped(request: Request): Promise<BodyRead> {
  if (Number(request.headers.get("content-length")) > BODY_MAX) return { ok: false, status: 413 };
  if (!request.body) return { ok: true, text: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_MAX) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

function parseBody(text: string): ReleaseEditSessionInput | null {
  if (text.length === 0) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = releaseEditSessionInput.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function POST(request: Request): Promise<Response> {
  return withRequestContext(request, async () => {
    if (!isSameOrigin(request.headers)) return status(403);
    const session = await auth.getSession();
    if (!session) return status(401);
    enrichRequestContext({ userId: session.userId });
    if (!takeUserSlot("actions", session.userId).allowed) return status(429);
    const body = await readCapped(request);
    if (!body.ok) return status(body.status);
    const input = parseBody(body.text);
    if (!input) return status(400);
    if (!can(session.role, permissionFor(input.entityName))) return status(403);
    try {
      await releaseEditSession(input, session.userId);
    } catch (error) {
      console.error("[edit-sessions] release failed:", { reason: safeErrorMeta(error).message });
      return status(500);
    }
    return status(204);
  });
}
