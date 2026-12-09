export const SWEEP_COOLDOWN_MS = 60_000;

let sweepInFlight: Promise<unknown> | null = null;
let lastSweepAt = -Infinity;

/** Single-flight + cooldown wrapper for orphan file sweeps. */
export async function withSweepGuard<T>(run: () => Promise<T>, now = Date.now()): Promise<T> {
  if (sweepInFlight) return sweepInFlight as Promise<T>;
  if (now - lastSweepAt < SWEEP_COOLDOWN_MS) {
    throw new SweepCooldownError();
  }
  const work = (async () => {
    const result = await run();
    lastSweepAt = now;
    return result;
  })().finally(() => {
    sweepInFlight = null;
  });
  sweepInFlight = work;
  return work;
}

export class SweepCooldownError extends Error {
  constructor() {
    super("Orphan sweep already ran recently");
    this.name = "SweepCooldownError";
  }
}

/** Tests only: reset the orphan-sweep cooldown between test cases. */
export function resetSweepCooldown(): void {
  lastSweepAt = -Infinity;
}
