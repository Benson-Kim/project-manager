import { TransferRefusal } from "./refusal";

/** Keyed by the payload version a step reads; each step returns the next version's shape. */
export type PayloadMigrations = Readonly<Record<number, (payload: unknown) => unknown>>;

/**
 * Brings an older payload forward one version at a time, so the importer only ever sees the current
 * shape. A payload newer than this copy is refused by name; one with a step missing is refused too.
 */
export function migratePayload(
  payload: unknown,
  fromVersion: number,
  currentVersion: number,
  migrations: PayloadMigrations,
): unknown {
  if (fromVersion > currentVersion) throw new TransferRefusal("newerPayload", fromVersion);
  let value = payload;
  for (let version = fromVersion; version < currentVersion; version += 1) {
    const step = migrations[version];
    if (!step) throw new TransferRefusal("payloadTooOld", fromVersion);
    value = step(value);
  }
  return value;
}
