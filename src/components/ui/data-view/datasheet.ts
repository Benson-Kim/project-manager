import type { AddNew } from "../form/adding-combobox";
import type { ReactNode } from "react";
import type { ActionResult } from "@/lib/action";
import {
  ID_BOUND_LISTS,
  listChoices,
  type ListChoice,
  type LookupListKey,
  type LookupLists,
} from "@/lib/lookup-lists";
import { notifySaved } from "@/lib/cross-window";
import { datasheet } from "@/lib/messages/common";
import { createSerialQueue, type SerialQueue } from "@/lib/serial-queue";
import { isEmptyRichText } from "@/lib/rich-text/schema";

/**
 * Datasheet mode of the DataView: in list
 * view, editable cells are inputs (Access-style), a persistent "new entry" row
 * sits under the data, and list-bound columns get a header caret that opens
 * the dropdown-list editor . Pure, DOM-free helpers live here so
 * Vitest covers them ; the components only render.
 */

export type CellKind = "text" | "number" | "date" | "select" | "rich";

/**
 * A rich-text cell's formatted view as the server rendered it (RichTextView,
 * ADR-0025), with the HTML it was rendered from: after a save, until the
 * refresh brings a new view, the cell can tell the view is stale.
 */
export interface RichCellView {
  html: string | null;
  node: ReactNode;
}

/**
 * How a column edits. A cell edits ONE field of the module's form schema, as a
 * string — exactly what the record sheet's FormData sends — so the datasheet
 * and the sheet share the same Server Action and validation.
 */
/** What a module's own cell control is handed (CellEditor.control). */
export interface CellControlSlot {
  value: string;
  /** The fields sent beside the value (CellEditor.extra), as they stand. */
  extra: Record<string, string>;
  label: string;
  placeholder?: string;
  invalid: boolean;
  pending: boolean;
  /** Saves a data cell; on the new-entry row fills the draft, and `by` "enter" adds it. */
  onCommit: (value: string, extra: Record<string, string>, by: "pick" | "enter" | "leave") => void;
  onEscape: () => void;
}

export interface CellEditor<Row> {
  kind: CellKind;
  /** Form fields the cell sends beside its own, as the row holds them (a person's link). */
  extra?: (row: Row) => Record<string, string>;
  /** A module's own control in place of the kind's (a person picker). */
  control?: (slot: CellControlSlot) => ReactNode;
  /** The form field name (key of the module's form schema). */
  field: string;
  /** The row's value as the input's string: dates "YYYY-MM-DD", ids as digits, "" when empty. */
  value: (row: Row) => string;
  /** Ghost text of the new-entry row: "[New project name…]"). */
  placeholder: string;
  /** Managed list behind a select: its options, and the header caret that edits it. */
  list?: LookupListKey;
  /**
   * A list of the module's own behind a select (`choices`), when the viewer may
   * edit it: "Edit list…" at the end of the select and the header caret call this.
   */
  editList?: () => void;
  /** Label of the row's current value, for id-bound lists whose option was retired. */
  currentLabel?: (row: Row) => string | null;
  /** Fixed choices for a select that isn't a managed list (e.g. a project picker). */
  choices?: readonly ListChoice[];
  /** Ends a select with "Add a …", which opens a dialog and puts what it saves in the cell. */
  addNew?: AddNew;
  /** Whether the select offers an empty choice ("None"). Defaults to true. */
  clearable?: boolean;
  /** What the empty choice of a clearable select reads in data rows; "None" by default. */
  emptyLabel?: string;
  /** The new-entry row's starting value (e.g. the filtered project); "" by default. */
  initial?: string;
  maxLength?: number;
  /**
   * Memo text (longer than 255 characters, Access MEMO): Shift+Enter starts a
   * new line. Other text cells stay on one line: a pasted line break becomes a space.
   */
  multiline?: boolean;
  /** An amount typed as text: the decimal keypad, right-aligned like Access's numbers. */
  numeric?: boolean;
  /** Ghost text of a row's empty cell: a value the app works out when none is typed. */
  ghost?: (row: Row) => string | undefined;
  min?: number;
  max?: number;
  /** Whether this row's cell can be edited (e.g. not a parent's rolled-up date); every row by default. */
  editable?: (row: Row) => boolean;
  /** What a rich-text cell shows until it is opened: the formatted text. */
  display?: (row: Row) => ReactNode;
  /** Marks this row's cell as still needing a value, highlighted like a failed save. */
  invalid?: (row: Row) => boolean;
}

