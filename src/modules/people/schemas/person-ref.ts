import { z } from "zod";
import {
  formCellSaver,
  type DatasheetConfig,
  type FormValues,
} from "@/components/ui/data-view/datasheet";
import type { ActionResult } from "@/lib/action";

/**
 * Who a record is assigned to: a person from the directory, or a name typed in for someone the
 * directory does not hold. Never both. The table holds the same rule as a CHECK, so this is where
 * the form's two hidden fields are reduced to the one the row may carry.
 */
export interface PersonRef {
  personId: number | null;
  text: string | null;
}

/** A form's person id: "" or nothing means nobody was picked. */
export const optionalPersonId = z
  .union([z.literal(""), z.coerce.number().int().positive()])
  .nullish()
  .transform((value) => (value === "" || value == null ? null : value));

const cleanText = (text: string | null | undefined): string | null => {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
};

/**
 * The one the row keeps. The picker only ever fills one of the two; a list cell edit sends the
 * row's link with the name just typed over it, so a typed name wins and the link goes with it.
 */
export function personRef(
  personId: number | null | undefined,
  text: string | null | undefined,
): PersonRef {
  const typed = cleanText(text);
  if (typed !== null) return { personId: null, text: typed };
  return { personId: personId != null && personId > 0 ? personId : null, text: null };
}

/**
 * A record's pair as a list row's form values: the link, and the typed name only when there is no
 * link, so editing another cell keeps the person and typing a name in this one replaces them.
 */
export function personFormValues(
  personId: number | null | undefined,
  text: string | null | undefined,
): { personId: string; text: string } {
  return personId ? { personId: String(personId), text: "" } : { personId: "", text: text ?? "" };
}

/**
 * The name a record shows for its person: the linked person's, else the name typed in. A person
 * who has since left keeps their name, since the record still reads it. Plain text, never HTML.
 */
export function personLabel(
  personName: string | null | undefined,
  text: string | null | undefined,
): string | null {
  return cleanText(personName) ?? cleanText(text);
}

/** A record's link to the directory, with the linked person's name as the read procs return it. */
export interface PersonLink {
  personId: number | null | undefined;
  personName: string | null | undefined;
}

/**
 * What a list cell that shows a person sends for the pair. The cell shows the linked person's
 * name, so that name coming back keeps the link; any other name replaces it, and an empty cell
 * clears both.
 */
export function personCellValues(
  link: PersonLink,
  typed: string,
): { personId: string; text: string } {
  const text = cleanText(typed);
  if (text === null) return { personId: "", text: "" };
  const linked = link.personId ? cleanText(link.personName) : null;
  return linked !== null && text === linked
    ? { personId: String(link.personId), text: "" }
    : { personId: "", text: typed };
}

/** A list column that shows and edits a person: its two form fields and how a row reads them. */
export interface PersonCell<Row> {
  /** The form field the cell edits: the typed name. */
  field: string;
  /** The form field of the link beside it. */
  personField: string;
  link: (row: Row) => PersonLink;
  /** What the row shows (personLabel). */
  label: (row: Row) => string | null;
}

export function personCell<Row>(spec: {
  field: string;
  personField: string;
  personId: (row: Row) => number | null | undefined;
  personName: (row: Row) => string | null | undefined;
  text: (row: Row) => string | null | undefined;
}): PersonCell<Row> {
  return {
    field: spec.field,
    personField: spec.personField,
    link: (row) => ({ personId: spec.personId(row), personName: spec.personName(row) }),
    label: (row) => personLabel(spec.personName(row), spec.text(row)),
  };
}

/**
 * A new-entry row's values for the create action: a picked person goes by id alone, so the name
 * shown beside it does not read as a name typed over them.
 */
export function pickedPeople<V extends Record<string, string>>(
  values: V,
  ...cells: readonly { field: string; personField: string }[]
): V {
  const sent: Record<string, string> = { ...values };
  for (const cell of cells) if (sent[cell.personField]) sent[cell.field] = "";
  return sent as V;
}

/**
 * The datasheet saver of a list with person cells. Another cell's edit sends the row's link
 * untouched (personFormValues); a person cell's edit sends personCellValues. Undo writes back the
 * name a cell showed, so the saver remembers each row's link and a name that matches it puts the
 * person back rather than typing their name in.
 */
export function personCellSaver<Row, Result>(
  toFormValues: (row: Row) => FormValues,
  update: (input: FormValues) => Promise<ActionResult<Result>>,
  people: { rowId: (row: Row) => string | number; cells: readonly PersonCell<Row>[] },
): DatasheetConfig<Row>["saveCell"] {
  const save = formCellSaver(toFormValues, update);
  const shown = new Map<string, PersonLink>();
  return (row, field, value, extra) => {
    const cell = people.cells.find((candidate) => candidate.field === field);
    if (!cell) return save(row, field, value);
    const key = `${people.rowId(row)}:${field}`;
    const link = cell.link(row);
    if (link.personId) shown.set(key, link);
    const picked = extra?.[cell.personField];
    const pair = picked
      ? { personId: picked, text: "" }
      : extra
        ? { personId: "", text: value }
        : personCellValues(link.personId ? link : (shown.get(key) ?? link), value);
    const withLink = (current: Row) => ({
      ...toFormValues(current),
      [cell.personField]: pair.personId,
    });
    return formCellSaver(withLink, update)(row, field, pair.text);
  };
}

export interface PersonOption {
  personId: number;
  displayName: string;
  isActive: boolean;
  roleTitle?: string | null;
  department?: string | null;
  email?: string | null;
}

/** What tells each of several people of one name apart: their details, else a number. */
function namesakeLabels(people: readonly PersonOption[]): Map<number, string> {
  const byName = new Map<string, PersonOption[]>();
  for (const person of people) {
    const key = person.displayName.trim().toLocaleLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), person]);
  }
  const labels = new Map<number, string>();
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const details = group.map((p) =>
      [p.roleTitle, p.department, p.email].filter(Boolean).join(", "),
    );
    group.forEach((person, i) => {
      const unique =
        details[i] !== "" && details.indexOf(details[i]) === details.lastIndexOf(details[i]);
      labels.set(
        person.personId,
        unique ? `${person.displayName} — ${details[i]}` : `${person.displayName} (${i + 1})`,
      );
    });
  }
  return labels;
}

/**
 * The picker's choices: active people by name, plus a person already on the record even when they
 * have since left, so opening an old record does not lose its owner.
 */
export function pickerChoices(
  people: readonly PersonOption[],
  keep: number | null | undefined,
): { value: string; label: string; name: string }[] {
  const offered = people
    .filter((person) => person.isActive || person.personId === keep)
    .sort(
      (a, b) =>
        a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }) ||
        a.personId - b.personId,
    );
  const labels = namesakeLabels(offered);
  return offered.map((person) => ({
    value: String(person.personId),
    label: labels.get(person.personId) ?? person.displayName,
    name: person.displayName,
  }));
}
