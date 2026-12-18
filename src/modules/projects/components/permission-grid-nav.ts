import {
  OVERRIDABLE_MODULES,
  OVERRIDE_VERBS,
  type OverridableModule,
  type OverrideVerb,
} from "@/lib/auth/rbac";

/**
 * The places of the permissions grid (ADR-0099) and how the keys move between them. A place is a
 * text id, written on its element, so one handler serves every press in the grid.
 */
export type Place =
  | { kind: "column"; verb: OverrideVerb }
  | { kind: "group"; group: string }
  | { kind: "section"; module: OverridableModule }
  | { kind: "cell"; module: OverridableModule; verb: OverrideVerb };

export function placeId(place: Place): string {
  switch (place.kind) {
    case "column":
      return `column:${place.verb}`;
    case "group":
      return `group:${place.group}`;
    case "section":
      return `section:${place.module}`;
    case "cell":
      return `cell:${place.module}:${place.verb}`;
  }
}

const isVerb = (text: string | undefined): text is OverrideVerb =>
  (OVERRIDE_VERBS as readonly (string | undefined)[]).includes(text);
const isModule = (text: string | undefined): text is OverridableModule =>
  (OVERRIDABLE_MODULES as readonly (string | undefined)[]).includes(text);

export function placeFrom(id: string | null | undefined): Place | null {
  const [kind, first, second] = (id ?? "").split(":");
  if (kind === "column" && isVerb(first)) return { kind, verb: first };
  if (kind === "group" && first) return { kind, group: first };
  if (kind === "section" && isModule(first)) return { kind, module: first };
  if (kind === "cell" && isModule(first) && isVerb(second)) {
    return { kind, module: first, verb: second };
  }
  return null;
}

/** A row's places: column 0 is its name, then View, Add, Edit and Delete. */
export type NavRow = readonly { id: string; column: number }[];

/** The headings' row, then each group's name and its sections. */
export function navRows(
  groups: readonly { key: string; modules: readonly OverridableModule[] }[],
): NavRow[] {
  const verbs = (place: (verb: OverrideVerb) => Place) =>
    OVERRIDE_VERBS.map((verb, i) => ({ id: placeId(place(verb)), column: i + 1 }));
  return [
    verbs((verb) => ({ kind: "column", verb })),
    ...groups.flatMap((group) => [
      [{ id: placeId({ kind: "group", group: group.key }), column: 0 }],
      ...group.modules.map((module) => [
        { id: placeId({ kind: "section", module }), column: 0 },
        ...verbs((verb) => ({ kind: "cell", module, verb })),
      ]),
    ]),
  ];
}

/**
 * Where a key leads from a place, or null for a key that does not move. Up and down keep to
 * `column`, the one last chosen sideways, past the rows that have only a name.
 */
export function nextPlace(
  rows: readonly NavRow[],
  from: string,
  key: { name: string; ctrl: boolean },
  column: number,
): { id: string; column: number } | null {
  const row = rows.findIndex((places) => places.some((place) => place.id === from));
  if (row < 0) return null;
  const places = rows[row]!;
  const at = places.findIndex((place) => place.id === from);
  const inRow = (index: number) => places[Math.min(Math.max(index, 0), places.length - 1)]!;
  const inColumn = (index: number) => {
    const target = rows[Math.min(Math.max(index, 0), rows.length - 1)]!;
    const place = target.findLast((candidate) => candidate.column <= column) ?? target[0]!;
    return { id: place.id, column };
  };
  switch (key.name) {
    case "ArrowLeft":
      return inRow(at - 1);
    case "ArrowRight":
      return inRow(at + 1);
    case "ArrowUp":
      return inColumn(row - 1);
    case "ArrowDown":
      return inColumn(row + 1);
    case "Home":
      return key.ctrl ? inColumn(0) : inRow(0);
    case "End":
      return key.ctrl ? inColumn(rows.length - 1) : inRow(places.length - 1);
    default:
      return null;
  }
}
