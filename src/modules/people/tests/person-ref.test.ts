import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { FormValues } from "@/components/ui/data-view/datasheet";
import {
  optionalPersonId,
  personCell,
  personCellSaver,
  personCellValues,
  personFormValues,
  personLabel,
  personRef,
  pickedPeople,
  pickerChoices,
} from "../schemas/person-ref";

describe("the picker's one-of rule", () => {
  it("keeps a picked person and no name", () => {
    expect(personRef(4, null)).toEqual({ personId: 4, text: null });
    expect(personRef(4, "  ")).toEqual({ personId: 4, text: null });
  });

  it("keeps a typed name and no person", () => {
    expect(personRef(null, " Site foreman ")).toEqual({ personId: null, text: "Site foreman" });
  });

  it("never sends both: a name typed over a linked row replaces the link", () => {
    expect(personRef(4, "Someone else")).toEqual({ personId: null, text: "Someone else" });
  });

  it("sends neither when nothing was picked or typed", () => {
    expect(personRef(undefined, "")).toEqual({ personId: null, text: null });
    expect(personRef(0, null)).toEqual({ personId: null, text: null });
  });
});

describe("personFormValues", () => {
  it("carries the link alone for a linked row, so another cell's edit keeps it", () => {
    const values = personFormValues(4, "Jane");
    expect(values).toEqual({ personId: "4", text: "" });
    expect(personRef(Number(values.personId), values.text)).toEqual({ personId: 4, text: null });
  });

  it("carries the typed name for a row with no link", () => {
    expect(personFormValues(null, "Jane")).toEqual({ personId: "", text: "Jane" });
  });

  it("lets a cell edit of the name replace the link", () => {
    const values = { ...personFormValues(4, ""), text: "Contractor" };
    expect(personRef(Number(values.personId), values.text)).toEqual({
      personId: null,
      text: "Contractor",
    });
  });
});

describe("optionalPersonId", () => {
  it("reads the hidden field: blank is nobody, digits are an id", () => {
    expect(optionalPersonId.parse("")).toBeNull();
    expect(optionalPersonId.parse(undefined)).toBeNull();
    expect(optionalPersonId.parse("12")).toBe(12);
  });

  it("treats a form without the field as nobody picked", () => {
    expect(z.object({ ownerPersonId: optionalPersonId }).parse({})).toEqual({
      ownerPersonId: null,
    });
  });

  it("refuses anything that is not a positive whole number", () => {
    expect(optionalPersonId.safeParse("-3").success).toBe(false);
    expect(optionalPersonId.safeParse("1.5").success).toBe(false);
    expect(optionalPersonId.safeParse("abc").success).toBe(false);
  });
});

describe("pickerChoices", () => {
  const people = [
    { personId: 3, displayName: "zoe", isActive: true },
    { personId: 1, displayName: "Adam", isActive: true },
    { personId: 2, displayName: "Bea", isActive: false },
  ];

  it("lists active people by name, ignoring case", () => {
    expect(pickerChoices(people, null)).toEqual([
      { value: "1", label: "Adam", name: "Adam" },
      { value: "3", label: "zoe", name: "zoe" },
    ]);
  });

  it("keeps a person who has left when the record already names them", () => {
    expect(pickerChoices(people, 2).map((c) => c.label)).toEqual(["Adam", "Bea", "zoe"]);
  });
});

describe("personLabel", () => {
  it("shows the linked person's name over any typed one", () => {
    expect(personLabel("Jane Doe", null)).toBe("Jane Doe");
    expect(personLabel("Jane Doe", "Old name")).toBe("Jane Doe");
  });

  it("falls back to the typed name when there is no link", () => {
    expect(personLabel(null, "Site foreman")).toBe("Site foreman");
    expect(personLabel(undefined, "Site foreman")).toBe("Site foreman");
  });

  it("shows nothing when there is neither", () => {
    expect(personLabel(null, null)).toBeNull();
    expect(personLabel(undefined, undefined)).toBeNull();
  });

  it("trims both, and treats a blank name as no name", () => {
    expect(personLabel("  Jane Doe ", null)).toBe("Jane Doe");
    expect(personLabel("   ", " Site foreman ")).toBe("Site foreman");
    expect(personLabel(" ", "  ")).toBeNull();
  });

  it("returns the name as plain text, markup and all, for React to escape", () => {
    expect(personLabel("<b>Jane</b>", null)).toBe("<b>Jane</b>");
  });
});

