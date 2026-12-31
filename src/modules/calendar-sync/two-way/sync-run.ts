import { createHash } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import type { IcsEvent, IcsWhen } from "../ics";
import {
  type CalendarPort,
  CalendarError,
  calendarError,
  ignoreMissing,
  isGone,
  type PullResult,
  type RemoteChange,
  type SavedEvent,
} from "./calendar-port";
import { createPace, type Pace, systemClock } from "./pacing";
import {
  type EventKey,
  type EventLink,
  eventKey,
  keyText,
  type PlannedSave,
  planSync,
} from "./sync-plan";

/** One row for the link proc: a saved event's link, or `remove` to drop it. */
export type LinkChange = {
  todoItemId: number;
  occursAt: string | null;
  externalEventId?: string;
  etag?: string | null;
  pushedHash?: string;
  remove?: true;
};

/** Changes a to-do through the app's own procs; false when the person may not change it. */
export interface TodoMover {
  move(key: EventKey, when: IcsWhen): Promise<boolean>;
  unplace(key: EventKey): Promise<boolean>;
}

/** Where a run keeps what it did, as it goes, so a run cut short leaves nothing unaccounted for. */
export interface SyncStore {
  /** The calendar this connection now writes to; its old links and cursor go with the old one. */
  setCalendar(calendarId: string): Promise<void>;
  saveLinks(changes: readonly LinkChange[]): Promise<void>;
}

export type SyncOutcome = {
  calendarId: string;
  cursor: string | null;
  movedBack: EventKey[];
  /** Changes the calendar would not take; the next sync tries them again. */
  refused: number;
  /** Changes the calendar service failed on; the next sync tries them again. */
  unreached: number;
  /** An event changed while it was being written; the next sync looks again. */
  contested: boolean;
  /** The run had its time before the work was done. */
  unfinished: boolean;
  /** Why the calendar stopped the run part way, or null; the next sync reads the same changes again. */
  stoppedBy: CalendarError | null;
  /** Whether the calendar took any change before the run ended. */
  progressed: boolean;
};

export const LINK_BATCH = 20;
/** After this many failures with no change taken, a few more spread over the rest are tried. */
export const MAX_REFUSED_IN_A_ROW = 20;
export const PROBES = 5;

/** About the one item asked for, so the rest of the run goes on without it. */
const onlyThisItem = (error: CalendarError) =>
  error.kind === "item" ||
  error.kind === "exists" ||
  error.kind === "cursor-expired" ||
  // The service answered and failed: one broken event can do that for ever.
  isOutage(error);

const isOutage = (error: CalendarError) =>
  error.kind === "unreachable" && error.status !== undefined;

const removal = ({ todoItemId, occursAt }: EventKey): LinkChange => ({
  todoItemId,
  occursAt,
  remove: true,
});

const linkTo = (key: EventKey, saved: SavedEvent, pushedHash: string): LinkChange => ({
  ...key,
  externalEventId: saved.id,
  etag: saved.etag,
  pushedHash,
});

/** The same to-do occurrence always asks for the same event, so making it twice makes one. */
export function newEventKey(calendarId: string, key: EventKey): string {
  return createHash("sha256")
    .update(JSON.stringify([calendarId, key.todoItemId, key.occursAt]))
    .digest("hex");
}

async function pull(
  port: CalendarPort,
  calendarId: string,
  cursor: string | null,
  window: CalendarWindow,
): Promise<PullResult & { expired?: boolean }> {
  try {
    return await port.pullChanges(calendarId, cursor, window);
  } catch (error) {
    if (cursor !== null && error instanceof CalendarError && error.kind === "cursor-expired") {
      // A dead cursor is not worth keeping when this run has to hold its place.
      return { ...(await port.pullChanges(calendarId, null, window)), expired: true };
    }
    throw error;
  }
}

/** Counts what the calendar did not do in one run. */
function tally() {
  let refused = 0;
  let unreached = 0;
  let outage: CalendarError | null = null;
  return {
    add(error: CalendarError) {
      if (isOutage(error)) {
        unreached += 1;
        outage = error;
      } else refused += 1;
    },
    refused: () => refused,
    unreached: () => unreached,
    total: () => refused + unreached,
    outage: () => outage,
  };
}

/** Busy, or no answer at all: asking for the next one would fare no better. */
const endsReading = (error: CalendarError) =>
  error.kind === "busy" || (error.kind === "unreachable" && error.status === undefined);

const rotate = <T>(items: readonly T[], start: number): T[] => [
  ...items.slice(start),
  ...items.slice(0, start),
];

/**
 * A full read lists what is there, not what was deleted. Each event that should be there and was
 * not listed is asked for by its id, so one that is only unreadable or elsewhere is not taken for
 * a deletion. `cut` when the run stopped asking before it had asked for them all, so that what was
 * read is still acted on; `stop` is the fault that ended it, if one did.
 */
