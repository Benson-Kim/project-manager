import type { ActionResult } from "@/lib/action";
import type { CrossLinkItem } from "../schemas/cross-link";

interface Versioned {
  rowVer: number;
}

/** What one save needs: how it is sent, how its record is read again, and what it would undo. */
interface Attempt<T extends Versioned, R> {
  /** Sends the change on top of `base`, the newest the record is known to be. */
  send: (base: T) => Promise<ActionResult<R>>;
  reread: () => Promise<ActionResult<T>>;
  /** Whether the record moved on in a way this change would throw away. */
  clashes: (base: T, fresh: T) => boolean;
}

/**
 * One window's saves to the sticky notes it shows. Saves to one note go out one at a time, each on
 * top of what the one before it left, so a note is never refused to the person still writing it.
 * What another window changed is kept: a save goes on top of it only when the two do not clash.
 */
export class RecordSaves<T extends Versioned> {
  private readonly turns = new Map<number, { last: Promise<unknown>; open: number }>();
  private readonly saved = new Map<number, T>();
  private readonly removed = new Set<number>();

  constructor(
    private readonly idOf: (record: T) => number,
    /** A saved record told the way `shown` is, as a link is told from the end it is read at. */
    private readonly toldAs: (saved: T, shown: T) => T = (saved) => saved,
  ) {}

  change(shown: T, attempt: Attempt<T, T>): Promise<ActionResult<T>> {
    return this.inTurn(shown, async () => {
      const answer = await this.send(shown, attempt);
      if (answer.ok) this.saved.set(this.idOf(shown), answer.data);
      return answer;
    });
  }

  remove<R>(shown: T, attempt: Attempt<T, R>): Promise<ActionResult<R>> {
    const id = this.idOf(shown);
    this.removed.add(id);
    return this.inTurn(shown, async () => {
      let gone = false;
      try {
        const answer = await this.send(shown, attempt);
        gone = answer.ok;
        return answer;
      } finally {
        if (!gone) this.removed.delete(id);
      }
    });
  }

  /** A list as it is now: a read that began before a save finished still tells the old words. */
  current(records: T[]): T[] {
    return records
      .filter((record) => !this.removed.has(this.idOf(record)))
      .map((record) => this.newest(record));
  }

  /** Whether more of this window's saves to the record are still on their way. */
  saving(record: T): boolean {
    return this.turns.has(this.idOf(record));
  }

  /** Whether this window has already queued or completed removal of the record. */
  removedRecord(record: T): boolean {
    return this.removed.has(this.idOf(record));
  }

  private newest(shown: T): T {
    const saved = this.saved.get(this.idOf(shown));
    return saved && saved.rowVer >= shown.rowVer ? this.toldAs(saved, shown) : shown;
  }

  private async send<R>(shown: T, attempt: Attempt<T, R>): Promise<ActionResult<R>> {
    const base = this.newest(shown);
    const answer = await attempt.send(base);
    if (answer.ok || answer.error.code !== "CONFLICT") return answer;
    const fresh = await attempt.reread();
    if (!fresh.ok || attempt.clashes(base, fresh.data)) return answer;
    return attempt.send(this.toldAs(fresh.data, shown));
  }

  private inTurn<R>(shown: T, run: () => Promise<R>): Promise<R> {
    const id = this.idOf(shown);
    const queue = this.turns.get(id) ?? { last: Promise.resolve(), open: 0 };
    this.turns.set(id, queue);
    queue.open += 1;
    const turn = queue.last.then(run).finally(() => {
      queue.open -= 1;
      if (queue.open === 0) this.turns.delete(id);
    });
    queue.last = turn.catch(() => undefined);
    return turn;
  }
}

/** Only the fields that were really changed, so the rest keep what they say now. */
export function changedFields<T extends object>(shown: T, next: Partial<T>): Partial<T> {
  return Object.fromEntries(
    Object.entries(next).filter(([field, value]) => shown[field as keyof T] !== value),
  ) as Partial<T>;
}

/** Whether any field being changed was changed elsewhere since, to something else again. */
export function changedElsewhere<T extends object>(base: T, fresh: T, change: Partial<T>): boolean {
  return (Object.keys(change) as (keyof T)[]).some(
    (field) =>
      change[field] !== undefined && fresh[field] !== base[field] && fresh[field] !== change[field],
  );
}

/** A link as the page it is read from tells it: its own end first. */
export function linkFrom(saved: CrossLinkItem, shown: CrossLinkItem): CrossLinkItem {
  const { side } = shown;
  return {
    ...saved,
    side,
    here: side === "B" ? saved.endB : saved.endA,
    there: side === "B" ? saved.endA : saved.endB,
  };
}

/** Whether a link now says something else than the words on screen. */
export function linkWordsDiffer(shown: CrossLinkItem, fresh: CrossLinkItem): boolean {
  return shown.linkTitle !== fresh.linkTitle || shown.noteText !== fresh.noteText;
}
