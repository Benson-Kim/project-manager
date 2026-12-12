import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import type { IcsEvent, IcsWhen } from "../ics";
import {
  type CalendarPort,
  CalendarError,
  type PullResult,
  type SavedEvent,
} from "./calendar-port";
import { type EventKey, type EventLink, type PlannedSave, planSync } from "./sync-plan";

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

export type SyncOutcome = {
  calendarId: string;
  cursor: string | null;
  linkChanges: LinkChange[];
  movedBack: EventKey[];
  /** The calendar refused or was unreachable part way; the next sync reads the same changes again. */
  incomplete: boolean;
};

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
 * One sync of one connection. A calendar made afresh (the person deleted ours) starts with no
 * links. Work stops at the first refusal or outage, keeping what was done, and the cursor stays
 * where it was so nothing pulled is lost.
 */
export async function runSync({
  port,
  calendarId,
  cursor,
  links,
  wanted,
  timeZone,
  window,
  mover,
}: {
  port: CalendarPort;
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
  const known = sameCalendar ? links : [];
  const pulled = await pull(port, id, sameCalendar ? cursor : null, window);
  const plan = planSync({ wanted, links: known, remote: pulled.changes, timeZone, window });
  const linkChanges: LinkChange[] = sameCalendar ? [] : links.map(removal);

  const save = async ({ key, existing, event, hash }: PlannedSave) => {
    let saved;
    try {
      saved = await port.saveEvent(id, existing, event);
    } catch (error) {
      if (!(error instanceof CalendarError) || error.kind !== "missing" || existing === null)
        throw error;
      saved = await port.saveEvent(id, null, event);
    }
    linkChanges.push(linkTo(key, saved, hash));
  };

  const steps: (() => Promise<void>)[] = [
    ...plan.forgets.map((key) => async () => void linkChanges.push(removal(key))),
    ...plan.deletes.map(({ key, existing }) => async () => {
      try {
        await port.deleteEvent(id, existing);
      } catch (error) {
        if (!(error instanceof CalendarError) || error.kind !== "missing") throw error;
      }
      linkChanges.push(removal(key));
    }),
    ...plan.moves.map(({ key, when, pushedHash, restore }) => async () => {
      if (!(await mover.move(key, when))) return save(restore);
      const existing = restore.existing ?? { id: "", etag: null };
      linkChanges.push(linkTo(key, existing, pushedHash));
    }),
    ...plan.relinks.map(({ key, existing, pushedHash }) => async () => {
      linkChanges.push(linkTo(key, existing, pushedHash));
    }),
    ...plan.unplaces.map(({ key, restore }) => async () => {
      if (await mover.unplace(key)) linkChanges.push(removal(key));
      else await save(restore);
    }),
    ...plan.saves.map((planned) => () => save(planned)),
  ];

  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      if (!(error instanceof CalendarError)) throw error;
      if (error.kind === "changed-remotely") continue;
      const kept = sameCalendar ? cursor : null;
      return {
        calendarId: id,
        cursor: kept,
        linkChanges,
        movedBack: plan.movedBack,
        incomplete: true,
      };
    }
  }
  return {
    calendarId: id,
    cursor: pulled.cursor,
    linkChanges,
    movedBack: plan.movedBack,
    incomplete: false,
  };
}
