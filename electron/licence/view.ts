import type { LicenceView } from "./licence-text";
import type { LicenceManager } from "./manager";

export type LicenceSource = Pick<
  LicenceManager,
  "status" | "licence" | "now" | "allowance" | "reference"
> &
  Partial<Pick<LicenceManager, "kept" | "keptInUse">>;

export function licenceView(manager: LicenceSource): LicenceView {
  const licence = manager.licence();
  return {
    ok: true,
    status: manager.status(),
    kind: licence?.kind ?? null,
    expiresAt: licence?.expiresAt ?? null,
    updatesUntil: manager.kept ? null : (licence?.updatesUntil ?? null),
    ...(manager.keptInUse ? { kept: true } : {}),
    now: manager.now(),
    allowance: manager.allowance(),
    support: manager.reference(),
  };
}
