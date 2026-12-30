import { randomBytes } from "node:crypto";
import { revalidatePath, updateTag } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "./auth/provider";
import { can } from "./auth/rbac";
import { takeUserSlot } from "./rate-limit";
import type { Permission, Session } from "./auth/types";
import { AppError, type AppErrorCode, isDatabaseTimeout, isDatabaseUnavailable } from "./errors";
import { licenceMessages } from "./licence/messages";
import { refuseIfReadOnly } from "./licence/write-check";
import { safeErrorMeta, sanitizeStack } from "./log";
import { messages } from "./messages";
import {
  getRequestContext,
  mintRequestId,
  normalizeRequestId,
  runWithRequestContext,
} from "./request-context";
import { logTelemetry, SLOW_ACTION_THRESHOLD_MS } from "./telemetry";
// Installs the rich-text sanitiser for richTextSchema (ADR-0025): every action
// input is parsed here, and a server-side parse without it throws.
import "./rich-text/sanitize";

/**
 * Typed Server Action wrapper : validate → authenticate → authorise
 * → throttle → execute → map errors → revalidate. Handlers pass ctx.session.userId to the
 * repository; mutation procs write the audit row in-transaction ).
 * Never throws to the client (redirect() excepted — Next rethrows it).
 * A failure logs one line with a random reference; an application failure puts
 * that reference in the message, so the user can quote what the log holds.
 */
export type ActionErrorCode = AppErrorCode;

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: { code: ActionErrorCode; message: string; fieldErrors?: Record<string, string[]> };
    };

export interface ActionContext {
  session: Session;
}

export interface ActionOptions<TSchema extends z.ZodType, TOutput> {
  /** Diagnostic name, e.g. "suppliers.create". */
  name: string;
  /** Input schema — the single validation source (shared with the client form). */
  schema: TSchema;
  /**
   * RBAC permission, e.g. "suppliers:create". A function of the parsed input
   * when the record type is part of the input, e.g. an attachment's owner
   * (ADR-0026): `(input) => permissionsOf(input.owner).update`.
   */
  permission: Permission | ((input: z.output<TSchema>) => Permission);
  /**
   * Paths (starting with "/") and tags to revalidate on success. A path with a
   * dynamic segment ("/projects/[id]/meetings") is a route pattern: Next needs
   * the "page" type to match every rendered instance; without it the literal
   * string matches nothing.
   */
  revalidate?: string[];
  /** "read" for an action that changes no shared data: it keeps working while the licence is inactive. */
  licence?: "read";
  /** This action's own words for a refusal whose shared copy would not say what to do about it. */
  refusals?: Partial<
    Record<AppErrorCode, string | ((input: z.output<TSchema>, reason: string) => string)>
  >;
  handler: (input: z.output<TSchema>, ctx: ActionContext) => Promise<TOutput>;
}

function isRedirectLike(err: unknown): boolean {
  // next/navigation redirect() and notFound() throw control-flow errors that
  // must propagate. Their digest starts with NEXT_.
  return (
    typeof err === "object" &&
    err !== null &&
    "digest" in err &&
    typeof (err as { digest: unknown }).digest === "string" &&
    (err as { digest: string }).digest.startsWith("NEXT_")
  );
}

/** A short random reference: the user quotes it, an operator greps the logs for it. */
function newReference(): string {
  return randomBytes(4).toString("hex");
}

/** What a log line may say about the cause. Never input, form data or a secret. */
interface FailureDetail {
  /** An AppError's own text — a proc's reason — or an unexpected error's message. */
  reason?: string;
  /** Unexpected errors only: a bug's stack, which the old console.error printed. */
  stack?: string;
}

function detailOf(err: unknown): FailureDetail {
  const meta = safeErrorMeta(err);
  if (err instanceof AppError) return { reason: meta.message };
  if (err instanceof Error) {
    if (process.env.NODE_ENV === "production") {
      return { reason: meta.message };
    }
    return { reason: meta.message, stack: err.stack ? sanitizeStack(err.stack) : undefined };
  }
  return {};
}

/**
 * A mapped code keeps its own copy, so a proc's VALIDATION text never reaches
 * the client (LESSONS §30). An application failure carries the reference
 * instead: it is the only failure the user has to report. A rejection names
 * no field, so it does not point at highlighted fields.
 */
function failureMessage(code: ActionErrorCode, reference: string): string {
  if (code === "LICENCE_INACTIVE") return licenceMessages.inactive;
  if (code === "VALIDATION") return messages.errors.rejected;
  const copy: string | undefined = code === "INTERNAL" ? undefined : messages.errors[code];
  return copy ?? messages.errors.internalWithReference(reference);
}

/**
 * An INTERNAL failure carries a reference because an application failure is the one kind
 * the user has to report. A database that is not answering is not that kind: the reference
 * leads to nothing the user did, and "try again" is the wrong instruction — the next
 * attempt fails the same way, and after a statement has timed out it costs another half a
 * minute to find that out. Sign-in says this in its own words already (auth/actions);
 * these are for every other action, which until now said only that something went wrong.
 */
