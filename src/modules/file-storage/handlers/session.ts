import { auth } from "@/lib/auth/provider";
import type { Session } from "@/lib/auth/types";

/**
 * The session for /api/files (ADR-0026 §3). auth.getSession() already enforces
 * SessionVersion, IsActive, and MustChangePassword = 0 authoritatively from DB.
 */
export async function getFileSession(): Promise<Session | null> {
  return auth.getSession();
}
