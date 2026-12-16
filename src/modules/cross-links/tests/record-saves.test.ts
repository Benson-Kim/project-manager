import { describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/action";
import {
  RecordSaves,
  changedElsewhere,
  changedFields,
  linkFrom,
  linkWordsDiffer,
} from "../components/record-saves";
import type { CrossLinkEndpointDto, CrossLinkItem } from "../schemas/cross-link";

interface Note {
  id: number;
  words: string;
  color: string;
  rowVer: number;
}

const note = (change: Partial<Note> = {}): Note => ({
  id: 1,
  words: "first",
  color: "yellow",
  rowVer: 5,
  ...change,
});

const CONFLICT = { ok: false, error: { code: "CONFLICT", message: "changed" } } as const;

/** A stored note that answers a moment later and refuses an old version, as the database does. */
function store(initial: Note) {
  const kept = { note: initial, gone: false };
  const later = () => new Promise((resolve) => setTimeout(resolve, 5));
  const sent: number[] = [];
  return {
    kept,
    sent,
    write: async (base: Note, change: Partial<Note>): Promise<ActionResult<Note>> => {
      sent.push(base.rowVer);
      await later();
      if (base.rowVer !== kept.note.rowVer) return CONFLICT;
      kept.note = { ...base, ...change, rowVer: kept.note.rowVer + 1 };
      return { ok: true, data: kept.note };
    },
    drop: async (base: Note): Promise<ActionResult<{ id: number }>> => {
      sent.push(base.rowVer);
      await later();
      if (base.rowVer !== kept.note.rowVer) return CONFLICT;
      kept.gone = true;
      return { ok: true, data: { id: base.id } };
    },
    read: async (): Promise<ActionResult<Note>> => ({ ok: true, data: kept.note }),
  };
}

function board(initial: Note) {
  const db = store(initial);
  const saves = new RecordSaves<Note>((one) => one.id);
  return {
    db,
    saves,
    change: (shown: Note, change: Partial<Note>) =>
      saves.change(shown, {
        send: (base) => db.write(base, change),
        reread: db.read,
        clashes: (base, fresh) => changedElsewhere(base, fresh, change),
      }),
    remove: (shown: Note) =>
      saves.remove(shown, {
        send: db.drop,
        reread: db.read,
        clashes: (base, fresh) => base.words !== fresh.words,
      }),
  };
}

describe("saves to one note", () => {
  it("lets a note be deleted while its words are still being saved", async () => {
    const { db, change, remove } = board(note());
    const words = change(note(), { words: "second" });
    const deleted = remove(note());
    expect((await words).ok).toBe(true);
    expect((await deleted).ok).toBe(true);
    expect(db.kept.gone).toBe(true);
    expect(db.sent).toEqual([5, 6]);
  });

  it("keeps the words when the colour is picked before they are saved", async () => {
    const { db, change } = board(note());
    const answers = await Promise.all([
      change(note(), { words: "second" }),
      change(note(), { color: "teal" }),
    ]);
    expect(answers.every((answer) => answer.ok)).toBe(true);
    expect(db.kept.note).toMatchObject({ words: "second", color: "teal" });
  });

  it("goes on with the next save after one that failed or never arrived", async () => {
    const { db, saves, change } = board(note());
    const lost = saves.change(note(), {
      send: () => Promise.reject(new Error("offline")),
      reread: db.read,
      clashes: () => false,
    });
    const next = change(note(), { color: "teal" });
    await expect(lost).rejects.toThrow("offline");
    expect((await next).ok).toBe(true);
    expect(saves.saving(note())).toBe(false);
  });

  it("says when more saves to the note are on their way", async () => {
    const { saves, change } = board(note());
    const first = change(note(), { words: "second" });
    const last = change(note(), { color: "teal" });
    await first;
    expect(saves.saving(note())).toBe(true);
    await last;
    expect(saves.saving(note())).toBe(false);
  });
});

describe("a note changed since the page read it", () => {
  it("takes a change to something else and keeps what was written meanwhile", async () => {
    const { db, change } = board(note({ words: "written elsewhere", rowVer: 6 }));
    const answer = await change(note(), { color: "teal" });
    expect(answer.ok).toBe(true);
    expect(db.kept.note).toMatchObject({ words: "written elsewhere", color: "teal" });
  });

  it("refuses to write over words it never showed", async () => {
    const { db, change } = board(note({ words: "written elsewhere", rowVer: 6 }));
    const answer = await change(note(), { words: "mine" });
    expect(answer).toEqual(CONFLICT);
    expect(db.kept.note.words).toBe("written elsewhere");
  });

  it("deletes it when it still says the same, and refuses when it does not", async () => {
    const recoloured = board(note({ color: "teal", rowVer: 6 }));
    expect((await recoloured.remove(note())).ok).toBe(true);

    const rewritten = board(note({ words: "written elsewhere", rowVer: 6 }));
    expect(await rewritten.remove(note())).toEqual(CONFLICT);
    expect(rewritten.db.kept.gone).toBe(false);
    expect(rewritten.saves.current([note()])).toHaveLength(1);
  });

  it("tries again once, not for ever, and never for another failure", async () => {
    const saves = new RecordSaves<Note>((one) => one.id);
    const send = vi.fn(async (): Promise<ActionResult<Note>> => CONFLICT);
    const reread = async (): Promise<ActionResult<Note>> => ({ ok: true, data: note() });
    await saves.change(note(), { send, reread, clashes: () => false });
    expect(send).toHaveBeenCalledTimes(2);

    const refused = vi.fn(async (): Promise<ActionResult<Note>> => ({
      ok: false,
      error: { code: "VALIDATION", message: "too long" },
    }));
    await saves.change(note(), { send: refused, reread, clashes: () => false });
    expect(refused).toHaveBeenCalledTimes(1);
  });
});

describe("a list read while a save was on its way", () => {
  it("does not bring the old words back", async () => {
    const { saves, change } = board(note());
    await change(note(), { words: "second" });
    expect(saves.current([note()])).toEqual([note({ words: "second", rowVer: 6 })]);
  });

  it("does not bring a deleted note back", async () => {
    const { saves, remove } = board(note());
    const deleted = remove(note());
    expect(saves.current([note()])).toEqual([]);
    await deleted;
    expect(saves.current([note(), note({ id: 2 })])).toEqual([note({ id: 2 })]);
  });

  it("shows what another window wrote after this one", async () => {
    const { saves, change } = board(note());
    await change(note(), { words: "second" });
    const newer = note({ words: "third", rowVer: 9 });
    expect(saves.current([newer])).toEqual([newer]);
  });
});

describe("a link's note", () => {
  const end = (label: string): CrossLinkEndpointDto => ({
    moduleKey: "board",
    projectId: 2,
    entityId: 12,
    subEntityId: null,
    anchorKind: "record",
    anchorKey: `card:${label}`,
    label,
    href: `/projects/2/boards/12#cl-card:${label}`,
    posX: 0,
    posY: 0,
    passage: null,
    fromWords: null,
    hidden: false,
  });
  const endA = end("card");
  const endB = end("deliverable");
  const saved: CrossLinkItem = {
    crossLinkId: 7,
    side: "A",
    here: endA,
    there: endB,
    endA,
    endB,
    linkTitle: "Steel",
    noteText: "Ship with this",
    color: "yellow",
    createdBy: 3,
    createdAtUtc: "2026-12-15T08:00:00.000Z",
    updatedAtUtc: null,
    rowVer: 5,
  };

  it("is told from the end it is read at, whichever end saved it", () => {
    const shown: CrossLinkItem = { ...saved, side: "B", here: endB, there: endA, rowVer: 4 };
    expect(linkFrom(saved, shown)).toMatchObject({ side: "B", rowVer: 5 });
    expect(linkFrom(saved, shown).here.label).toBe("deliverable");
    expect(linkFrom(saved, shown).there.label).toBe("card");
  });

  it("counts as changed for its title and words, not for its colour", () => {
    expect(linkWordsDiffer(saved, { ...saved, color: "teal" })).toBe(false);
    expect(linkWordsDiffer(saved, { ...saved, noteText: null })).toBe(true);
    expect(linkWordsDiffer(saved, { ...saved, linkTitle: "Frame" })).toBe(true);
  });

  it("sends only what was changed in the edit dialog", () => {
    const { linkTitle, color } = saved;
    expect(changedFields(saved, { linkTitle, noteText: null, color })).toEqual({ noteText: null });
    expect(changedFields(saved, { linkTitle, color })).toEqual({});
  });
});