describe("personCellValues: what a person cell's edit sends", () => {
  const linked = { personId: 7, personName: "Jane Doe" };

  it("keeps the link when the shown name comes back unchanged", () => {
    expect(personCellValues(linked, "Jane Doe")).toEqual({ personId: "7", text: "" });
    expect(personCellValues(linked, " Jane Doe  ")).toEqual({ personId: "7", text: "" });
  });

  it("replaces the link with a different typed name", () => {
    expect(personCellValues(linked, "Contractor")).toEqual({ personId: "", text: "Contractor" });
    expect(personCellValues(linked, "jane doe")).toEqual({ personId: "", text: "jane doe" });
  });

  it("clears both when the cell is emptied", () => {
    expect(personCellValues(linked, "")).toEqual({ personId: "", text: "" });
    expect(personCellValues(linked, "   ")).toEqual({ personId: "", text: "" });
  });

  it("sends a typed name as typed when there is no link", () => {
    const none = { personId: null, personName: null };
    expect(personCellValues(none, "Jane Doe")).toEqual({ personId: "", text: "Jane Doe" });
  });

  it("each result is a pair the row may keep", () => {
    for (const typed of ["Jane Doe", "Contractor", ""]) {
      const pair = personCellValues(linked, typed);
      const kept = personRef(Number(pair.personId) || null, pair.text);
      expect(kept.personId === null || kept.text === null, typed).toBe(true);
    }
  });
});

interface TestRow {
  Id: number;
  Title: string;
  Owner: string | null;
  OwnerPersonId: number | null;
  OwnerPersonName: string | null;
  RowVer: number;
}

const OWNER = personCell<TestRow>({
  field: "owner",
  personField: "ownerPersonId",
  personId: (row) => row.OwnerPersonId,
  personName: (row) => row.OwnerPersonName,
  text: (row) => row.Owner,
});

const formValues = (row: TestRow): FormValues => {
  const owner = personFormValues(row.OwnerPersonId, row.Owner);
  return {
    id: String(row.Id),
    title: row.Title,
    owner: owner.text,
    ownerPersonId: owner.personId,
  };
};

const linkedRow: TestRow = {
  Id: 3,
  Title: "Vendor late",
  Owner: null,
  OwnerPersonId: 7,
  OwnerPersonName: "Jane Doe",
  RowVer: 1,
};

/** The pair the repository keeps from what the saver sent. */
const kept = (values: FormValues) =>
  personRef(Number(values.ownerPersonId) || null, String(values.owner));

function saver() {
  const update = vi.fn((input: FormValues) => Promise.resolve({ ok: true as const, data: input }));
  const save = personCellSaver(formValues, update, { rowId: (row) => row.Id, cells: [OWNER] });
  const sent = () => update.mock.calls.at(-1)![0];
  return { save, sent, update };
}

describe("personCell", () => {
  it("reads the row's link and shows its label", () => {
    expect(OWNER.link(linkedRow)).toEqual({ personId: 7, personName: "Jane Doe" });
    expect(OWNER.label(linkedRow)).toBe("Jane Doe");
    expect(
      OWNER.label({ ...linkedRow, OwnerPersonId: null, OwnerPersonName: null, Owner: "Bob" }),
    ).toBe("Bob");
  });
});

