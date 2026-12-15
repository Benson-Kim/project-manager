import { parseHttpUrl } from "@/lib/auth/https-origin";
import { contentDisposition } from "@/lib/file-names";
import { DOWNLOAD_POLICY, NO_STORE } from "@/lib/http-replies";

/**
 * HTTP helpers for the /api/files handlers (ADR-0026 §3). Those routes are
 * outside the proxy matcher (bodies stream), so they set their own headers
 * and their own CSRF check. Server only.
 */

function parseTrustedProxyCount(raw: string | undefined): number {
  const trimmed = raw?.trim() ?? "";
  return /^\d+$/.test(trimmed) ? Number(trimmed) : 0;
}

function selectTrustedHeaderHop(raw: string, trustedProxyCount: number): string | null {
  const parts = raw.split(",").map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part.length === 0)) return null;
  if (parts.length > 1 && parts.length < trustedProxyCount) return null;
  const idx =
    parts.length >= trustedProxyCount ? parts.length - trustedProxyCount : parts.length - 1;
  return parts[idx] ?? null;
}

function normalizeHostForProtocol(rawHost: string, protocol: string): string | null {
  const trimmed = rawHost.trim();
  if (!trimmed || /[/?#@\s\\]/.test(trimmed)) return null;
  try {
    const url = new URL(`${protocol}//${trimmed}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      return null;
    }
    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * STANDARDS §4: a mutating Route Handler must verify Origin/Sec-Fetch-Site
 * itself. A browser always sends Origin on a POST; the host comparison follows
 * Next's own Server Action check (x-forwarded-host when trusted proxies set it),
 * normalizing case/default ports and checking scheme when Sec-Fetch-Site is absent.
 */
export function isSameOrigin(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (origin === null) return site === "same-origin";

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (
    (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") ||
    originUrl.username ||
    originUrl.password
  ) {
    return false;
  }

  const trustedProxies = parseTrustedProxyCount(process.env.TRUSTED_PROXY_COUNT);

  if (site === null) {
    const authUrl = parseHttpUrl(process.env.AUTH_URL);
    if (authUrl && originUrl.protocol !== authUrl.protocol) return false;
    if (trustedProxies > 0) {
      const rawProto = headers.get("x-forwarded-proto");
      if (rawProto !== null) {
        const proto = selectTrustedHeaderHop(rawProto, trustedProxies)?.toLowerCase();
        if (proto !== "http" && proto !== "https") return false;
        if (`${proto}:` !== originUrl.protocol) return false;
      }
    }
  }

  const rawXfh = trustedProxies > 0 ? headers.get("x-forwarded-host") : null;
  let candidateHost: string | null;
  if (rawXfh !== null) {
    candidateHost = selectTrustedHeaderHop(rawXfh, trustedProxies);
  } else {
    candidateHost = headers.get("host");
  }
  if (candidateHost === null) return false;

  const expectedHost = normalizeHostForProtocol(candidateHost, originUrl.protocol);
  return expectedHost !== null && originUrl.host.toLowerCase() === expectedHost;
}

const BASE_HEADERS = {
  ...NO_STORE,
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/** A JSON answer in the ActionResult shape the client already understands. */
export function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...BASE_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * Headers for a stored file: always a download (never rendered in the app's
 * origin), never sniffed into something else, never cached, range requests
 * refused, and sandboxed with frame-ancestors 'none'.
 */
export function downloadHeaders(file: {
  fileName: string;
  contentType: string;
  size: number;
}): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "Content-Type": file.contentType,
    "Content-Length": String(file.size),
    "Accept-Ranges": "none",
    "Content-Disposition": contentDisposition(file.fileName),
    "Content-Security-Policy": DOWNLOAD_POLICY,
  };
}