async function unlisted(
  port: CalendarPort,
  calendarId: string,
  pulled: PullResult,
  links: readonly EventLink[],
  wanted: readonly IcsEvent[],
  pace: Pace,
  failures: ReturnType<typeof tally>,
): Promise<{ found: RemoteChange[]; cut: boolean; stop?: CalendarError }> {
  const found: RemoteChange[] = [];
  let answered = 0;
  if (!pulled.full) return { found, cut: false };
  const listed = new Set(pulled.changes.map((change) => change.id));
  const wantedKeys = new Set(
    wanted.flatMap((event) => {
      const key = eventKey(event.uid);
      return key ? [keyText(key)] : [];
    }),
  );
  const missing = links.filter(
    (link) => !listed.has(link.externalEventId) && wantedKeys.has(keyText(link)),
  );
  for (const link of rotate(missing, pace.offset(missing.length))) {
    const refusing = answered === 0 && failures.total() >= MAX_REFUSED_IN_A_ROW + PROBES;
    if (refusing || !pace.reading()) return { found, cut: true };
    try {
      const change = await port.readEvent(calendarId, link.externalEventId);
      answered += 1;
      if (change) found.push(change);
    } catch (error) {
      if (!(error instanceof CalendarError)) throw error;
      if (endsReading(error)) return { found, cut: true, stop: error };
      if (!onlyThisItem(error)) throw error;
      failures.add(error);
    }
  }
  return { found, cut: false };
}

const refusedByApp = (error: unknown) =>
  error instanceof AppError && (error.code === "VALIDATION" || error.code === "FORBIDDEN_ROW");

/**
 * Saves links in small batches. A to-do deleted or handed over while the run was going makes the
 * database refuse its whole batch, so that batch is saved one by one, and an event just made for
 * the to-do at fault is taken out of the calendar again.
 */
function linkWriter(port: CalendarPort, calendarId: string, store: SyncStore) {
  let waiting: { change: LinkChange; made: SavedEvent | null }[] = [];
  const saved = new Set<string>();
  let calendarFailing = false;

  /** The calendar failing here must not cost the links of the rest of the batch. */
  async function removeOrphan(made: SavedEvent) {
    if (calendarFailing) return;
    try {
      await ignoreMissing(port.deleteEvent(calendarId, made));
    } catch (error) {
      if (!(error instanceof CalendarError)) throw error;
      // Asking again for every other orphan would only wait out the same fault.
      calendarFailing = !onlyThisItem(error) && error.kind !== "changed-remotely";
    }
  }

  async function flush() {
    const batch = waiting;
    waiting = [];
    if (batch.length === 0) return;
    try {
      await store.saveLinks(batch.map(({ change }) => change));
      for (const { change } of batch) saved.add(keyText(change));
    } catch (error) {
      if (!refusedByApp(error)) throw error;
      for (const { change, made } of batch) {
        try {
          await store.saveLinks([change]);
          saved.add(keyText(change));
        } catch (single) {
          if (!refusedByApp(single)) throw single;
          if (made) await removeOrphan(made);
        }
      }
    }
  }

  return {
    flush,
    saved,
    add: async (change: LinkChange, made: SavedEvent | null = null) => {
      waiting.push({ change, made });
      if (waiting.length >= LINK_BATCH) await flush();
    },
  };
}

/** The same steps, with a few picked from all along the list moved to the front. */
function spreadFirst<T>(items: readonly T[], count: number): T[] {
  const picked = new Set<number>();
  for (let i = 0; i < Math.min(count, items.length); i += 1)
    picked.add(Math.floor(((i + 0.5) * items.length) / Math.min(count, items.length)));
  return [
    ...items.filter((_, index) => picked.has(index)),
    ...items.filter((_, index) => !picked.has(index)),
  ];
}

/**
 * One sync of one connection. A calendar made afresh (the person deleted ours) starts with no
 * links. An item the calendar will not take is passed over; an account or service fault stops the
 * run. Either way what was done is kept, and the cursor stays where it was while something read
 * from the calendar has not been dealt with.
 */
