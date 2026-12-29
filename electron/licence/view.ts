import type { LicenceView } from "./licence-text";
import type { LicenceManager } from "./manager";

export type LicenceSource = Pick<LicenceManager, "status" | "licence" | "now" | "allowance">;

export function licenceView(manager: LicenceSource): LicenceView {
  const licence = manager.licence();
  return {
    ok: true,
    status: manager.status(),
    kind: licence?.kind ?? null,
    expiresAt: licence?.expiresAt ?? null,
    updatesUntil: licence?.updatesUntil ?? null,
    now: manager.now(),
    allowance: manager.allowance(),
  };
}
