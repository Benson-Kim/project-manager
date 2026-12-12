import { headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { resolveTrustedIp } from "@/lib/net/client-ip";
import { logRefusal } from "@/lib/refusal-log";

/** Best-effort trusted client IP for Server Action audit attribution; null when unavailable. */
export async function getClientIp(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const { ip, anomaly } = resolveTrustedIp(hdrs, getEnv().TRUSTED_PROXY_COUNT);
    if (anomaly) logRefusal("client-ip", anomaly);
    return ip === "unknown" ? null : ip;
  } catch {
    return null;
  }
}