export async function runSync({
  port,
  store,
  calendarId,
  cursor,
  links,
  wanted,
  timeZone,
  window,
  mover,
  pace = createPace({ ...systemClock, jitter: () => 0 }),
}: {
  port: CalendarPort;
  store: SyncStore;
  calendarId: string | null;
  cursor: string | null;
  links: readonly EventLink[];
  wanted: readonly IcsEvent[];
  timeZone: string;
  window: CalendarWindow;
  mover: TodoMover;
  pace?: Pace;
}): Promise<SyncOutcome> {
  const id = await port.ensureCalendar(calendarId);
  const sameCalendar = id === calendarId;
  if (!sameCalendar) await store.setCalendar(id);
  const known = sameCalendar ? links : [];
  const pulled = await pull(port, id, sameCalendar ? cursor : null, window);
  const from = sameCalendar && !pulled.expired ? cursor : null;
  const failures = tally();
  const read = await unlisted(port, id, pulled, known, wanted, pace, failures);
  const remote = [...pulled.changes, ...read.found];
  const plan = planSync({ wanted, links: known, remote, timeZone, window });
  const linkedIds = new Set(known.map((link) => link.externalEventId));
  const strangers = pulled.changes.some((change) => !change.removed && !linkedIds.has(change.id));
  const writer = linkWriter(port, id, store);
  /** Changes the calendar took: forgetting or relinking a link asks nothing of it. */
  let taken = 0;

  const make = (key: EventKey, event: PlannedSave["event"]) =>
    port.createEvent(id, event, { key: newEventKey(id, key), mayExist: strangers });

  const save = async ({ key, existing, event, hash }: PlannedSave) => {
    let saved: SavedEvent;
    let made = existing === null;
    if (existing === null) saved = await make(key, event);
    else {
      try {
        saved = await port.updateEvent(id, existing, event);
      } catch (error) {
        if (!(error instanceof CalendarError) || !isGone(error)) throw error;
        saved = await make(key, event);
        made = true;
      }
    }
    taken += 1;
    await writer.add(linkTo(key, saved, hash), made ? saved : null);
  };

  type Step = { key: EventKey; run: () => Promise<void> };
  const appOnly: Step[] = [
    ...plan.forgets.map((key) => ({ key, run: () => writer.add(removal(key)) })),
    ...plan.relinks.map(({ key, existing, pushedHash }) => ({
      key,
      run: () => writer.add(linkTo(key, existing, pushedHash)),
    })),
  ];
  // One step per to-do occurrence, none waiting on another, so they may start anywhere in the list.
  const calendarSteps: Step[] = [
    ...plan.deletes.map(({ key, existing }) => ({
      key,
      run: async () => {
        await ignoreMissing(port.deleteEvent(id, existing));
        taken += 1;
        await writer.add(removal(key));
      },
    })),
    ...plan.moves.map(({ key, when, pushedHash, existing, restore }) => ({
      key,
      run: async () => {
        const moved = await mover.move(key, when);
        if (!moved && restore) return save(restore);
        await writer.add(linkTo(key, existing, pushedHash));
      },
    })),
    ...plan.unplaces.map(({ key, restore }) => ({
      key,
      run: async () => {
        if (await mover.unplace(key)) await writer.add(removal(key));
        else await save(restore);
      },
    })),
    ...plan.saves.map((planned) => ({ key: planned.key, run: () => save(planned) })),
  ];

  /** Links whose event changed in the calendar: the cursor must not pass one not dealt with. */
  const linkedTags = new Map(known.map((link) => [link.externalEventId, link.etag]));
  const news = new Set(
    remote
      .filter((c) => c.removed || c.etag === null || c.etag !== linkedTags.get(c.id))
      .map((c) => c.id),
  );
  const changedThere = new Set(known.filter((link) => news.has(link.externalEventId)).map(keyText));

  let queue = [...appOnly, ...rotate(calendarSteps, pace.offset(calendarSteps.length))];
  let stoppedBy: CalendarError | null = null;
  let unsettled = read.cut || failures.total() > 0;
  let unfinished = read.cut;
  /** Changes the calendar turned down; events it would not let us read do not count against them. */
  let turnedDown = 0;
  let contested = false;
  let probing = false;
  pace.startWriting();
  try {
    for (let index = 0; index < queue.length; index += 1) {
      const failed = taken === 0 ? turnedDown : 0;
      if (!probing && failed >= MAX_REFUSED_IN_A_ROW) {
        probing = true;
        queue = [...queue.slice(0, index), ...spreadFirst(queue.slice(index), PROBES)];
      }
      if (failed >= MAX_REFUSED_IN_A_ROW + PROBES) {
        stoppedBy = failures.outage() ?? calendarError("refused");
        break;
      }
      if (index > 0 && !pace.open()) {
        unfinished = true;
        break;
      }
      const step = queue[index];
      try {
        await step.run();
      } catch (error) {
        if (!(error instanceof CalendarError)) throw error;
        if (error.kind === "changed-remotely") {
          contested = true;
          continue;
        }
        if (!onlyThisItem(error)) {
          stoppedBy = error;
          break;
        }
        failures.add(error);
        turnedDown += 1;
        // A service that failed may still have made or changed the event.
        unsettled ||= isOutage(error) || changedThere.has(keyText(step.key));
      }
    }
  } finally {
    await writer.flush();
  }
  stoppedBy ??= read.stop ?? null;
  return {
    calendarId: id,
    cursor: stoppedBy || unsettled || unfinished ? from : pulled.cursor,
    movedBack: plan.movedBack.filter((key) => writer.saved.has(keyText(key))),
    refused: failures.refused(),
    unreached: failures.unreached(),
    contested,
    unfinished,
    stoppedBy,
    progressed: taken > 0,
  };
}