export interface DatasheetConfig<Row> {
  /** Whether the viewer may edit this row — from the row's ActorAccess (ADR-0023). */
  canEditRow: (row: Row) => boolean;
  /**
   * Saves one cell: the module sends the row's form values with `field`
   * replaced to its update action. The returned record (new RowVer) is merged
   * into the row so the next edit doesn't conflict before the page refreshes.
   */
  saveCell: (
    row: Row,
    field: string,
    value: string,
    extra?: Record<string, string>,
  ) => Promise<ActionResult<Partial<Row>>>;
  /** The new-entry row; omitted when the viewer can't create here. */
  addRow?: {
    add: (values: Record<string, string>) => Promise<ActionResult<unknown>>;
    /** How Undo takes a new row back (ADR-0063); without it a new row is not a step. */
    undo?: AddUndo;
  };
}

/** A new row's id, and the module's delete action that takes it back. */
export interface AddUndo {
  id: (created: object) => string | number;
  remove: (created: object) => Promise<ActionResult<unknown>>;
}

/** The AddUndo for a module whose create action returns `Created`. */
export function addUndo<Created extends object>(
  id: (created: Created) => string | number,
  remove: (created: Created) => Promise<ActionResult<unknown>>,
): AddUndo {
  return {
    id: (created) => id(created as Created),
    remove: (created) => remove(created as Created),
  };
}

