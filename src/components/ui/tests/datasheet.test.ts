import { describe, expect, it, vi } from "vitest";
import type { LookupLists } from "@/lib/lookup-lists";
import { errors } from "@/lib/messages/common";
import {
  settleEdit,
  cellChoices,
  cellWidthKind,
  emptyDraft,
  failureMessage,
  formCellSaver,
  formText,
  hasDraft,
  invalidFields,
  isCellChanged,
  isEditableTarget,
  keepsOnOneLine,
  rowLines,
  isClipped,
  CELL_CLAMP,
  cellSends,
  rowSaveQueue,
  queuedCellSave,
  currentEdit,
  rowsStillAhead,
  refusalOutcome,
  type CellRefusal,
  singleLine,
  type CellEditor,
} from "../data-view/datasheet";
import { answered } from "../data-view/cell-answer";

describe("keepsOnOneLine: cell text that must not wrap on screen or paper", () => {
  it.each([
    "2026-11-18",
    "2026-11-18 09:30",
    "+1 561 6718 677",
    "(020) 123-4567",
    "1,250.00",
    "42",
  ])("keeps %s on one line", (text) => expect(keepsOnOneLine(text)).toBe(true));

  it.each([
    "",
    "Organization and efficiency",
    "E2E comms plan 1793782268175",
    "0123456789 0123456789 0123",
    "1\n2",
  ])("lets %j wrap", (text) => expect(keepsOnOneLine(text)).toBe(false));

  it("lets anything but plain text wrap", () => {
    expect(keepsOnOneLine(null)).toBe(false);
    expect(keepsOnOneLine(42)).toBe(false);
  });
});

describe("rowSaveQueue: quick edits to one row", () => {
  type Row = { id: number; rowVer: number; due: string; note: string };
  const row: Row = { id: 7, rowVer: 1, due: "", note: "" };

  /** A save that resolves when told to, refusing a stale RowVer the way the procs do. */
  function server() {
    let rowVer = 1;
    const sent: number[] = [];
    const waiting: (() => void)[] = [];
    const write = (field: "due" | "note", value: string) => (current: Row) => {
      sent.push(current.rowVer);
      return new Promise<Row | null>((resolve) =>
        waiting.push(() => {
          if (current.rowVer !== rowVer) return resolve(null);
          rowVer += 1;
          resolve({ ...current, [field]: value, rowVer });
        }),
      );
    };
    const settle = async () => {
      for (let round = 0; round < 10; round++) {
        await new Promise((r) => setTimeout(r, 0));
        waiting.shift()?.();
      }
    };
    return { write, sent, settle };
  }

  it("a second edit made while the first is saving goes out with the RowVer the first returned", async () => {
    const queue = rowSaveQueue<Row>();
    const api = server();
    const due = queue(row.id, row, api.write("due", "2026-12-01"));
    const note = queue(row.id, row, api.write("note", "Ask legal first"));
    await api.settle();
    await expect(due).resolves.toBe(true);
    await expect(note).resolves.toBe(true);
    expect(api.sent).toEqual([1, 2]);
  });

  it("other rows do not wait, and a row is forgotten once its saves are done", async () => {
    const queue = rowSaveQueue<Row>();
    const api = server();
    const first = queue(row.id, row, api.write("due", "2026-12-01"));
    await api.settle();
    await first;
    const fresh = { ...row, rowVer: 2 };
    const later = queue(row.id, fresh, api.write("note", "Later"));
    await api.settle();
    await expect(later).resolves.toBe(true);
    expect(api.sent).toEqual([1, 2]);
  });

  it("a refused save reports false and the next edit still runs", async () => {
    const queue = rowSaveQueue<Row>();
    const write = vi
      .fn<(r: Row) => Promise<Row | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(row);
    await expect(queue(1, row, write)).resolves.toBe(false);
    await expect(queue(1, row, write)).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
  });
});
import { choiceColumn, textColumn } from "../data-view/columns";

interface Row {
  Id: number;
  Status: string | null;
  RowVer: number;
}

