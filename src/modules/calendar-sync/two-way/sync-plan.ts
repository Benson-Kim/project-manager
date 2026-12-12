import { createHash } from "node:crypto";
import type { CalendarWindow } from "@/modules/todo-items/recurrence";
import type { IcsEvent, IcsWhen } from "../ics";
import type { OutboundEvent, RemoteChange, SavedEvent } from "./calendar-port";
import { instantToWall, wallToInstant } from "./wall-clock";

export type EventKey = { todoItemId: number; occursOn: string | null };
export type EventLink = EventKey & {
  externalEventId: string;
  etag: string | null;
  pushedHash: string;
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
  /** `restore` puts the app's version back when the to-do cannot be changed. */
  moves: { key: EventKey; when: IcsWhen; pushedHash: string; restore: PlannedSave }[];
  unplaces: { key: EventKey; restore: PlannedSave }[];
  forgets: EventKey[];
  movedBack: EventKey[];
};

const UID = /^todo-(\d+)(?:-(\d{4})(\d{2})(\d{2})\d*)?@modulus$/;

/** The to-do (and occurrence day) an event made by the to-do feed stands for. */
export function eventKey(uid: string): EventKey | null {
  const match = UID.exec(uid);
  if (!match) return null;
  const occursOn = match[2] ? `${match[2]}-${match[3]}-${match[4]}` : null;
  return { todoItemId: Number(match[1]), occursOn };
}

const keyText = (key: EventKey) => `${key.todoItemId}|${key.occursOn ?? ""}`;

export function outbound(event: IcsEvent, timeZone: string): OutboundEvent {
  const when: IcsWhen =
    event.when.kind === "day"
      ? event.when
      : {
          kind: "time",
          start: wallToInstant(event.when.start, timeZone),
          end: wallToInstant(event.when.end, timeZone),
        };
  return { title: event.title, description: event.description ?? "", when, out: false };
}

export function pushedHash(event: OutboundEvent): string {
  return createHash("sha256")
    .update(JSON.stringify([event.title, event.description, event.when, event.out]))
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
 * Occurrence links from before the window are left alone, so history stays where it was.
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
    const key: EventKey = { todoItemId: link.todoItemId, occursOn: link.occursOn };
    linked.add(keyText(key));
    const want = wantedByKey.get(keyText(key));
    const seen = changes.get(link.externalEventId);
    const echo =
      seen !== undefined && !seen.removed && seen.etag !== null && seen.etag === link.etag;
    const change = echo ? undefined : seen;
    const existing: SavedEvent = { id: link.externalEventId, etag: link.etag };
    const appChanged = want !== undefined && want.hash !== link.pushedHash;

    if (want === undefined) {
      if (link.occursOn !== null && link.occursOn < window.from) continue;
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
        plan.movedBack.push(key);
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
    if (!moved && !appChanged) continue;
    if (appChanged) {
      plan.saves.push({ key, existing: fresh, event: want.event, hash: want.hash });
      if (moved) plan.movedBack.push(key);
      continue;
    }
    plan.moves.push({
      key,
      when: remoteWall,
      pushedHash: link.pushedHash,
      restore: { key, existing: fresh, event: want.event, hash: want.hash },
    });
  }

  for (const [text, want] of wantedByKey) {
    if (!linked.has(text))
      plan.saves.push({ key: want.key, existing: null, event: want.event, hash: want.hash });
  }
  return plan;
}
