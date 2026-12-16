import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { isHttpsPublicOrigin, isLoopbackHostname, parseHttpUrl } from "@/lib/auth/https-origin";
import { DEFAULT_IDLE_TIMEOUT_MINUTES, isIdleExpired } from "@/lib/auth/idle-timeout";
import { normalizeRequestId } from "@/lib/request-context";

/**
 * Next.js 16 proxy (formerly middleware): per-request nonce-based CSP + the
 * authentication gate (module #4): unauthenticated requests only reach /login,
 * the Auth.js routes and the PWA manifest — everything else redirects to
 * /login. A request that carried a session cookie which no longer decodes gets
 * /login?reason=expired so the login page announces the expiry politely; so
 * does one whose user has been idle past their idle sign-out time.
 * Session integrity (SessionVersion revocation stamp) is enforced per request
 * in src/lib/auth/provider.ts and callbacks.jwt — this gate is routing, not
 * the last defence.
 */
/**
 * /api/calendar-feed (a project's calendar) and /calendar/feed (a person's to-dos) are read by
 * calendar apps, which carry no session: each route admits a request only by the secret link in
 * its path, and sets its own no-store.
 */
const PUBLIC_PATHS = [
  "/login",
  "/api/auth",
  "/api/calendar-feed",
  "/api/health",
  "/calendar/feed",
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
];
const HSTS_HEADER = "max-age=63072000; includeSubDomains; preload";

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((c) => c.name.includes("authjs.session-token") && c.value.length > 0);
}

function clearSessionCookies(request: NextRequest, response: NextResponse): void {
  for (const c of request.cookies.getAll()) {
    if (c.name.includes("authjs.session-token")) {
      const secure = c.name.startsWith("__Secure-");
      response.cookies.set(c.name, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        sameSite: "lax",
        ...(secure ? { secure: true } : {}),
      });
    }
  }
}

function shouldUseSecureSessionCookie(request: NextRequest): boolean {
  const authUrl = parseHttpUrl(process.env.AUTH_URL);
  if (authUrl) return authUrl.protocol === "https:";
  const trustedProxies = Number(process.env.TRUSTED_PROXY_COUNT ?? "0");
  if (request.headers.has("x-forwarded-proto") && !(trustedProxies > 0)) {
    return false;
  }
  return request.nextUrl.protocol === "https:";
}

function isHttpsTransport(request: NextRequest): boolean {
  const authUrlRaw = process.env.AUTH_URL?.trim();
  if (authUrlRaw) return isHttpsPublicOrigin(authUrlRaw);
  return shouldUseSecureSessionCookie(request) && !isLoopbackHostname(request.nextUrl.hostname);
}

function applySecurityHeaders(
  headers: Headers,
  opts: { csp: string; https: boolean; noStore: boolean },
): void {
  headers.set("Content-Security-Policy", opts.csp);
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (opts.https) {
    headers.set("Strict-Transport-Security", HSTS_HEADER);
  }
  if (opts.noStore) {
    headers.set("Cache-Control", "no-store, private");
    headers.set("Vary", "Cookie");
  }
}

export async function proxy(request: NextRequest) {
  const https = isHttpsTransport(request);
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const scriptSrc = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(process.env.NODE_ENV === "development" ? ["'unsafe-eval'"] : []),
  ].join(" ");
  const csp = [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const { pathname } = request.nextUrl;
  const requestId = normalizeRequestId(request.headers.get("x-request-id")) ?? crypto.randomUUID();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // The address the page is being built for. A layout cannot read it any other way, and the
  // sticky board needs it to come with the page instead of after it. Set, never merged, so a
  // browser cannot name a screen of its own.
  requestHeaders.set("x-page-url", `${pathname}${request.nextUrl.search}`);

  const publicPath = isPublic(pathname);
  if (!publicPath) {
    const token = await getToken({
      req: request,
      secret: process.env.AUTH_SECRET,
      secureCookie: shouldUseSecureSessionCookie(request),
    });
    const appToken = token?.appToken as
      | { mustChangePassword?: boolean; idleTimeoutMinutes?: number; lastActiveAt?: number }
      | undefined;
    const idle =
      !!token &&
      isIdleExpired(
        appToken?.lastActiveAt ?? token.iat ?? 0,
        appToken?.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES,
        Math.floor(Date.now() / 1000),
      );
    if (!token || idle) {
      const loginUrl = new URL("/login", request.url);
      if (hasSessionCookie(request)) loginUrl.searchParams.set("reason", "expired");
      const redirect = NextResponse.redirect(loginUrl);
      clearSessionCookies(request, redirect);
      redirect.headers.set("X-Request-Id", requestId);
      applySecurityHeaders(redirect.headers, { csp, https, noStore: true });
      return redirect;
    }
    if (appToken?.mustChangePassword && pathname !== "/change-password") {
      const changeUrl = new URL("/change-password", request.url);
      const redirect = NextResponse.redirect(changeUrl);
      redirect.headers.set("X-Request-Id", requestId);
      applySecurityHeaders(redirect.headers, { csp, https, noStore: true });
      return redirect;
    }
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("X-Request-Id", requestId);
  applySecurityHeaders(response.headers, { csp, https, noStore: !publicPath });
  return response;
}

/**
 * Two path families are left out (ADR-0026 §3, ADR-0031). Prefetches are not one of them: a
 * header a client can set must never decide whether the gate runs.
 *  - /api/files: the proxy buffers every request body up to 10 MB, and
 *    attachment uploads stream up to 25 MB. Those handlers check the session,
 *    same-origin and access themselves and set their own headers.
 *  - /api/internal: machine-to-machine routes a scheduler calls with a bearer
 *    token and no session cookie (the push dispatch). Behind this gate they
 *    were redirected to /login and never ran. Each of them authenticates its
 *    bearer token itself, with a timing-safe compare.
 * src/tests/proxy-matcher.test.ts compiles this with Next's own matcher code.
 */
export const config = {
  matcher: [
    {
      source:
        "/((?!_next/static(?:/|$)|_next/image(?:/|$)|favicon\\.ico(?:/|$)|icons/|sw\\.js(?:/|$)|robots\\.txt(?:/|$)|api/files(?:/|$)|api/internal(?:/|$)).*)",
    },
  ],
};
