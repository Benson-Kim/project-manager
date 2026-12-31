import type { ActionResult } from "@/lib/action";

/** Says why saves are refused for lack of room, once until a save goes through again. */
export function quotaNotice(tell: (message: string) => void) {
  let told = false;
  return (result: ActionResult<unknown>) => {
    if (result.ok) told = false;
    else if (result.error.code === "QUOTA_EXCEEDED" && !told) {
      told = true;
      tell(result.error.message);
    }
  };
}
