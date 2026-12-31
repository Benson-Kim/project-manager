import { createHash } from "node:crypto";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import type { IcsEvent, IcsWhen } from "../ics";
import type { OutboundEvent, RemoteChange, SavedEvent } from "./calendar-port";
import { instantToWall, wallToInstant } from "./wall-clock";

/** `occursAt` is the occurrence's start on the person's wall clock (yyyy-mm-ddThh:mm:ss), null for a one-off. */
export type EventKey = { todoItemId: number; occursAt: string | null };

/** What db/restore/mark-calendar-links.sql writes into every link: the app's version wins. */
export const RESTORED_HASH = "0".repeat(64);
/** A restored link that was settled without writing its event, so what the event holds is unknown. */
export const UNKNOWN_HASH = "f".repeat(64);

export type EventLink = EventKey & {
  externalEventId: string;
  etag: string | null;
  pushedHash: string;
  /** When an open one-off from before the window is, on the person's wall clock: its event stays. */
  overdue?: IcsWhen | null;
};

export type PlannedSave = {
  key: EventKey;
  existing: SavedEvent | null;
  event: OutboundEvent;
  hash: string;
};

/** What one sync does. Times in `moves` are the person's wall clock, ready for the to-do procs. */
export type SyncPlan = {
  saves: PlannedSave[];
  deletes: { key: EventKey; existing: SavedEvent }[];
  /** `restore` puts the app's version back when the to-do cannot be changed; null leaves it. */
  moves: {
    key: EventKey;
    when: IcsWhen;
    pushedHash: string;
    existing: SavedEvent;
    restore: PlannedSave | null;
  }[];
  /** The calendar changed only what the app does not read, so only its new ETag is kept. */
  relinks: { key: EventKey; existing: SavedEvent; pushedHash: string }[];
  unplaces: { key: EventKey; restore: PlannedSave }[];
  forgets: EventKey[];
  movedBack: EventKey[];
};

const UID = /^todo-(\d+)(?:-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}))?@modulus$/;

/** The to-do (and occurrence) an event made by the to-do feed stands for. */
export function eventKey(uid: string): EventKey | null {
  const match = UID.exec(uid);
  if (!match) return null;
  const [, id, year, month, day, hour, minute, second] = match;
  const occursAt = year ? `${year}-${month}-${day}T${hour}:${minute}:${second}` : null;
  return { todoItemId: Number(id), occursAt };
}

export const keyText = (key: EventKey) => `${key.todoItemId}|${key.occursAt ?? ""}`;

export function outbound(event: IcsEvent, timeZone: string): OutboundEvent {
  const when: IcsWhen =
    event.when.kind === "day"
      ? event.when
      : {
          kind: "time",
          start: wallToInstant(event.when.start, timeZone),
          end: wallToInstant(event.when.end, timeZone),
        };
  return { title: event.title, description: event.description ?? "", when };
}

/** The trailing `false` is part of every hash already stored; without it each event would look changed and undo a move made in the calendar. */
export function pushedHash(event: OutboundEvent): string {
  return createHash("sha256")
    .update(JSON.stringify([event.title, event.description, event.when, false]))
    .digest("hex");
}

function wallWhen(when: IcsWhen, timeZone: string): IcsWhen {
  if (when.kind === "day") return when;
  return {
    kind: "time",
    start: instantToWall(when.start, timeZone),
    end: instantToWall(when.end, timeZone),
  };
}

const sameWhen = (a: IcsWhen, b: IcsWhen) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Decide one sync. The app owns the title and wins when both sides changed; a move made in the
 * calendar moves the to-do, and a deletion there takes it off the planner, never deleting it.
 * Occurrence links from before the window are left alone, so history stays where it was, and so is
 * the event of an overdue to-do, which can still be moved or deleted in the calendar.
 * After a restore the calendar is ahead of the app, so what differs is not an edit by the person.
 */