function databaseFailureMessage(err: unknown): string | undefined {
  if (isDatabaseUnavailable(err)) return messages.errors.databaseUnavailable;
  if (isDatabaseTimeout(err)) return messages.errors.databaseTimeout;
  return undefined;
}

async function readIncomingRequestId(): Promise<string | undefined> {
  const existing = getRequestContext()?.requestId;
  if (existing) return existing;
  try {
    const hdrs = await headers();
    return normalizeRequestId(hdrs.get("x-request-id"));
  } catch {
    // Outside a Next.js request context (e.g. direct unit tests).
    return undefined;
  }
}

export function action<TSchema extends z.ZodType, TOutput>(
  options: ActionOptions<TSchema, TOutput>,
): (rawInput: unknown) => Promise<ActionResult<TOutput>> {
  return async function run(rawInput: unknown): Promise<ActionResult<TOutput>> {
    const startedAt = performance.now();
    const headerRequestId = await readIncomingRequestId();
    const ctx = getRequestContext() ?? { requestId: headerRequestId ?? mintRequestId() };

    return runWithRequestContext(ctx, async () => {
      // 1. Normalise FormData to a plain object.
      // Object.fromEntries collapses repeated keys — use getAll() to retain arrays.
      const input =
        rawInput instanceof FormData
          ? (() => {
              const obj: Record<string, unknown> = {};
              for (const key of new Set(rawInput.keys())) {
                const vals = rawInput.getAll(key);
                obj[key] = vals.length === 1 ? vals[0] : vals;
              }
              return obj;
            })()
          : rawInput;

      // Failures are logged, except a schema failure: the form already shows it
      // per field.
      let userId: number | undefined;
      const fail = (
        code: ActionErrorCode,
        detail: FailureDetail = {},
        copy?: string,
      ): ActionResult<TOutput> => {
        const reference = newReference();
        console.error("[action] failed:", {
          action: options.name,
          code,
          reference,
          userId,
          ...(headerRequestId ? { requestId: headerRequestId } : {}),
          ...detail,
        });
        return { ok: false, error: { code, message: copy ?? failureMessage(code, reference) } };
      };

      let refused: z.output<TSchema> | undefined;
      try {
        // 2. Authenticate, then throttle (ADR-0031: a fixed window of actions per
        // user and minute), before anything parses the input: validating runs
        // the rich-text sanitiser, the costliest step, so only a signed-in user
        // within their quota reaches it.
        const session = await auth.requireSession();
        userId = session.userId;
        ctx.userId = session.userId;
        if (!takeUserSlot("actions", session.userId).allowed) return fail("RATE_LIMITED");

        // 3. Validate.
        const parsed = options.schema.safeParse(input);
        if (!parsed.success) {
          const fieldErrors: Record<string, string[]> = {};
          for (const issue of parsed.error.issues) {
            const key = issue.path.join(".") || "_";
            (fieldErrors[key] ??= []).push(issue.message);
          }
          return {
            ok: false,
            error: { code: "VALIDATION", message: messages.errors.VALIDATION, fieldErrors },
          };
        }

        refused = parsed.data;

        // 3b. Authorise the global role (ADR-0021). What the actor may do inside a
        // project is the procs' call: they throw FORBIDDEN_ROW, mapped below.
        const permission =
          typeof options.permission === "function"
            ? options.permission(parsed.data)
            : options.permission;
        // The permission is the reason, and it is a name from a closed set.
        if (!can(session.role, permission)) return fail("FORBIDDEN", { reason: permission });
        if (options.licence !== "read" && (await refuseIfReadOnly())) {
          return fail("LICENCE_INACTIVE");
        }

        // 4. Execute (procs enforce row-level access and write audit rows).
        const data = await options.handler(parsed.data, { session });

        // 5. Revalidate. Tags update immediately (read-your-writes after a
        // mutation, Next 16 updateTag): revalidateTag(tag, profile) is the
        // stale-while-revalidate variant, not what a mutation wants.
        for (const target of options.revalidate ?? []) {
          if (!target.startsWith("/")) updateTag(target);
          else if (target.includes("[")) revalidatePath(target, "page");
          else revalidatePath(target);
        }

        const durationMs = Math.round(performance.now() - startedAt);
        if (durationMs >= SLOW_ACTION_THRESHOLD_MS) {
          logTelemetry("warn", "action.slow", { action: options.name, durationMs });
        }

        return { ok: true, data };
      } catch (err) {
        if (isRedirectLike(err)) throw err;
        const code = err instanceof AppError ? err.code : "INTERNAL";
        const refusal = options.refusals?.[code];
        const copy =
          typeof refusal !== "function"
            ? refusal
            : refused === undefined
              ? undefined
              : refusal(refused, err instanceof Error ? err.message : "");
        return fail(code, detailOf(err), databaseFailureMessage(err) ?? copy);
      }
    });
  };
}