const lists: LookupLists = {
  "key-deliverable.status": {
    key: "key-deliverable.status",
    rowVer: 3,
    tintRows: false,
    options: [
      { id: 1, label: "Pending", locked: false, color: null },
      { id: 2, label: "Completed", locked: true, color: null },
    ],
  },
  "daily-activity.status": {
    key: "daily-activity.status",
    rowVer: 4,
    tintRows: false,
    options: [{ id: 10, label: "Not Started", locked: false, color: null }],
  },
};

const status: CellEditor<Row> = {
  kind: "select",
  field: "status",
  list: "key-deliverable.status",
  value: (r) => r.Status ?? "",
  placeholder: "[Select status…]",
};

describe("datasheet helpers (ADR-0023)", () => {
  it("leaves keys typed into controls to the control, not to row navigation", () => {
    for (const tagName of ["INPUT", "select", "TEXTAREA", "BUTTON", "A"]) {
      expect(isEditableTarget({ tagName })).toBe(true);
    }
    expect(isEditableTarget({ tagName: "TR" })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("offers a list's live options, keeping the row's retired value visible", () => {
    expect(cellChoices(status, lists).map((c) => c.value)).toEqual(["Pending", "Completed"]);
    expect(cellChoices(status, lists, { value: "Legacy", label: null }).at(-1)).toEqual({
      value: "Legacy",
      label: "Legacy",
    });
  });

  it("uses option ids for id-bound lists", () => {
    const byId: CellEditor<Row> = { ...status, list: "daily-activity.status" };
    expect(cellChoices(byId, lists)).toEqual([{ value: "10", label: "Not Started" }]);
  });

  it("offers fixed choices when the select is not a managed list", () => {
    const fixed: CellEditor<Row> = {
      ...status,
      list: undefined,
      choices: [{ value: "on", label: "Yes" }],
    };
    expect(cellChoices(fixed, lists, { value: "x", label: "Other" })).toEqual([
      { value: "on", label: "Yes" },
      { value: "x", label: "Other" },
    ]);
  });

  it("saves a cell only when its value changed (text ignores surrounding spaces)", () => {
    expect(isCellChanged("text", "Alpha", " Alpha ")).toBe(false);
    expect(isCellChanged("text", "Alpha", "Beta")).toBe(true);
    expect(isCellChanged("select", "Pending", "Pending")).toBe(false);
    expect(isCellChanged("date", "2026-10-08", "")).toBe(true);
  });

  it("drafts the new-entry row by form field and knows when it holds something", () => {
    const draft = emptyDraft([status, { ...status, field: "priority" }]);
    expect(draft).toEqual({ status: "", priority: "" });
    expect(hasDraft(draft)).toBe(false);
    expect(hasDraft({ ...draft, status: "Pending" })).toBe(true);
    expect(hasDraft({ ...draft, status: "   " })).toBe(false);
  });

  it("starts the new-entry row from each editor's starting value; a preset alone is no entry", () => {
    const project: CellEditor<Row> = { ...status, field: "projectId", initial: "7" };
    const fresh = emptyDraft([status, project]);
    expect(fresh).toEqual({ status: "", projectId: "7" });
    expect(hasDraft(fresh, fresh)).toBe(false);
    expect(hasDraft({ ...fresh, projectId: "8" }, fresh)).toBe(true);
    expect(hasDraft({ ...fresh, status: "Pending" }, fresh)).toBe(true);
  });

  it("marks the fields a failed action names", () => {
    expect([...invalidFields({ keyRequirement: ["Enter the requirement"] })]).toEqual([
      "keyRequirement",
    ]);
    expect(invalidFields(undefined).size).toBe(0);
  });

  it("writes row values as form strings", () => {
    expect(formText(null)).toBe("");
    expect(formText(undefined)).toBe("");
    expect(formText(12)).toBe("12");
    expect(formText("x")).toBe("x");
  });

  it("saves a cell as the row's form values with one field replaced", async () => {
    const update = vi.fn().mockResolvedValue({ ok: true, data: { Id: 1, RowVer: 9 } });
    const save = formCellSaver<Row, { Id: number; RowVer: number }>(
      (r) => ({ id: String(r.Id), rowVer: String(r.RowVer), status: r.Status ?? "" }),
      update,
    );
    const result = await save({ Id: 1, Status: "Pending", RowVer: 8 }, "status", "Completed");
    expect(update).toHaveBeenCalledWith({ id: "1", rowVer: "8", status: "Completed" });
    expect(result).toEqual({ ok: true, data: { Id: 1, RowVer: 9 } });
  });

  it("passes a failed save through unchanged", async () => {
    const failure = { ok: false, error: { code: "CONFLICT", message: "Reload" } } as const;
    const save = formCellSaver<Row, Row>(() => ({}), vi.fn().mockResolvedValue(failure));
    expect(await save({ Id: 1, Status: null, RowVer: 1 }, "status", "x")).toBe(failure);
  });
});

describe("failureMessage", () => {
  it("prefers the first field's own message", () => {
    expect(
      failureMessage({
        message: "Check the highlighted fields.",
        fieldErrors: { dueDate: ["Due date can't be before start date."] },
      }),
    ).toBe("Due date can't be before start date.");
  });

  it("names the column when a cell's value is rejected with no field to highlight", () => {
    const rejected = { code: "VALIDATION", message: "Check the highlighted fields." };
    expect(failureMessage(rejected, "Description")).toBe(
      "Description couldn't be saved. Check the value and try again.",
    );
    expect(failureMessage(rejected)).toBe("Check the highlighted fields.");
    expect(failureMessage({ code: "CONFLICT", message: "Reload" }, "Description")).toBe("Reload");
  });

  it("falls back to the action's message", () => {
    expect(failureMessage({ message: "Someone else changed this record." })).toBe(
      "Someone else changed this record.",
    );
    expect(
      failureMessage({ message: "Check the highlighted fields.", fieldErrors: { a: [] } }),
    ).toBe("Check the highlighted fields.");
  });
});

describe("text cells wrap", () => {
  it("singleLine turns pasted line breaks into spaces", () => {
    expect(singleLine("Call vendor\nabout invoice\r\nnow")).toBe("Call vendor about invoice now");
    expect(singleLine("one line")).toBe("one line");
  });

  const column = (maxLength?: number) =>
    textColumn<{ Text: string | null }>({
      key: "Text",
      header: "Text",
      priority: 1,
      field: "text",
      value: (r) => r.Text,
      placeholder: "[Text…]",
      maxLength,
    });

  it("memo text (over 255 characters, or unbounded) is multiline", () => {
    expect(column(4000).edit?.multiline).toBe(true);
    expect(column(undefined).edit?.multiline).toBe(true);
    expect(column(255).edit?.multiline).toBe(false);
  });
});

describe("a module's own choices (ADR-0029 amendment)", () => {
  const editList = vi.fn();
  const column = choiceColumn<{ Category: string | null }>({
    key: "Category",
    header: "Cost category",
    priority: 1,
    field: "costCategory",
    value: (r) => r.Category,
    choices: [
      { value: "Hardware", label: "Hardware" },
      { value: "Licences", label: "Licences" },
    ],
    placeholder: "[Select cost category…]",
    editList,
  });

  it("offers its choices, keeping a value that left them visible", () => {
    const current = { value: "Travel", label: column.edit!.currentLabel!({ Category: "Travel" }) };
    expect(cellChoices(column.edit!, lists, current).map((c) => c.value)).toEqual([
      "Hardware",
      "Licences",
      "Travel",
    ]);
  });

  it("reads the empty choice as None and carries the list editor", () => {
    expect(column.render({ Category: null })).toBe("None");
    expect(column.render({ Category: "Hardware" })).toBe("Hardware");
    column.edit!.editList!();
    expect(editList).toHaveBeenCalledOnce();
  });
});

describe("cellWidthKind", () => {
  it("gives an amount typed as text a number's width", () => {
    expect(cellWidthKind({ kind: "text", numeric: true })).toBe("number");
    expect(cellWidthKind({ kind: "text" })).toBe("text");
    expect(cellWidthKind({ kind: "select" })).toBe("select");
  });
});

describe("settling an edited cell", () => {
  it("saves typed text when nobody else changed the field", () => {
    expect(settleEdit("text", "Old", "Mine", "Old")).toBe("save");
  });

  it("refuses when the field changed under the edit, so theirs is not replaced", () => {
    expect(settleEdit("text", "Old", "Mine", "Theirs")).toBe("stale");
    expect(settleEdit("rich", "<p>Old</p>", "<p>Mine</p>", "<p>Theirs</p>")).toBe("stale");
  });

  it("writes nothing for an untouched or retyped value, even after another change", () => {
    expect(settleEdit("text", "Old", "Old", "Theirs")).toBe("unchanged");
    expect(settleEdit("text", "Old", " Old ", "Old")).toBe("unchanged");
    expect(settleEdit("rich", "<p>Old</p>", "<p>Old</p>", "<p>Theirs</p>")).toBe("unchanged");
  });

  it("writes nothing when both arrived at the same text", () => {
    expect(settleEdit("text", "Old", "Same", "Same")).toBe("unchanged");
  });
});

describe("the line limit of a list cell", () => {
  it.each([
    [undefined, 4],
    [36, 4],
    [44, 4],
    [88, 4],
    [208, 10],
  ])("a row height of %s shows %i lines", (height, lines) => expect(rowLines(height)).toBe(lines));

  it("counts a box as cutting its content only past a pixel of rounding", () => {
    expect(isClipped(88, 88)).toBe(false);
    expect(isClipped(89, 88)).toBe(false);
    expect(isClipped(90, 88)).toBe(true);
  });

  it("lifts the limit on paper", () => expect(CELL_CLAMP).toContain("print:max-h-none"));
});

describe("cellSends: text left while a cell's save is in flight", () => {
  it("sends it behind that save, with the row that save wrote", async () => {
    const queue = rowSaveQueue<{ rowVer: number; text: string }>();
    const sends = cellSends();
    const written: string[] = [];
    const save = async (value: string) => {
      const isLast = sends.start(value);
      await queue(1, { rowVer: 1, text: "old" }, async (row) => {
        written.push(`${value} on ${row.rowVer}`);
        return { rowVer: row.rowVer + 1, text: value };
      });
      return isLast();
    };

    const first = save("one");
    expect(sends.follows("text", "one")).toBe(false);
    expect(sends.follows("text", "one two")).toBe(true);
    const second = save("one two");

    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(written).toEqual(["one on 1", "one two on 2"]);
    expect(sends.busy()).toBe(false);
  });

  it("has nothing to follow when no save is in flight", () =>
    expect(cellSends().follows("text", "typed")).toBe(false));
});

describe("rowSaveQueue: a refusal", () => {
  type Row = { rowVer: number; a: string; b: string };
  const row: Row = { rowVer: 1, a: "", b: "" };

  function procs() {
    const stored: Row = { ...row };
    const sent: Row[] = [];
    const write = (field: "a" | "b", value: string) => async (latest: Row) => {
      sent.push(latest);
      await Promise.resolve();
      if (latest.rowVer !== stored.rowVer) return "conflict" as const;
      Object.assign(stored, { [field]: value, rowVer: stored.rowVer + 1 });
      return { ...latest, [field]: value, rowVer: stored.rowVer };
    };
    return { stored, sent, write };
  }

  it("saves two cells of one row edited quickly", async () => {
    const queue = rowSaveQueue<Row>();
    const api = procs();
    const first = queuedCellSave(queue, 1, row, api.write("a", "one"));
    const second = queuedCellSave(queue, 1, row, api.write("b", "two"));
    await expect(first).resolves.toEqual({ version: 2 });
    await expect(second).resolves.toEqual({ version: 3 });
    expect(api.stored).toEqual({ rowVer: 3, a: "one", b: "two" });
  });

  it("does not send what was queued behind it, so their change is not overwritten", async () => {
    const queue = rowSaveQueue<Row>();
    const api = procs();
    Object.assign(api.stored, { rowVer: 2, a: "theirs" });
    const first = queuedCellSave(queue, 1, row, api.write("a", "mine"));
    const behind = queuedCellSave(queue, 1, { ...row, rowVer: 2 }, api.write("a", "mine too"));
    await expect(first).resolves.toBe("conflict");
    await expect(behind).resolves.toBe("conflict");
    expect(api.sent).toHaveLength(1);
    expect(api.stored.a).toBe("theirs");
  });

  it("starts clean for the next save the person makes", async () => {
    const queue = rowSaveQueue<Row>();
    const write = vi
      .fn<(latest: Row) => Promise<Row | CellRefusal>>()
      .mockResolvedValueOnce("keep")
      .mockResolvedValue({ ...row, rowVer: 2 });
    let next: Promise<unknown> = Promise.resolve();
    const first = queue(1, row, write).then((outcome) => {
      next = queue(1, row, write);
      return outcome;
    });
    const behind = queue(1, row, write);
    await expect(first).resolves.toBe("keep");
    await expect(behind).resolves.toBe("keep");
    await expect(next).resolves.toBe(true);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("still sends what was queued behind a value that was not accepted", async () => {
    const queue = rowSaveQueue<Row>();
    const write = vi
      .fn<(latest: Row) => Promise<Row | CellRefusal>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(row);
    const first = queue(1, row, write);
    const second = queue(1, row, write);
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(true);
  });
});

describe("currentEdit: typing over one's own save", () => {
  const own = { sent: "1000", before: "500.00", version: 2 };
  const settled = (typed: string, served: string, version: number) => {
    const edit = currentEdit("1000", served, version, own);
    return settleEdit("text", edit.base, typed, edit.served);
  };

  it("takes the stored form of what was sent as the start", () => {
    expect(settled("2000", "1,000.00", 2)).toBe("save");
  });

  it("holds before the page is read back", () => {
    expect(settled("2000", "500.00", 2)).toBe("save");
    expect(settled("500.00", "500.00", 2)).toBe("save");
    expect(settled("1000", "500.00", 2)).toBe("unchanged");
  });

  it("still refuses once someone else has written the row", () => {
    expect(settled("2000", "700.00", 3)).toBe("stale");
  });

  it("changes nothing where the row has no version or nothing was saved", () => {
    expect(currentEdit("a", "b", null, { ...own, version: null })).toEqual({
      base: "a",
      served: "b",
    });
    expect(currentEdit("a", "b", 2, null)).toEqual({ base: "a", served: "b" });
  });
});

describe("rowsStillAhead", () => {
  type Row = { id: number; rowVer: number };
  const saved = new Map([[1, { id: 1, rowVer: 3 }]]);
  const id = (row: Row) => row.id;

  it("keeps a saved row until the page has its version", () => {
    expect(rowsStillAhead<Row>(saved, [{ id: 1, rowVer: 2 }], id).size).toBe(1);
    expect(rowsStillAhead<Row>(saved, [{ id: 1, rowVer: 3 }], id).size).toBe(0);
    expect(rowsStillAhead<Row>(saved, [], id).size).toBe(0);
  });
});

describe("what a refused cell save does with the text", () => {
  it.each([
    ["CONFLICT", "conflict"],
    ["UNAUTHENTICATED", "keep"],
    ["INTERNAL", "keep"],
    ["RATE_LIMITED", "keep"],
    ["VALIDATION", null],
    ["FORBIDDEN", null],
  ])("%s", (code, outcome) => expect(refusalOutcome({ code })).toBe(outcome));

  it("reports a thrown save as not saved", async () => {
    const result = await answered(() => Promise.reject(new Error("offline")));
    expect(result).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: errors.notReached },
    });
  });
});
