import { NextResponse } from "next/server";
import { createCoalescedProbe } from "@/lib/coalesced-probe";
import { execProc } from "@/lib/db";
import { safeErrorMeta } from "@/lib/log";
import { withRequestContext } from "@/lib/request-context";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const HEALTH_PROBE_KEY = Symbol.for("modulus.health.coalescedProbe");

function getHealthProbe() {
  const g = globalThis as Record<
    symbol,
    ReturnType<typeof createCoalescedProbe<unknown[]>> | undefined
  >;
  g[HEALTH_PROBE_KEY] ??= createCoalescedProbe<unknown[]>({ ttlMs: 1_500 });
  return g[HEALTH_PROBE_KEY];
}

/**
 * Unauthenticated liveness/readiness probe for container HEALTHCHECK.
 * Coalesces concurrent requests and caches the result briefly so bursts cannot
 * exhaust SQL Server pool capacity. Runs only the lightweight dbo.usp_Role_List lookup.
 */
export async function GET(request?: Request): Promise<NextResponse> {
  return withRequestContext(request, async () => {
    try {
      await getHealthProbe().run(() => execProc("usp_Role_List"));
      return NextResponse.json({ ok: true }, { status: 200, headers: NO_STORE });
    } catch (error) {
      const meta = safeErrorMeta(error);
      console.error("[health] probe failed:", {
        reason: meta.message,
        ...(meta.code ? { code: meta.code } : {}),
      });
      return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
    }
  });
}
