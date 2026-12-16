import { isDatabaseTimeout, isDatabaseUnavailable } from "./errors";
import { emptyReply, NO_STORE, retryAfter } from "./http-replies";
import { safeErrorMeta } from "./log";
import { messages } from "./messages";
import { PdfLimitError } from "./pdf";
import { isRowUnavailable } from "./row-access";

const M = messages.downloadRefused;

const REFUSAL_POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";

type RefusalStatus = 401 | 404 | 422 | 429 | 500 | 503;

const REASON: Record<Exclude<RefusalStatus, 429>, string> = {
  401: messages.errors.UNAUTHENTICATED,
  404: M.unavailable,
  422: M.tooLarge,
  500: messages.errors.INTERNAL,
  503: messages.errors.databaseUnavailable,
};

function refusalPage(reason: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${M.title}</title>
<style>
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
main { display: grid; min-height: 90vh; place-content: center; gap: 12px; padding: 16px; text-align: center; }
h1, p { margin: 0; }
h1 { font-size: 20px; }
</style>
<main>
<h1>${M.title}</h1>
<p>${reason}</p>
<p><a href="/">${messages.app.goHome}</a></p>
</main>
</html>`;
}

function refuse(
  request: Request,
  status: RefusalStatus,
  reason: string,
  headers: Record<string, string>,
): Response {
  if (!request.headers.get("accept")?.includes("text/html")) return emptyReply(status, headers);
  return new Response(refusalPage(reason), {
    status,
    headers: {
      ...headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": REFUSAL_POLICY,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * A download that cannot be given. A browser following the link reads why; any other caller gets
 * the status alone. The page holds fixed text only: nothing from the request is written into it.
 */
export function refuseDownload(request: Request, status: Exclude<RefusalStatus, 429>): Response {
  return refuse(request, status, REASON[status], NO_STORE);
}

export function refuseBusyDownload(
  request: Request,
  refusal: { retryAfterSeconds: number },
): Response {
  return refuse(request, 429, M.tooMany(refusal.retryAfterSeconds), retryAfter(refusal));
}

/** A download whose build threw. Absent and forbidden records answer alike (404). */
export function failedDownload(request: Request, name: string, err: unknown): Response {
  if (err instanceof PdfLimitError) return refuseDownload(request, 422);
  if (isRowUnavailable(err)) return refuseDownload(request, 404);
  if (isDatabaseUnavailable(err)) return refuseDownload(request, 503);
  if (isDatabaseTimeout(err)) {
    return refuse(request, 503, messages.errors.databaseTimeout, NO_STORE);
  }
  console.error(`[exports.${name}] failed:`, safeErrorMeta(err));
  return refuseDownload(request, 500);
}
