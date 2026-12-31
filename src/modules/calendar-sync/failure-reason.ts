import { safeErrorMeta } from "@/lib/log";
import { CalendarError } from "./two-way/calendar-port";
import { OAuthError } from "./two-way/oauth-client";

/** Our own errors carry fixed text; any other error may quote a provider or driver, so only its name and code are kept. */
export function failureReason(reason: unknown): Record<string, string | number> {
  if (reason instanceof CalendarError || reason instanceof OAuthError) {
    const status = reason instanceof CalendarError ? reason.status : undefined;
    return {
      name: reason.name,
      kind: reason.kind,
      message: reason.message,
      ...(status === undefined ? {} : { status }),
    };
  }
  const { name, code } = safeErrorMeta(reason);
  return code ? { name, code } : { name };
}