/** A row's optimistic-concurrency version, when the module carries one. */
export function rowVersion(row: unknown): number | null {
  const { RowVer, rowVer } = (row ?? {}) as { RowVer?: unknown; rowVer?: unknown };
  const value = RowVer ?? rowVer;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The saved rows a freshly served page has not caught up with. A refresh fired by one save can
 * answer after the next save has already been written, so dropping every saved row on any new
 * page would put the value from before that save back on the screen. A row is kept until the
 * server sends it at the version its save returned, or later.
 */
export function rowsStillAhead<Row>(
  saved: ReadonlyMap<string | number, Row>,
  rows: Row[],
  getRowId: (row: Row) => string | number,
): Map<string | number, Row> {
  const ahead = new Map<string | number, Row>();
  if (!saved.size) return ahead;
  for (const row of rows) {
    const id = getRowId(row);
    const mine = saved.get(id);
    if (!mine) continue;
    const served = rowVersion(row);
    const written = rowVersion(mine);
    if (served !== null && written !== null && served < written) ahead.set(id, mine);
  }
  return ahead;
}

/** A save that did not happen: refused as a conflict, one to try again, or a value not accepted. */
export type CellRefusal = "conflict" | "keep" | null;

/** Whether a refused save leaves the typed text in its cell, and why. */
export function refusalOutcome(error: { code?: string }): CellRefusal {
  if (error.code === "CONFLICT") return "conflict";
  const passing = ["UNAUTHENTICATED", "INTERNAL", "RATE_LIMITED"];
  return passing.includes(error.code ?? "") ? "keep" : null;
}

/**
 * Runs a row's cell saves one at a time, each from the row the save before it returned. An edit
 * made while the row's last save is still on its way would otherwise send the old RowVer and be
 * refused as a conflict with that save. Once a row's saves are done it is forgotten, so a later
 * edit starts from the row the page shows. `write` returns the saved row, or why there is none.
 * After a conflict, or a failure worth trying again, the saves already waiting on the row are not
 * sent and get the same answer; one asked for later is sent.
 */
export function rowSaveQueue<Row>() {
  interface Turn {
    serial: SerialQueue;
    pending: number;
    latest: Row | null;
    halts: number;
    halt: "conflict" | "keep";
  }
  const turns = new Map<string | number, Turn>();
  return (
    id: string | number,
    row: Row,
    write: (row: Row) => Promise<Row | CellRefusal>,
  ): Promise<boolean | "conflict" | "keep"> => {
    const turn: Turn = turns.get(id) ?? {
      serial: createSerialQueue(),
      pending: 0,
      latest: null,
      halts: 0,
      halt: "keep",
    };
    turns.set(id, turn);
    turn.pending++;
    const halts = turn.halts;
    return turn.serial
      .run(async () => {
        if (turn.halts !== halts) return turn.halt;
        const written = await write(turn.latest ?? row);
        if (written === null) return false;
        if (written === "conflict" || written === "keep") {
          turn.halts++;
          turn.halt = written as CellRefusal & string;
          return turn.halt;
        }
        turn.latest = written;
        return true;
      })
      .finally(() => {
        if (--turn.pending === 0) turns.delete(id);
      });
  };
}

/** One cell's save through its row's queue, answered as the cell reads it. */
export async function queuedCellSave<Row>(
  queue: ReturnType<typeof rowSaveQueue<Row>>,
  id: string | number,
  row: Row,
  write: (row: Row) => Promise<Row | CellRefusal>,
): Promise<CellSaveResult> {
  let version: number | null = null;
  const outcome = await queue(id, row, async (latest) => {
    const written = await write(latest);
    if (written !== null && written !== "conflict" && written !== "keep") {
      version = rowVersion(written);
    }
    return written;
  });
  return outcome === true ? { version } : outcome;
}

/**
 * The saves of one cell under way. Text left while one is in flight is sent after it, and only the
 * last save settles the cell.
 */
export function cellSends() {
  let last: { value: string } | null = null;
  return {
    /** Whether leaving with `next` needs a save of its own behind the one in flight. */
    follows: (kind: CellKind, next: string): boolean =>
      last !== null && isCellChanged(kind, last.value, next),
    busy: (): boolean => last !== null,
    /** Marks a save as sent; the answer says whether it is still the last one. */
    start(value: string): () => boolean {
      const mine = { value };
      last = mine;
      return () => {
        if (last !== mine) return false;
        last = null;
        return true;
      };
    },
  };
}

/**
 * A cell save's answer: the row version it left, false when the value was not accepted, or why
 * the typed text stays in the cell.
 */
export type CellSaveResult = { version: number | null } | false | "conflict" | "keep";

/** Form values as the record sheet's FormData would send them. */
export type FormValues = Record<string, string | string[]>;

/** A row value as a form string: "" for null, digits for numbers. */
export function formText(value: string | number | null | undefined): string {
  return value == null ? "" : String(value);
}

/**
 * The saveCell every module uses: the row's current form values with one field
 * replaced, sent to the module's update Server Action — the same schema,
 * permission, proc and audit as saving the record sheet. The returned record
 * carries the new RowVer.
 */
export function formCellSaver<Row, Result>(
  toFormValues: (row: Row) => FormValues,
  update: (input: FormValues) => Promise<ActionResult<Result>>,
): DatasheetConfig<Row>["saveCell"] {
  return async (row, field, value) => {
    const result = await update({ ...toFormValues(row), [field]: value });
    if (result.ok) notifySaved();
    return result.ok ? { ok: true, data: result.data as Partial<Row> } : result;
  };
}

/**
 * Key events that belong to a form control, not to the list's row navigation:
 * inputs, buttons, links, and text being written in a rich-text editor. Enter on a link follows
 * the link; it must not also open the row the link sits in.
 */
export function isEditableTarget(
  target: { tagName?: string; isContentEditable?: boolean } | null | undefined,
): boolean {
  if (target?.isContentEditable) return true;
  const tag = target?.tagName?.toUpperCase();
  return (
    tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "A"
  );
}

/** The choices a select cell offers, keeping the row's current value visible when it left the list. */
export function cellChoices<Row>(
  editor: CellEditor<Row>,
  lists: LookupLists,
  current?: { value: string; label: string | null },
): ListChoice[] {
  if (editor.list) {
    return listChoices(lists[editor.list], ID_BOUND_LISTS.includes(editor.list), current);
  }
  const choices = [...(editor.choices ?? [])];
  if (current?.value && !choices.some((choice) => choice.value === current.value)) {
    choices.push({ value: current.value, label: current.label ?? current.value });
  }
  return choices;
}

/** What a single-line text cell keeps of typed or pasted text: line breaks become spaces. */
export function singleLine(value: string): string {
  return value.replace(/\r?\n/g, " ");
}

/**
 * Whether a cell's text stays on one line when shown or printed: a YYYY-MM-DD date (with or
 * without a time), or a short value with no letters, such as a phone number, amount or code.
 * Wrapping would split it at a "-" or space.
 */
export function keepsOnOneLine(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return /^\d{4}-\d{2}-\d{2}/.test(text) || /^[^\p{L}\n]{1,24}$/u.test(text);
}

/** Whether a committed value differs from the row's (text compares trimmed, like the form schemas). */
export function isCellChanged(kind: CellKind, original: string, next: string): boolean {
  return kind === "text" ? original.trim() !== next.trim() : original !== next;
}

/** What closing an edited cell does with what was typed. */
export type EditOutcome = "unchanged" | "stale" | "save";

/**
 * `base` is the value the edit started from and `served` the row's value now. They differ when
 * someone else, or another window, saved the field meanwhile: the typed text must not replace
 * theirs.
 */
export function settleEdit(
  kind: CellKind,
  base: string,
  typed: string,
  served: string,
): EditOutcome {
  if (!isCellChanged(kind, base, typed) || !isCellChanged(kind, served, typed)) return "unchanged";
  return isCellChanged(kind, base, served) ? "stale" : "save";
}

/** What a cell's last save sent, what was stored before it, and the row version it left. */
export interface OwnSave {
  sent: string;
  before: string;
  version: number | null;
}

/**
 * While the row is at the version the cell's own save left, nobody else has written it: the next
 * edit starts from what that save stored, which until the page is read back is what was sent.
 */
export function currentEdit(
  base: string,
  served: string,
  version: number | null,
  own: OwnSave | null,
): { base: string; served: string } {
  if (!own || own.version === null || own.version !== version) return { base, served };
  const stored = served === own.before ? own.sent : served;
  return { base: stored, served: stored };
}

/** A fresh new-entry draft for the editable columns, keyed by form field (starting values or ""). */
export function emptyDraft<Row>(editors: readonly CellEditor<Row>[]): Record<string, string> {
  return Object.fromEntries(editors.map((editor) => [editor.field, editor.initial ?? ""]));
}

/**
 * Whether the new-entry row holds anything worth committing: a value typed
 * beyond the fresh draft (`base`) — a preset project alone is not an entry.
 */
export function hasDraft(
  draft: Record<string, string>,
  base: Record<string, string> = {},
): boolean {
  return Object.entries(draft).some(
    ([field, value]) => value.trim() !== "" && value !== (base[field] ?? ""),
  );
}

/** A rich editor's HTML as a draft value: "" when it shows nothing. */
export function typedRichText(html: string): string {
  return isEmptyRichText(html) ? "" : html;
}

/** The fields an action rejected, from ActionResult.error.fieldErrors keys. */
export function invalidFields(fieldErrors: Record<string, string[]> | undefined): Set<string> {
  return new Set(Object.keys(fieldErrors ?? {}));
}

/**
 * What a failed save says in the toast: the first field's own message (e.g. "Due
 * date can't be before start date."), since a cell edit has no field to show it
 * under; a rejected value names its column, since no field is highlighted to
 * point at; otherwise the action's own message.
 */
export function failureMessage(
  error: { code?: string; message: string; fieldErrors?: Record<string, string[]> },
  column?: string,
): string {
  const first = Object.values(error.fieldErrors ?? {}).find((list) => list.length > 0);
  if (first) return first[0];
  if (column && error.code === "VALIDATION") return datasheet.notSaved(column);
  return error.message;
}

/**
 * Rich text as one line of plain text: what a rich cell shows while its
 * formatted view is stale, and what screen readers hear for it. React escapes
 * it as text, so leftover markup can never become HTML.
 */
export function previewText(html: string | null | undefined): string {
  return (html ?? "")
    .replace(/<(?:br|\/p|\/h[2-4]|\/li|\/td|\/th|\/tr|\/blockquote)\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** A rich field as its server-rendered view, or as plain text while that view is stale after a save. */
export function richContent(view: RichCellView, html: string | null | undefined): ReactNode {
  return view.html === (html ?? null) ? view.node : previewText(html);
}

/** Where a rich cell's editor panel sits: under the cell, or over it when there's no room below. */
export interface PanelPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const PANEL_MARGIN = 16;
const PANEL_MIN_WIDTH = 560;
const PANEL_MIN_BELOW = 320;

export function panelPosition(
  cell: { left: number; top: number; bottom: number; width: number },
  viewport: { width: number; height: number },
  { minWidth = PANEL_MIN_WIDTH, minBelow = PANEL_MIN_BELOW } = {},
): PanelPosition {
  const width = Math.min(Math.max(cell.width, minWidth), viewport.width - 2 * PANEL_MARGIN);
  const left = Math.min(Math.max(cell.left, PANEL_MARGIN), viewport.width - PANEL_MARGIN - width);
  const below = viewport.height - cell.bottom - PANEL_MARGIN;
  const above = cell.top - PANEL_MARGIN;
  if (below >= minBelow || below >= above) {
    const top = Math.max(cell.bottom + 4, PANEL_MARGIN);
    return { left, width, top, maxHeight: viewport.height - PANEL_MARGIN - top };
  }
  const bottom = Math.max(viewport.height - cell.top + 4, PANEL_MARGIN);
  return { left, width, bottom, maxHeight: viewport.height - PANEL_MARGIN - bottom };
}

/**
 * Row height until the user drags a row edge: --row-h-min on a computer (globals.css, ADR-0096).
 * The table itself uses the variable, so touch screens get their taller row.
 */
export const DEFAULT_ROW_HEIGHT = 36;

/** The table's --row-h: the height the user set, else the app's. */
export const rowHeightVar = (height?: number): string =>
  height === undefined ? "var(--row-h-min)" : `${height}px`;

const CELL_LINES = 4;
const CELL_LINE_PX = 20;
const CELL_PADDING_PX = 8;

/** The lines a list cell shows at rest: four, or as many as a dragged row holds. */
export const rowLines = (height?: number): number =>
  height === undefined
    ? CELL_LINES
    : Math.max(CELL_LINES, Math.floor((height - CELL_PADDING_PX) / CELL_LINE_PX));

/** Whether a box hides part of its content; a pixel of rounding does not count. */
export const isClipped = (contentHeight: number, boxHeight: number): boolean =>
  contentHeight - boxHeight > 1;

/** A box cut at the line limit, open while it is being used, when it failed and on paper. */
export const CELL_CLAMP =
  "max-h-[calc(var(--cell-lines,4)*1lh+2*var(--cell-pad,0px))] overflow-hidden " +
  "focus:max-h-none focus-within:max-h-none data-open:max-h-none aria-invalid:max-h-none print:max-h-none";

/** Rich text in a cell wraps as plain text does; a picture is kept small. */
export const RICH_TEXT_BODY =
  "block w-full min-w-0 wrap-anywhere [&_img]:max-h-[min(8rem,calc(var(--cell-lines,4)*1lh))] " +
  "print:[&_img]:max-h-none";

/** Minimum width per kind so cells stay readable. */
export const CELL_WIDTH: Record<CellKind, string> = {
  text: "min-w-56",
  number: "min-w-28",
  date: "min-w-40",
  select: "min-w-44",
  rich: "min-w-72",
};

/** The width class a cell takes: an amount typed as text is as narrow as a number. */
export function cellWidthKind(editor: Pick<CellEditor<unknown>, "kind" | "numeric">): CellKind {
  return editor.numeric ? "number" : editor.kind;
}

/** CELL_WIDTH in px: what a column's resize handle reports before the browser measures it. */
export const CELL_WIDTH_PX: Record<CellKind, number> = {
  text: 224,
  number: 112,
  date: 160,
  select: 176,
  rich: 288,
};