describe("personCellSaver: the four list cell rules", () => {
  it("editing another cell keeps the link untouched", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "title", "Vendor very late");
    expect(sent()).toMatchObject({ title: "Vendor very late", owner: "", ownerPersonId: "7" });
    expect(kept(sent())).toEqual({ personId: 7, text: null });
  });

  it("sending the shown name back keeps the link", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "Jane Doe");
    expect(sent()).toMatchObject({ owner: "", ownerPersonId: "7" });
    expect(kept(sent())).toEqual({ personId: 7, text: null });
  });

  it("typing a different name replaces the link with that name", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "Contractor");
    expect(sent()).toMatchObject({ owner: "Contractor", ownerPersonId: "" });
    expect(kept(sent())).toEqual({ personId: null, text: "Contractor" });
  });

  it("clearing the cell clears both", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "");
    expect(sent()).toMatchObject({ owner: "", ownerPersonId: "" });
    expect(kept(sent())).toEqual({ personId: null, text: null });
  });

  it("a row with a typed name keeps working as before", async () => {
    const { save, sent } = saver();
    const typedRow = { ...linkedRow, OwnerPersonId: null, OwnerPersonName: null, Owner: "Bob" };
    await save(typedRow, "title", "Renamed");
    expect(kept(sent())).toEqual({ personId: null, text: "Bob" });
    await save(typedRow, "owner", "Rob");
    expect(kept(sent())).toEqual({ personId: null, text: "Rob" });
  });

  it("undo of a typed name puts the person back, and redo types it again", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "Contractor");
    const typed = { ...linkedRow, Owner: "Contractor", OwnerPersonId: null, OwnerPersonName: null };
    await save(typed, "owner", "Jane Doe");
    expect(kept(sent())).toEqual({ personId: 7, text: null });
    await save({ ...linkedRow, RowVer: 3 }, "owner", "Contractor");
    expect(kept(sent())).toEqual({ personId: null, text: "Contractor" });
  });

  it("undo of a cleared cell puts the person back", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "");
    const cleared = { ...linkedRow, OwnerPersonId: null, OwnerPersonName: null };
    await save(cleared, "owner", "Jane Doe");
    expect(kept(sent())).toEqual({ personId: 7, text: null });
  });

  it("another row's person is never taken for a name typed here", async () => {
    const { save, sent } = saver();
    await save(linkedRow, "owner", "Contractor");
    const other = { ...linkedRow, Id: 4, OwnerPersonId: null, OwnerPersonName: null, Owner: "Bob" };
    await save(other, "owner", "Jane Doe");
    expect(kept(sent())).toEqual({ personId: null, text: "Jane Doe" });
  });

  it("passes the action's answer through", async () => {
    const update = vi.fn(() =>
      Promise.resolve({
        ok: false as const,
        error: { code: "CONFLICT" as const, message: "Stale" },
      }),
    );
    const save = personCellSaver(formValues, update, { rowId: (row) => row.Id, cells: [OWNER] });
    expect(await save(linkedRow, "owner", "Contractor")).toEqual({
      ok: false,
      error: { code: "CONFLICT", message: "Stale" },
    });
  });
});

describe("namesakes and picked people", () => {
  const person = (personId: number, displayName: string, roleTitle: string | null = null) => ({
    personId,
    displayName,
    isActive: true,
    roleTitle,
  });

  it("tells people of one name apart by their details, else by number", () => {
    expect(
      pickerChoices([person(1, "Ann Lee", "Analyst"), person(2, "ann lee", "Tester")], null).map(
        (c) => c.label,
      ),
    ).toEqual(["Ann Lee — Analyst", "ann lee — Tester"]);
    expect(pickerChoices([person(1, "Bo"), person(2, "Bo")], null).map((c) => c.label)).toEqual([
      "Bo (1)",
      "Bo (2)",
    ]);
  });

  it("sends a picked person by id alone on a new entry", () => {
    const cell = { field: "owner", personField: "ownerPersonId" };
    expect(pickedPeople({ owner: "Bo", ownerPersonId: "2" }, cell)).toEqual({
      owner: "",
      ownerPersonId: "2",
    });
    expect(pickedPeople({ owner: "Bo", ownerPersonId: "" }, cell).owner).toBe("Bo");
  });
});
