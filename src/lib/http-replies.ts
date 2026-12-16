export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** A file from this app never runs, frames or loads anything when a browser opens it. */
export const DOWNLOAD_POLICY = "default-src 'none'; frame-ancestors 'none'; sandbox";

/**
 * A file answered by this app. The disposition is `attachment` (a download) or `inline` (a calendar
 * subscription); a name that a user typed must go through `contentDisposition`.
 */
export function fileReply(
  body: BodyInit,
  {
    contentType,
    disposition,
    headers,
  }: { contentType: string; disposition: string; headers?: Record<string, string> },
): Response {
  return new Response(body, {
    headers: {
      ...headers,
      ...NO_STORE,
      "Content-Type": contentType,
      "Content-Disposition": disposition,
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": DOWNLOAD_POLICY,
    },
  });
}

/** Headers of every 429: when to try again, and never cached. */
export function retryAfter(refusal: { retryAfterSeconds: number }): Record<string, string> {
  return { ...NO_STORE, "Retry-After": String(refusal.retryAfterSeconds) };
}

/** An answer with a status and no body. */
export function emptyReply(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...NO_STORE, ...headers } });
}
