/**
 * Kept apart from log.ts: the web server imports the SQL service code, and the
 * logger's file access there would make `next build` trace the whole project.
 */

/**
 * SQL Server reports the reason first and the summary last ("Cannot open backup
 * device ... Operating system error 5", then "BACKUP DATABASE is terminating
 * abnormally"), and node-mssql throws only the last of them, carrying the rest
 * on `precedingErrors`. Without these a client's log names what gave up but
 * never why, which is unfixable from here.
 */
const MAX_CAUSES = 8;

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
    const message = next instanceof Error ? next.message : String(next);
    if (message && !out.includes(message)) out.push(message);
  }
  return out;
}

/** For the log: the stack, plus every message behind it. */
export function describeError(err: unknown): string {
  const head = err instanceof Error ? (err.stack ?? err.message) : String(err);
  const causes = causeMessages(err).filter((m) => !head.includes(m));
  return causes.length === 0 ? head : `${head}\nCaused by: ${causes.join("; ")}`;
}

/** For a dialog: the same messages, no stack, so the reason is the first thing read. */
export function errorMessage(err: unknown): string {
  const head = err instanceof Error ? err.message : String(err);
  const causes = causeMessages(err).filter((m) => m !== head);
  return causes.length === 0 ? head : `${head}\n\n${causes.join("\n")}`;
}
