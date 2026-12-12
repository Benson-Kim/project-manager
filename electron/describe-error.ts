/**
 * Kept apart from log.ts: the web server imports the SQL service code, and the
 * logger's file access there would make `next build` trace the whole project.
 */
import os from "node:os";

/**
 * SQL Server reports the reason first and the summary last ("Cannot open backup
 * device ... Operating system error 5", then "BACKUP DATABASE is terminating
 * abnormally"), and node-mssql throws only the last of them, carrying the rest
 * on `precedingErrors`. Without these a client's log names what gave up but
 * never why, which is unfixable from here.
 */
const MAX_CAUSES = 8;

export function scrubSecrets(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, "$1 [REDACTED]")
    .replace(/\b([a-z][a-z0-9+.-]{1,15}:\/\/)([^:\s/@]+):([^\s/]+)@/gi, "$1[REDACTED]:[REDACTED]@")
    .replace(
      /\b(password|pwd|secret|token|apikey|api_key|sa_password|db_password|admin_token)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^;\s,&]+)/gi,
      "$1$2[REDACTED]",
    )
    .replace(
      /--(?:password|pwd|secret|token)\s+(?:"[^"]*"|'[^']*'|[^\s]+)/gi,
      "--secret [REDACTED]",
    )
    .replace(/-[Pp]\s+(?:"[^"]*"|'[^']*'|[^\s]+)/g, "-P [REDACTED]");
}

/** Replace OS user profile directories cleanly for user-facing dialogs and backup logs. */
export function redactUserPaths(text: string): string {
  const home = os.homedir();
  let out = text;
  if (home && home.length > 3) {
    out = out.split(home).join("~");
  }
  return out
    .replace(/[A-Za-z]:\\Users\\[^\\\r\n/:*?"<>|]+/gi, "~")
    .replace(/\/(?:Users|home)\/[^/\s\r\n]+/g, "~");
}

function relatedErrors(err: unknown): unknown[] {
  const out: unknown[] = [];
  const preceding = (err as { precedingErrors?: unknown } | null)?.precedingErrors;
  if (Array.isArray(preceding)) out.push(...preceding);
  const cause = (err as { cause?: unknown } | null)?.cause;
  if (cause !== undefined && cause !== null) out.push(cause);
  return out;
}

/** Messages behind `err`, oldest first, without their stacks. */
function causeMessages(err: unknown): string[] {
  const seen = new Set<unknown>(typeof err === "object" && err !== null ? [err] : []);
  const queue = relatedErrors(err);
  const out: string[] = [];
  while (queue.length > 0 && out.length < MAX_CAUSES) {
    const next = queue.shift();
    if (next === null || next === undefined) continue;
    if (typeof next === "object") {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...relatedErrors(next));
    }
    const raw = next instanceof Error ? next.message : String(next);
    const message = scrubSecrets(raw);
    if (message && !out.includes(message)) out.push(message);
  }
  return out;
}

/** For the log: the stack, plus every scrubbed message behind it. */
export function describeError(err: unknown): string {
  const rawHead = err instanceof Error ? (err.stack ?? err.message) : String(err);
  const cmd =
    err &&
    typeof err === "object" &&
    "cmd" in err &&
    typeof (err as { cmd?: unknown }).cmd === "string"
      ? ` [cmd: ${scrubSecrets((err as { cmd: string }).cmd)}]`
      : "";
  const head = scrubSecrets(rawHead) + cmd;
  const causes = causeMessages(err).filter((m) => !head.includes(m));
  return causes.length === 0 ? head : `${head}\nCaused by: ${causes.join("; ")}`;
}

/** For a dialog: the same messages, no stack or local user profile paths, so the reason is clear. */
export function errorMessage(err: unknown): string {
  const head = redactUserPaths(scrubSecrets(err instanceof Error ? err.message : String(err)));
  const causes = causeMessages(err)
    .map(redactUserPaths)
    .filter((m) => m !== head);
  return causes.length === 0 ? head : `${head}\n\n${causes.join("\n")}`;
}
