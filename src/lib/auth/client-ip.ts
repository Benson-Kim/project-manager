import { headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { getTrustedIp } from "./trusted-ip";

/** Best-effort trusted client IP for Server Action audit attribution; null when unavailable. */
export async function getClientIp(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const ip = getTrustedIp(hdrs, getEnv().TRUSTED_PROXY_COUNT);
    return ip === "unknown" ? null : ip;
  } catch {
    return null;
  }
}
