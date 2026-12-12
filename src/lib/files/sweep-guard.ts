export const SWEEP_COOLDOWN_MS = 60_000;

let sweepInFlight: Promise<unknown> | null = null;
let lastSweepAt = -Infinity;

/** Single-flight + cooldown wrapper for orphan file sweeps. */
export async function withSweepGuard<T>(
  run: () => Promise<T>,
  now: number | (() => number) = Date.now,
): Promise<T> {
  if (sweepInFlight) return sweepInFlight as Promise<T>;
  const readNow = () => (typeof now === "function" ? now() : now);
  if (readNow() - lastSweepAt < SWEEP_COOLDOWN_MS) {
    throw new SweepCooldownError();
  }
  const work = (async () => {
    try {
      return await run();
    } finally {
      lastSweepAt = typeof now === "function" ? now() : Date.now();
      sweepInFlight = null;
    }
  })();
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
