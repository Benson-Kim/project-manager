/**
 * Readiness that costs the engine something. A SQL Server paged out under memory
 * pressure keeps answering its port and keeps accepting logins while every real
 * request times out, so a probe cheaper than a request cannot tell a working
 * engine from an unusable one.
 */

/** Small, parameterless, and part of the schema from the first release: a read, not a connection. */
export const PROBE_PROC = "dbo.usp_Role_List";

/** Short on purpose: the point is to notice a request that will not come back. */
export const PROBE_TIMEOUT_MS = 5_000;

/** The driver's own timeouts fire first and say why; this one only covers a call that never settles at all. */
const STEP_GUARD_MS = PROBE_TIMEOUT_MS + 1_000;

/** Silence: no connection could be made or kept, or a request never came back. A refused login or a closed socket is silence too. */
export function isUnreachable(err: unknown): boolean {
  const { name, code } = (err ?? {}) as { name?: unknown; code?: unknown };
  if (name === "ConnectionError") return true;
  return (
    code === "ETIMEOUT" ||
    code === "ESOCKET" ||
    code === "ECONNCLOSED" ||
    code === "ENOTOPEN" ||
    code === "ELOGIN"
  );
}

export interface ProbeConnection {
  request(): { execute(proc: string): Promise<unknown> };
  close(): Promise<unknown>;
}

type Settled<T> = { done: true; value: T } | { done: false };

function settleWithin<T>(work: Promise<T>, ms: number): Promise<Settled<T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ done: false }), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ done: true, value });
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Whether the engine completed one small request. An error the engine itself
 * returned counts as served — it answered — so a missing procedure or a denied
 * permission can never be mistaken for an engine that has stopped working.
 * Only silence counts against it: a timeout, a refused or dead socket, a step
 * that never settles. Never rejects, and never leaves a connection open.
 */
export async function servedOneRequest(
  open: () => Promise<ProbeConnection>,
  unreachable: (err: unknown) => boolean,
): Promise<boolean> {
  const answered = (err: unknown): boolean => {
    try {
      return !unreachable(err);
    } catch {
      return false;
    }
  };
  const discard = (connection: ProbeConnection): Promise<unknown> =>
    Promise.resolve()
      .then(() => connection.close())
      .catch(() => undefined);

  const opening = Promise.resolve().then(open);
  let connection: ProbeConnection;
  try {
    const opened = await settleWithin(opening, STEP_GUARD_MS);
    if (!opened.done) {
      void opening.then(discard, () => undefined);
      return false;
    }
    connection = opened.value;
  } catch (err) {
    return answered(err);
  }
  try {
    const request = Promise.resolve().then(() => connection.request().execute(PROBE_PROC));
    const reply = await settleWithin(request, STEP_GUARD_MS);
    return reply.done;
  } catch (err) {
    return answered(err);
  } finally {
    await settleWithin(discard(connection), STEP_GUARD_MS).catch(() => undefined);
  }
}
