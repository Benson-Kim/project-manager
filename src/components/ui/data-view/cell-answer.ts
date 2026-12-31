import type { ActionResult } from "@/lib/action";
import { noteSessionResult } from "@/lib/auth/session-ended";
import { errors } from "@/lib/messages/common";

/** A save action's answer; one that threw was not saved. */
export async function answered<T>(call: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    const result = await call();
    noteSessionResult(result);
    return result;
  } catch {
    return { ok: false, error: { code: "INTERNAL", message: errors.notReached } };
  }
}
