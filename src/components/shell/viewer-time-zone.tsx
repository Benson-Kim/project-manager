"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { VIEWER_TIME_ZONE_COOKIE, resolveTimeZone } from "@/lib/local-time";

const YEAR = 60 * 60 * 24 * 365;

function cookieValue(): string | null {
  const prefix = `${VIEWER_TIME_ZONE_COOKIE}=`;
  const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

/**
 * Tells the server which calendar day this browser is on (ADR-0077): writes the PC's IANA zone to
 * a cookie and re-renders once when it changes, so "today" on the calendar, the planner and the
 * lists is the viewer's day and not the server's UTC day. Writes nothing when it has not changed,
 * so there is no refresh loop; a zone change (travel, DST) corrects itself on the next load.
 */
export function ViewerTimeZone() {
  const router = useRouter();
  useEffect(() => {
    const zone = resolveTimeZone();
    const encoded = encodeURIComponent(zone);
    if (cookieValue() === encoded) return;
    const secure = location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${VIEWER_TIME_ZONE_COOKIE}=${encoded}; path=/; max-age=${YEAR}; samesite=lax${secure}`;
    router.refresh();
  }, [router]);
  return null;
}
