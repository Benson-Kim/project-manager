import { createHash } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import type { IcsEvent, IcsWhen } from "../ics";
import {
  type CalendarPort,
  CalendarError,
  ignoreMissing,
  type PullResult,
  type RemoteChange,
  type SavedEvent,
} from "./calendar-port";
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
  /** Why the calendar stopped the run part way, or null; the next sync reads the same changes again. */
  stoppedBy: CalendarError | null;
  /** Whether anything was kept before the run ended. */
  progressed: boolean;
};

export const LINK_BATCH = 20;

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
): Promise<PullResult> {
  try {
    return await port.pullChanges(calendarId, cursor, window);
  } catch (error) {
    if (cursor !== null && error instanceof CalendarError && error.kind === "cursor-expired") {
      return port.pullChanges(calendarId, null, window);
    }
    throw error;
  }
}

/**
 * A full read lists what is there, not what was deleted. Each event that should be there and was
 * not listed is asked for by its id, so one that is only unreadable or elsewhere is not taken for
 * a deletion.
 */
async function unlisted(
  port: CalendarPort,
  calendarId: string,
  pulled: PullResult,
  links: readonly EventLink[],
  wanted: readonly IcsEvent[],
): Promise<RemoteChange[]> {
  if (!pulled.full) return [];
  const listed = new Set(pulled.changes.map((change) => change.id));
  const wantedKeys = new Set(
    wanted.flatMap((event) => {
      const key = eventKey(event.uid);
      return key ? [keyText(key)] : [];
    }),
  );
  const found: RemoteChange[] = [];
  for (const link of links) {
    if (listed.has(link.externalEventId) || !wantedKeys.has(keyText(link))) continue;
    const change = await port.readEvent(calendarId, link.externalEventId);
    if (change) found.push(change);
  }
  return found;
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
  let saved = 0;

  async function flush() {
    const batch = waiting;
    waiting = [];
    if (batch.length === 0) return;
    try {
      await store.saveLinks(batch.map(({ change }) => change));
      saved += batch.length;
    } catch (error) {
      if (!refusedByApp(error)) throw error;
      for (const { change, made } of batch) {
        try {
          await store.saveLinks([change]);
          saved += 1;
        } catch (single) {
          if (!refusedByApp(single)) throw single;
          if (made) await ignoreMissing(port.deleteEvent(calendarId, made));
        }
      }
    }
  }

  return {
    flush,
    saved: () => saved,
    add: async (change: LinkChange, made: SavedEvent | null = null) => {
      waiting.push({ change, made });
      if (waiting.length >= LINK_BATCH) await flush();
    },
  };
}

/**
 * One sync of one connection. A calendar made afresh (the person deleted ours) starts with no
 * links. Work stops at the first refusal or outage, keeping what was done, and the cursor stays
 * where it was so nothing pulled is lost.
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
}): Promise<SyncOutcome> {
  const id = await port.ensureCalendar(calendarId);
  const sameCalendar = id === calendarId;
  if (!sameCalendar) await store.setCalendar(id);
  const known = sameCalendar ? links : [];
  const from = sameCalendar ? cursor : null;
  const pulled = await pull(port, id, from, window);
  const remote = [...pulled.changes, ...(await unlisted(port, id, pulled, known, wanted))];
  const plan = planSync({ wanted, links: known, remote, timeZone, window });
  const linkedIds = new Set(known.map((link) => link.externalEventId));
  const strangers = pulled.changes.some((change) => !change.removed && !linkedIds.has(change.id));
  const writer = linkWriter(port, id, store);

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
        if (!(error instanceof CalendarError) || error.kind !== "missing") throw error;
        saved = await make(key, event);
        made = true;
      }
    }
    await writer.add(linkTo(key, saved, hash), made ? saved : null);
  };

  const steps: (() => Promise<void>)[] = [
    ...plan.forgets.map((key) => () => writer.add(removal(key))),
    ...plan.deletes.map(({ key, existing }) => async () => {
      await ignoreMissing(port.deleteEvent(id, existing));
      await writer.add(removal(key));
    }),
    ...plan.moves.map(({ key, when, pushedHash, existing, restore }) => async () => {
      const moved = await mover.move(key, when);
      if (!moved && restore) return save(restore);
      await writer.add(linkTo(key, existing, pushedHash));
    }),
    ...plan.relinks.map(
      ({ key, existing, pushedHash }) =>
        () =>
          writer.add(linkTo(key, existing, pushedHash)),
    ),
    ...plan.unplaces.map(({ key, restore }) => async () => {
      if (await mover.unplace(key)) await writer.add(removal(key));
      else await save(restore);
    }),
    ...plan.saves.map((planned) => () => save(planned)),
  ];

  let stoppedBy: CalendarError | null = null;
  try {
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        if (!(error instanceof CalendarError)) throw error;
        if (error.kind === "changed-remotely") continue;
        stoppedBy = error;
        break;
      }
    }
  } finally {
    await writer.flush();
  }
  return {
    calendarId: id,
    cursor: stoppedBy ? from : pulled.cursor,
    movedBack: plan.movedBack,
    stoppedBy,
    progressed: writer.saved() > 0,
  };
}
