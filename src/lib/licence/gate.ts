import {
  evaluate,
  OFFLINE_GRACE,
  openCheckIn,
  openLicence,
  readMark,
  readUsage,
  trustedNow,
  verifyStateMac,
  type LicenceStatus,
  type Mark,
  type PublicKeys,
  type Usage,
} from "./policy";
import { readStoredLicence, type StoredLicence } from "./repository";

export const GATE_CACHE_FOR = 5_000;

export interface GateEnv {
  enforce: boolean;
  machineHash: string;
  keys: PublicKeys;
  markKey: Buffer;
  userKey?: string;
  /** In use before licences were checked. The app always says so itself, never Windows. */
  kept?: boolean;
}

function parseKeys(raw: string | undefined): PublicKeys {
  try {
    const value = JSON.parse(raw ?? "{}") as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, key]) => typeof key === "string"),
    ) as PublicKeys;
  } catch {
    return {};
  }
}

export function gateEnv(env: NodeJS.ProcessEnv = process.env): GateEnv {
  return {
    enforce: env.PM_LICENCE_ENFORCE === "1",
    machineHash: env.PM_LICENCE_MACHINE ?? "",
    keys: parseKeys(env.PM_LICENCE_PUBLIC_KEYS),
    markKey: Buffer.from(env.PM_LICENCE_MARK_KEY ?? "", "base64url"),
    userKey: env.PM_LICENCE_USER_KEY || undefined,
    kept: env.PM_LICENCE_KEPT === "1",
  };
}

function assess(
  env: GateEnv,
  stored: StoredLicence | null,
  wall: number,
  seenMark = 0,
  seenUsedMs = 0,
  seenCheckInTime = 0,
): {
  status: LicenceStatus;
  changesAt: number;
  mark: number;
  usedMs: number;
  checkInTime: number;
} {
  if (!env.enforce)
    return {
      status: "off",
      changesAt: Infinity,
      mark: seenMark,
      usedMs: seenUsedMs,
      checkInTime: seenCheckInTime,
    };
  const licence = openLicence(stored?.licence, env.keys);
  const checkIn = licence
    ? openCheckIn(stored?.checkIn, env.keys, {
        licenceId: licence.licenceId,
        machineHash: env.machineHash,
      })
    : null;
  const combinedOk =
    !licence ||
    stored?.stateMac === undefined ||
    stored.stateMac === null ||
    verifyStateMac(
      stored.stateMac,
      licence.licenceId,
      (stored.mark as Mark | null) ?? null,
      (stored.usage as Usage | null) ?? null,
      env.markKey,
    );
  const mark = combinedOk ? readMark(stored?.mark, env.markKey) : "tampered";
  const lastServerTime = checkIn?.serverTime ?? null;
  // A newer signed server check-in heals a mark left by a clock that ran ahead: the stored mark is
  // then that check-in's time, or later if the desktop has moved it on since. An older restored
  // state holds no newer check-in, so it cannot lower the mark.
  const healedMark =
    lastServerTime !== null &&
    lastServerTime > seenCheckInTime &&
    typeof mark === "number" &&
    mark >= lastServerTime
      ? mark
      : null;
  const highest = healedMark ?? Math.max(seenMark, typeof mark === "number" ? mark : 0);
  const nextCheckInTime = Math.max(seenCheckInTime, lastServerTime ?? 0);
  const floors = [highest, lastServerTime ?? 0];
  const localUsed = licence
    ? combinedOk
      ? readUsage(stored?.usage, licence.licenceId, env.markKey)
      : Infinity
    : 0;
  const usedMs = Math.max(localUsed, checkIn?.usedMs ?? 0, seenUsedMs);
  const nextSeenUsedMs = Number.isFinite(usedMs) ? usedMs : seenUsedMs;
  const status = evaluate({
    enforce: true,
    kept: env.kept,
    licence,
    machineHash: env.machineHash,
    now: trustedNow({ wall, monotonic: 0, anchor: null, floors }),
    lastServerTime,
    markTrusted: combinedOk && typeof mark === "number",
    usedMs,
  });
  const changesAt =
    licence?.kind === "trial"
      ? Math.min(licence.expiresAt ?? Infinity, (lastServerTime ?? Infinity) + OFFLINE_GRACE)
      : (licence?.expiresAt ?? Infinity);
  return {
    status,
    changesAt,
    mark: highest,
    usedMs: nextSeenUsedMs,
    checkInTime: nextCheckInTime,
  };
}

export function licenceStatus(
  env: GateEnv,
  stored: StoredLicence | null,
  wall: number,
): LicenceStatus {
  return assess(env, stored, wall).status;
}

export function allowsChanges(status: LicenceStatus): boolean {
  return status === "active" || status === "off";
}

export type LicenceGate = (() => Promise<LicenceStatus>) & { invalidate(): void };

export function createLicenceGate(deps: {
  env: () => GateEnv;
  read: (machineHash: string, userKey?: string) => Promise<StoredLicence | null>;
  wall: () => number;
}): LicenceGate {
  let seenMark = 0;
  let seenUsedMs = 0;
  let seenCheckInTime = 0;
  let cached: { status: LicenceStatus; from: number; until: number } | null = null;
  let pending: Promise<LicenceStatus> | null = null;
  const load = async (env: GateEnv, wall: number) => {
    const stored = env.machineHash ? await deps.read(env.machineHash, env.userKey) : null;
    const { status, changesAt, mark, usedMs, checkInTime } = assess(
      env,
      stored,
      wall,
      seenMark,
      seenUsedMs,
      seenCheckInTime,
    );
    seenMark = mark;
    seenUsedMs = usedMs;
    seenCheckInTime = checkInTime;
    cached =
      status === "active"
        ? { status, from: wall, until: Math.min(wall + GATE_CACHE_FOR, changesAt) }
        : null;
    return status;
  };
  const gate = async () => {
    const env = deps.env();
    if (!env.enforce) return "off";
    // Nothing in the database can end a kept installation, so a failed read must not either.
    if (env.kept) return "active";
    const wall = deps.wall();
    if (cached && wall >= cached.from && wall < cached.until) return cached.status;
    pending ??= load(env, wall).finally(() => {
      pending = null;
    });
    return pending;
  };
  return Object.assign(gate, {
    invalidate() {
      cached = null;
    },
  });
}

export const currentLicenceStatus = createLicenceGate({
  env: gateEnv,
  read: readStoredLicence,
  wall: Date.now,
});
