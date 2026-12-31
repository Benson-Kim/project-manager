import { connect, type DbTarget } from "../db";
import { describeError } from "../log";
import type { StateStore } from "./state-file";

/** The database's mark of an installation that was in use before the app checked its licence. */
export interface KeptMark {
  read(): Promise<boolean>;
  /** The database refuses it without an account, or once a licence has been written there. */
  record(): Promise<void>;
}

interface Warnings {
  warn(message: string): void;
}

const REQUEST_TIMEOUT_MS = 30_000;

export class SqlKeptMark implements KeptMark {
  constructor(private readonly target: DbTarget) {}

  async read(): Promise<boolean> {
    const rows = await this.run("internal.usp_LicenceKept_Get");
    return rows?.[0]?.Kept === true;
  }

  async record(): Promise<void> {
    await this.run("internal.usp_LicenceKept_Record");
  }

  private async run(procedure: string) {
    const pool = await connect(this.target, this.target.database, 1, REQUEST_TIMEOUT_MS);
    try {
      return (await pool.request().execute<{ Kept?: boolean }>(procedure)).recordset;
    } finally {
      await pool.close();
    }
  }
}

export interface KeptAnswer {
  kept: boolean;
  /** The database says so, so the sealed file may hold the second copy. */
  seal: boolean;
}

/**
 * Either copy of the mark counts, and restores the other: a sealed one is written back to the
 * database, which applies its own rule. A read that fails counts as kept, for this run only.
 */
export async function judgeKept(
  mark: KeptMark,
  sealed: boolean,
  log?: Warnings,
): Promise<KeptAnswer> {
  try {
    if (await mark.read()) return { kept: true, seal: true };
    if (sealed) await mark.record();
    return { kept: sealed, seal: false };
  } catch (error) {
    log?.warn(`licence: the mark of earlier use could not be read: ${describeError(error)}`);
    return { kept: true, seal: false };
  }
}

/**
 * A build that does not check its licence marks the database, for the day one does. Not where the
 * sealed file holds a licence: a trial must not turn into full use after going back a version.
 */
export async function recordKeptUse(
  mark: KeptMark,
  store: Pick<StateStore, "read">,
  log: Warnings,
): Promise<void> {
  try {
    if (!store.read().licence) await mark.record();
  } catch (error) {
    log.warn(`licence: the mark of earlier use could not be saved: ${describeError(error)}`);
  }
}