export function planSync({
  wanted,
  links,
  remote,
  timeZone,
  window,
}: {
  wanted: readonly IcsEvent[];
  links: readonly EventLink[];
  remote: readonly RemoteChange[];
  timeZone: string;
  window: CalendarWindow;
}): SyncPlan {
  const plan: SyncPlan = {
    saves: [],
    deletes: [],
    moves: [],
    unplaces: [],
    relinks: [],
    forgets: [],
    movedBack: [],
  };
  const wantedByKey = new Map<
    string,
    { key: EventKey; wall: IcsWhen; event: OutboundEvent; hash: string }
  >();
  for (const item of wanted) {
    const key = eventKey(item.uid);
    if (key === null || wantedByKey.has(keyText(key))) continue;
    const event = outbound(item, timeZone);
    wantedByKey.set(keyText(key), { key, wall: item.when, event, hash: pushedHash(event) });
  }
  const changes = new Map(remote.map((change) => [change.id, change]));
  const linked = new Set<string>();

  for (const link of links) {
    const key: EventKey = { todoItemId: link.todoItemId, occursAt: link.occursAt };
    linked.add(keyText(key));
    const want = wantedByKey.get(keyText(key));
    const seen = changes.get(link.externalEventId);
    const echo =
      seen !== undefined && !seen.removed && seen.etag !== null && seen.etag === link.etag;
    const change = echo ? undefined : seen;
    const existing: SavedEvent = { id: link.externalEventId, etag: link.etag };
    const appChanged = want !== undefined && want.hash !== link.pushedHash;
    const restored = link.pushedHash === RESTORED_HASH;

    if (want === undefined) {
      if (link.occursAt !== null && link.occursAt.slice(0, 10) < window.from) continue;
      if (link.overdue) {
        if (change?.removed) plan.forgets.push(key);
        // Only the date of an overdue to-do is read, too little to write its event again.
        else if (restored)
          plan.relinks.push({
            key,
            existing: { id: link.externalEventId, etag: change?.etag ?? link.etag },
            pushedHash: UNKNOWN_HASH,
          });
        else if (change) {
          const when = wallWhen(change.when, timeZone);
          const kept = {
            key,
            existing: { id: link.externalEventId, etag: change.etag },
            pushedHash: link.pushedHash,
          };
          if (sameWhen(when, link.overdue) || when.kind !== link.overdue.kind)
            plan.relinks.push(kept);
          else plan.moves.push({ ...kept, when, restore: null });
        }
        continue;
      }
      if (change?.removed) plan.forgets.push(key);
      else
        plan.deletes.push({
          key,
          existing: change ? { id: link.externalEventId, etag: change.etag } : existing,
        });
      continue;
    }
    if (change === undefined) {
      if (appChanged) plan.saves.push({ key, existing, event: want.event, hash: want.hash });
      continue;
    }
    if (change.removed) {
      if (appChanged) {
        plan.saves.push({ key, existing: null, event: want.event, hash: want.hash });
        if (!restored) plan.movedBack.push(key);
      } else
        plan.unplaces.push({
          key,
          restore: { key, existing: null, event: want.event, hash: want.hash },
        });
      continue;
    }
    const remoteWall = wallWhen(change.when, timeZone);
    const fresh: SavedEvent = { id: link.externalEventId, etag: change.etag };
    const moved = !sameWhen(remoteWall, want.wall);
    if (!moved && !appChanged) {
      if (change.etag !== link.etag)
        plan.relinks.push({ key, existing: fresh, pushedHash: link.pushedHash });
      continue;
    }
    if (appChanged) {
      plan.saves.push({ key, existing: fresh, event: want.event, hash: want.hash });
      if (moved && !restored) plan.movedBack.push(key);
      continue;
    }
    plan.moves.push({
      key,
      when: remoteWall,
      pushedHash: link.pushedHash,
      existing: fresh,
      restore: { key, existing: fresh, event: want.event, hash: want.hash },
    });
  }

  for (const [text, want] of wantedByKey) {
    if (!linked.has(text))
      plan.saves.push({ key: want.key, existing: null, event: want.event, hash: want.hash });
  }
  return plan;
}
