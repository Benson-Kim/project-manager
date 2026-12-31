"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ActionResult } from "@/lib/action";
import { clampWidth, COLUMN_WIDTH_MIN, RESIZE_STEP } from "@/lib/list-layout";
import { optionColor, type ListChoice, type LookupListKey } from "@/lib/lookup-lists";
import { formatDate } from "@/lib/format";
import { datasheet, errors, feedback, lookupLists } from "@/lib/messages/common";
import { isSaveShortcut } from "@/components/shell/save-work";
import { ConfirmDialog } from "../confirm-dialog";
import { useFocusFirstInvalid } from "../form/use-focus-first-invalid";
import { useUnloadWarning } from "../form/use-unload-warning";
import { useHeldText } from "../form/held-text";
import { withAdded } from "../form/adding-combobox";
import { OwnEvents } from "../form/own-events";
import { useUnsavedChangesGuard } from "../form/use-unsaved-changes-guard";
import { EDIT_LIST, useLookupLists } from "../lookup-lists";
import { useToast } from "../toast";
import { TONES } from "../tones";
import {
  CELL_CLAMP,
  cellSends,
  CELL_WIDTH,
  CELL_WIDTH_PX,
  cellChoices,
  cellWidthKind,
  currentEdit,
  rowVersion,
  emptyDraft,
  hasDraft,
  invalidFields,
  isCellChanged,
  keepsOnOneLine,
  previewText,
  settleEdit,
  singleLine,
  type CellControlSlot,
  type CellEditor,
  type CellSaveResult,
  type OwnSave,
} from "./datasheet";
import { CLIP_MASK, ClipMark, useHeldOpen } from "./cell-clamp";
import { RichTextCell } from "./rich-text-cell";
import { SortArrows, sortLabel } from "./sort-arrows";
import { ariaSort, type HeaderSort } from "./sorting";
import { priorityClass, type DataViewColumn } from "./types";
import { useClipped } from "./use-clipped";

/**
 * The datasheet's cells (ADR-0023): Access-style inputs that fill the grid
 * cell, the persistent new-entry row, and the header (caret to the list
 * editor, drag to move, edge to resize). DataView owns saving, feedback,
 * refresh and the layout.
 */

/**
 * Grid borders and spacious cells for every list table.
 * Rows follow the user's row height: DataView sets --row-h on the table.
 */
export const cellClass =
  "h-(--row-h) border border-line px-2.5 py-1 align-middle print:h-auto print:px-3 print:py-2";

/**
 * A header cell, stuck to the top of the table's scroll box. `sticky` sits on
 * the cells rather than the `<thead>` because with border-collapse the borders
 * belong to the table and scroll away with it, leaving a stuck row without its
 * grid lines; the inset shadow redraws the two edges that costs. Every cell of
 * the row carries it — one that does not would scroll away alone.
 */
export const headerCellClass =
  "sticky top-0 z-20 border border-line bg-surface-raised " +
  "shadow-[inset_0_-1px_0_var(--line),inset_-1px_0_0_var(--line)] print:static print:shadow-none";
export const editableCellClass = "h-(--row-h) border border-line p-0 align-middle print:h-auto";

/**
 * Cells read as text until touched: hover tints them, focus turns them into a
 * white input. Text inherits the row's colour (a tinted row, migration 020).
 */
const controlLook =
  "w-full min-w-0 border-0 bg-transparent px-2.5 text-sm text-inherit " +
  "hover:bg-surface-sunken focus:bg-surface focus:text-ink placeholder:text-ink-muted " +
  "aria-invalid:bg-danger-soft disabled:opacity-60";
const controlClass = `h-(--row-h) ${controlLook}`;

/**
 * Text wraps and the box grows with it: at least the row height, one line centred in it.
 * Browsers without field-sizing scroll inside the cell instead.
 */
const textControlClass = `block min-h-(--row-h) resize-none leading-snug field-sizing-content wrap-anywhere ${controlLook}`;
const openPadding = "py-[min(0.875rem,calc((var(--row-h)_-_1lh)/2))]";
/** The bottom space is a border: padding would show the top of the line after the limit. */
const limitedClass =
  "[--cell-pad:min(0.875rem,calc((var(--row-h)_-_1lh)/2))] pt-(--cell-pad) pb-0 " +
  "border-b-(length:--cell-pad) border-transparent focus:overflow-auto data-open:overflow-auto " +
  `${CELL_CLAMP} ${CLIP_MASK}`;

/** A text cell's box; a data cell's is cut at the line limit until it is used. */
function TextBox({
  limited,
  className,
  onBlur,
  ...props
}: React.ComponentProps<"textarea"> & { limited: boolean }) {
  const [ref, clipped] = useClipped<HTMLTextAreaElement>(props.value, limited);
  const held = useHeldOpen();
  useLayoutEffect(() => {
    const box = ref.current;
    if (box && !held.open && document.activeElement !== box) box.scrollTop = 0;
  }, [ref, held.open]);
  if (!limited) {
    return (
      <textarea
        {...props}
        onBlur={onBlur}
        className={`${textControlClass} ${openPadding} ${className}`}
      />
    );
  }
  return (
    <div className="relative print:hidden">
      <textarea
        {...props}
        ref={ref}
        data-open={held.open || undefined}
        data-clipped={clipped || undefined}
        onFocus={held.onFocus}
        onBlur={(e) => {
          held.onBlur();
          onBlur?.(e);
        }}
        className={`${textControlClass} ${limitedClass} ${className}`}
      />
      {clipped ? (
        <ClipMark className="bottom-[min(0.875rem,calc((var(--row-h)_-_1lh)/2))] leading-snug" />
      ) : null}
    </div>
  );
}

interface CellControlProps<Row> {
  editor: CellEditor<Row>;
  value: string;
  label: string;
  /** Empty-choice text of a select; ghost text of an input. */
  placeholder?: string;
  invalid?: boolean;
  pending?: boolean;
  choices: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  onEnter: (value: string) => void;
  onEscape: () => void;
  onBlur?: (value: string) => void;
  /** Data cells save a select as soon as it changes; the new-entry row waits for Enter or ✓. */
  commitSelect?: boolean;
  /** Admins: a list-bound select ends with "Edit list…", which opens the list editor. */
  onEditList?: () => void;
  /** Rich text: the column header (names the editor) and what the closed cell shows. */
  header?: string;
  display?: React.ReactNode;
  /** Rich text: takes the editor's HTML and the HTML it opened with; true when it was kept. */
  onCommitRich?: (html: string, opened: string) => Promise<boolean>;
  /** Rich text: the edit was cancelled. */
  onDiscard?: () => void;
  /** A data cell's text is cut at the line limit; the new-entry row's is not. */
  limited?: boolean;
  /** For `editor.control`. */
  slot?: Pick<CellControlSlot, "extra" | "onCommit">;
}

/** What a control prints as: its plain value, with no box, chevron or placeholder. */
function PrintValue({
  text,
  nowrap,
  className,
}: {
  text: string;
  nowrap?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`hidden px-3 py-1.5 print:block ${nowrap || keepsOnOneLine(text) ? "whitespace-nowrap" : "wrap-break-word whitespace-pre-line"} ${className ?? ""}`}
    >
      {text}
    </span>
  );
}

function CellControl<Row>({
  editor,
  value,
  label,
  placeholder,
  invalid,
  pending,
  choices,
  onChange,
  onEnter,
  onEscape,
  onBlur,
  commitSelect,
  onEditList,
  header,
  display,
  onCommitRich,
  onDiscard,
  limited = false,
  slot,
}: CellControlProps<Row>) {
  const { lists } = useLookupLists();
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<readonly ListChoice[]>([]);
  const onKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) => {
    if (e.key === "Enter" && e.shiftKey && editor.multiline) return;
    if (e.key === "Enter" || isSaveShortcut(e.nativeEvent)) {
      e.preventDefault();
      onEnter(e.currentTarget.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onEscape();
    }
  };
  const aria = {
    "aria-label": label,
    "aria-invalid": invalid || undefined,
    "aria-busy": pending || undefined,
  };

  if (editor.control && slot) {
    return (
      <>
        <div className="print:hidden">
          {editor.control({
            ...slot,
            value,
            label,
            placeholder,
            invalid: invalid ?? false,
            pending: pending ?? false,
            onEscape,
          })}
        </div>
        <PrintValue text={value} />
      </>
    );
  }

  if (editor.kind === "rich") {
    return (
      <RichTextCell
        value={value}
        display={display ?? previewText(value)}
        label={label}
        header={header ?? label}
        placeholder={placeholder}
        invalid={invalid}
        pending={pending}
        live={!onCommitRich}
        limited={limited}
        onDiscard={onDiscard}
        onCommit={
          onCommitRich ??
          (async (html) => {
            onChange(html);
            return true;
          })
        }
      />
    );
  }

  if (editor.kind === "select") {
    // A coloured value tints its cell (migration 020).
    const tone = editor.list ? optionColor(lists[editor.list], value) : null;
    const offered = withAdded(choices, added);
    const toneClass = tone ? `${TONES[tone].fill} font-medium` : "";
    return (
      <>
        <select
          {...aria}
          value={value}
          onChange={(e) => {
            if (e.target.value === EDIT_LIST) {
              onEditList?.();
              return;
            }
            if (e.target.value === ADD_NEW) {
              setAdding(true);
              return;
            }
            onChange(e.target.value);
            if (commitSelect) onEnter(e.target.value);
          }}
          onKeyDown={onKeyDown}
          className={`${controlClass} cursor-pointer print:hidden ${toneClass}`}
        >
          {editor.clearable === false ? null : (
            <option value="">{placeholder ?? editor.emptyLabel ?? datasheet.noValue}</option>
          )}
          {offered.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
          {editor.addNew ? <option value={ADD_NEW}>{`+ ${editor.addNew.label}`}</option> : null}
          {onEditList ? <option value={EDIT_LIST}>{lookupLists.editInline}</option> : null}
        </select>
        <PrintValue
          text={offered.find((choice) => choice.value === value)?.label ?? ""}
          className={toneClass}
        />
        {adding && editor.addNew ? (
          <OwnEvents>
            {editor.addNew.dialog({
              name: "",
              onClose: () => setAdding(false),
              onCreated: (option) => {
                setAdded((all) => [...all, option]);
                setAdding(false);
                onChange(option.value);
                if (commitSelect) onEnter(option.value);
              },
            })}
          </OwnEvents>
        ) : null}
      </>
    );
  }

  if (editor.kind === "text") {
    return (
      <>
        <TextBox
          {...aria}
          limited={limited}
          rows={1}
          value={value}
          placeholder={placeholder}
          maxLength={editor.maxLength}
          inputMode={editor.numeric ? "decimal" : undefined}
          onChange={(e) => onChange(editor.multiline ? e.target.value : singleLine(e.target.value))}
          onKeyDown={onKeyDown}
          onBlur={onBlur ? (e) => onBlur(e.currentTarget.value) : undefined}
          className={`cursor-text print:hidden ${editor.numeric ? "text-right tabular-nums" : ""}`}
        />
        <PrintValue text={value} className={editor.numeric ? "text-right tabular-nums" : ""} />
      </>
    );
  }

  return (
    <>
      <input
        {...aria}
        type={editor.kind}
        value={value}
        placeholder={placeholder}
        maxLength={editor.maxLength}
        min={editor.min}
        max={editor.max}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur ? (e) => onBlur(e.currentTarget.value) : undefined}
        className={`${controlClass} cursor-text print:hidden`}
      />
      <PrintValue
        text={editor.kind === "date" ? formatDate(value) : value}
        nowrap={editor.kind === "date"}
      />
    </>
  );
}

/** The select choice that opens the dialog adding what is not listed yet. */
const ADD_NEW = "__add-new__";

/** An editable data cell: saves on Enter, on blur, or when a select changes; Esc restores. */
export function DatasheetCell<Row>({
  row,
  editor,
  label,
  header,
  onSave,
  onEditList,
}: {
  row: Row;
  editor: CellEditor<Row>;
  label: string;
  /** The column header (names a rich cell's editor). */
  header?: string;
  /**
   * Refused, the row's value comes back, except that after "conflict" or "keep" typed text stays
   * in the cell.
   */
  onSave: (value: string, extra?: Record<string, string>) => Promise<CellSaveResult>;
  onEditList?: () => void;
}) {
  const { lists } = useLookupLists();
  const original = editor.value(row);
  const [value, setValue] = useState(original);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const focusInvalid = useFocusFirstInvalid(boxRef);
  // The value an unsaved typed edit started from; null when the cell just shows the row.
  const [base, setBase] = useState<string | null>(null);
  // What was last refused, so leaving the cell again does not ask or say it twice.
  const refusedRef = useRef<string | null>(null);
  // A refreshed row replaces what the cell shows, unless that would drop typed text
  // (setState-during-render, not an effect).
  // null asks for the row's value to be shown again.
  const [prevOriginal, setPrevOriginal] = useState<string | null>(original);
  const [sends] = useState(cellSends);
  const [following, setFollowing] = useState(false);
  const [own, setOwn] = useState<OwnSave | null>(null);
  // Typed text whose save was refused is in the cell.
  const [refused, setRefused] = useState(false);
  if (prevOriginal !== original) {
    setPrevOriginal(original);
    if (base === null && !following) setValue(original);
    else if (base !== null && own && own.version === rowVersion(row)) setBase(original);
  }
  const { toast } = useToast();
  useUnloadWarning(base !== null && isCellChanged(editor.kind, base, value));
  useHeldText(refused && isCellChanged(editor.kind, original, value));

  const settle = (saved: boolean) => {
    setPending(false);
    setFailed(!saved);
  };

  const held = editor.extra?.(row) ?? {};
  // A control of the module keeps its own text; a failed save starts it again.
  const [attempt, setAttempt] = useState(0);
  const keepsTypedText = editor.kind !== "select" && editor.kind !== "rich" && !editor.control;

  const type = (next: string) => {
    if (keepsTypedText) setBase((current) => current ?? original);
    setValue(next);
  };

  const discard = () => {
    if (refusedRef.current !== null) setFailed(false);
    refusedRef.current = null;
    setRefused(false);
    setBase(null);
    setValue(original);
  };

  const refuseStale = (next: string) => {
    refusedRef.current = next;
    setRefused(true);
    setFailed(true);
    toast({ variant: "error", title: errors.CONFLICT });
  };

  const send = async (next: string, extra?: Record<string, string>): Promise<CellSaveResult> => {
    try {
      return await (extra ? onSave(next, extra) : onSave(next));
    } catch {
      return "keep";
    }
  };

  const commit = async (next: string, extra?: Record<string, string>) => {
    const behind = keepsTypedText && sends.follows(editor.kind, next);
    if ((pending || sends.busy()) && !behind) return;
    const relinked = Object.entries(extra ?? {}).some(([key, v]) => held[key] !== v);
    const edit = currentEdit(base ?? original, original, rowVersion(row), own);
    const startedFrom = edit.base;
    const outcome =
      relinked || behind ? "save" : settleEdit(editor.kind, startedFrom, next, edit.served);
    if (outcome === "unchanged") {
      if (base !== null) discard();
      return;
    }
    if (outcome === "stale") {
      refuseStale(next);
      return;
    }
    setPending(true);
    setBase(null);
    if (extra) setValue(next);
    if (behind) setFollowing(true);
    const isLast = sends.start(next);
    const result = await send(next, extra);
    if (!isLast()) return;
    setFollowing(false);
    if (behind) setPrevOriginal(null);
    const saved = typeof result === "object";
    settle(saved);
    refusedRef.current = null;
    setRefused(false);
    if (typeof result === "object") {
      setOwn({ sent: next, before: original, version: result.version });
      // Text typed while this was on its way now starts from what was just saved.
      setBase((current) => (current === null ? null : next));
      return;
    }
    if (result && keepsTypedText) {
      refusedRef.current = next;
      setRefused(true);
      setBase(startedFrom);
      setValue(next);
    } else {
      setBase(null);
      setValue(original);
      setPrevOriginal(null);
      setAttempt((n) => n + 1);
    }
    focusInvalid();
  };

  const leave = (next: string) => {
    if (next !== refusedRef.current) void commit(next);
  };

  // Rich text: the editor stays open with the text when the save fails.
  const commitRich = async (next: string, opened: string) => {
    if (pending) return false;
    const edit = currentEdit(opened, original, rowVersion(row), own);
    const outcome = settleEdit("rich", edit.base, next, edit.served);
    if (outcome === "unchanged") return true;
    if (outcome === "stale") {
      refuseStale(next);
      return false;
    }
    setPending(true);
    setValue(next);
    const result = await send(next);
    const saved = typeof result === "object";
    settle(saved);
    if (typeof result === "object") {
      setOwn({ sent: next, before: original, version: result.version });
    } else {
      setValue(original);
      focusInvalid();
    }
    return saved;
  };

  return (
    <div ref={boxRef} className="contents">
      <CellControl
        key={editor.control ? `${attempt}:${original}` : undefined}
        slot={{ extra: held, onCommit: (next, extra) => void commit(next, extra) }}
        editor={editor}
        value={value}
        label={label}
        header={header}
        invalid={failed || (editor.invalid?.(row) ?? false)}
        display={value === original ? editor.display?.(row) : previewText(value)}
        onCommitRich={commitRich}
        onDiscard={discard}
        pending={pending}
        choices={
          editor.kind === "select"
            ? cellChoices(editor, lists, {
                value: original,
                label: editor.currentLabel?.(row) ?? null,
              })
            : []
        }
        placeholder={editor.kind === "select" ? undefined : editor.ghost?.(row)}
        onChange={type}
        onEnter={(next) => void commit(next)}
        onBlur={leave}
        onEscape={discard}
        commitSelect
        onEditList={onEditList ?? editor.editList}
        limited
      />
    </div>
  );
}

/**
 * The persistent new-entry row under the data: ghost
 * placeholders in every editable column, ✓ / × in the last column, Enter in any
 * field adds the entry and clears the row for the next one. Until then the row is only a draft: it
 * says so beside ✓ / ×, which stay in view when the table scrolls sideways, and leaving the page asks.
 */
export function DatasheetAddRow<Row>({
  columns,
  hasSelectColumn,
  columnStyle,
  onAdd,
  onEditList,
}: {
  columns: DataViewColumn<Row>[];
  hasSelectColumn: boolean;
  /** A resized column's width (DataView's layout). */
  columnStyle: (column: DataViewColumn<Row>) => React.CSSProperties | undefined;
  onAdd: (values: Record<string, string>) => Promise<ActionResult<unknown>>;
  /** Admins: "Edit list…" in list-bound selects. */
  onEditList?: (list: LookupListKey, column: string) => void;
}) {
  const { lists } = useLookupLists();
  const editors = columns.flatMap((column) => (column.edit ? [column.edit] : []));
  const fresh = emptyDraft(editors);
  const [draft, setDraft] = useState(fresh);
  const [invalid, setInvalid] = useState<Set<string>>(() => new Set());
  const [pending, setPending] = useState(false);
  const rowRef = useRef<HTMLTableRowElement>(null);
  const focusInvalid = useFocusFirstInvalid(rowRef);
  // New starting values (e.g. another project filter) restart the draft
  // (setState-during-render, not an effect).
  const freshKey = JSON.stringify(fresh);
  const [prevFreshKey, setPrevFreshKey] = useState(freshKey);
  if (prevFreshKey !== freshKey) {
    setPrevFreshKey(freshKey);
    setDraft(fresh);
    setInvalid(new Set());
  }
  const filled = hasDraft(draft, fresh);
  useUnsavedChangesGuard(filled);
  const [leave, setLeave] = useState<{ resume?: () => void } | null>(null);
  useEffect(() => {
    if (!filled) return;
    const ask = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      setLeave((event as CustomEvent<{ resume?: () => void } | null>).detail ?? {});
    };
    window.addEventListener("before-navigate", ask);
    return () => window.removeEventListener("before-navigate", ask);
  }, [filled]);

  // Starts the module's own controls again on an emptied row.
  const [added, setAdded] = useState(0);
  const reset = () => {
    setAdded((n) => n + 1);
    setDraft(fresh);
    setInvalid(new Set());
  };

  const commit = async (values = draft) => {
    if (pending || !hasDraft(values, fresh)) return;
    setPending(true);
    let result: ActionResult<unknown>;
    try {
      result = await onAdd(values);
    } catch {
      result = { ok: false, error: { code: "INTERNAL", message: errors.INTERNAL } };
    } finally {
      setPending(false);
    }
    if (result.ok) {
      reset();
      rowRef.current
        ?.querySelector<HTMLElement>("input, select, textarea, [data-rich-cell]")
        ?.focus();
    } else {
      setInvalid(invalidFields(result.error.fieldErrors));
      focusInvalid();
    }
  };

  return (
    <tr ref={rowRef} data-testid="datasheet-add-row" className="bg-surface-raised print:hidden">
      {hasSelectColumn ? <td className={cellClass} /> : null}
      {columns.map((column) => {
        const edit = column.edit;
        return (
          <td
            key={column.key}
            style={columnStyle(column)}
            className={`${edit ? `${editableCellClass} ${columnStyle(column) ? "" : CELL_WIDTH[cellWidthKind(edit)]}` : cellClass} ${priorityClass[column.priority]}`}
          >
            {edit ? (
              <CellControl
                key={edit.control ? String(added) : undefined}
                slot={{
                  extra: draft,
                  onCommit: (value, extra, by) => {
                    const next = { ...draft, [edit.field]: value, ...extra };
                    setDraft(next);
                    if (by === "enter") void commit(next);
                  },
                }}
                editor={edit}
                value={draft[edit.field] ?? ""}
                label={datasheet.newEntryField(column.header)}
                header={column.header}
                placeholder={edit.placeholder}
                invalid={invalid.has(edit.field)}
                choices={edit.kind === "select" ? cellChoices(edit, lists) : []}
                onChange={(value) => setDraft((current) => ({ ...current, [edit.field]: value }))}
                onEnter={() => void commit()}
                onEscape={reset}
                onEditList={
                  edit.editList ??
                  (edit.list && onEditList
                    ? () => onEditList(edit.list!, column.header)
                    : undefined)
                }
              />
            ) : null}
          </td>
        );
      })}
      <td
        className={`${cellClass} whitespace-nowrap ${filled ? "sticky right-0 z-10 bg-warning-soft" : ""}`}
      >
        <div className="flex items-center gap-1">
          {filled ? (
            <span data-testid="datasheet-not-added" className="pl-1 text-xs font-medium text-ink">
              {datasheet.notAdded}
            </span>
          ) : null}
          <IconButton
            label={datasheet.addEntry}
            onClick={() => void commit()}
            disabled={pending || !filled}
            className="text-success"
          >
            <path d="M3 8.5l3.5 3.5L13 5" />
          </IconButton>
          <IconButton label={datasheet.clearEntry} onClick={reset} disabled={pending}>
            <path d="M4 4l8 8M12 4l-8 8" />
          </IconButton>
        </div>
        <ConfirmDialog
          open={leave !== null}
          onOpenChange={(open) => {
            if (!open) setLeave(null);
          }}
          title={feedback.unsavedChangesTitle}
          body={feedback.unsavedChangesBody}
          confirmLabel={feedback.discard}
          onConfirm={() => {
            reset();
            setLeave(null);
            leave?.resume?.();
          }}
        />
      </td>
    </tr>
  );
}

/** Drag-to-reorder wiring of a header (ADR-0023); DataView owns the order. */
export interface HeaderDrag {
  /** This header is where the dragged column would land. */
  over: boolean;
  /** This header is being dragged. */
  dragging: boolean;
  onStart: () => void;
  onOver: () => void;
  onDrop: () => void;
  onEnd: () => void;
}

/** Resize wiring of a header's right edge; DataView owns the widths. */
export interface HeaderResize {
  /** The column's width when the user set one. */
  width: number | undefined;
  /** Live width while dragging or arrowing (not yet stored). */
  onResize: (width: number) => void;
  /** Store the width (pointer released, key released). */
  onCommit: () => void;
  /**
   * The header's right edge is the table's: the handle stays inside it, since past it the
   * box would scroll a few pixels sideways and show a scrollbar for a table that fits.
   */
  atTableEdge?: boolean;
}

/**
 * A column header: drag it onto another header to move the column (the
 * "Table layout" dialog is the keyboard way); drag its right edge — or focus
 * the edge and use the arrow keys — to resize it; list-bound columns get the ∨
 * caret that opens the list editor (Admins).
 */
/**
 * The order control of a sortable column: one
 * triangle per direction, the applied one filled. Both are drawn at once so the
 * column says which orders it offers before it is clicked, and the pair is a
 * single button because a column is sorted one way at a time — clicking it
 * reverses the order the proc is asked for.
 */
function SortButton({
  header,
  testId,
  state,
  onSort,
}: {
  header: string;
  testId: string;
  state: HeaderSort;
  onSort: () => void;
}) {
  const label = sortLabel(header, state);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={`sort-${testId}`}
      data-sort={state.active ?? "none"}
      // dragstart fires on the draggable <th>, not here, so a drag that begins
      // on this button still moves the column — as it does from the list caret
      // beside it. A click is a click: it never becomes a drag.
      draggable={false}
      onClick={(e) => {
        e.stopPropagation();
        onSort();
      }}
      className="flex min-h-mini min-w-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken print:hidden"
    >
      <SortArrows state={state} />
    </button>
  );
}

export function HeaderCell<Row>({
  column,
  canEditLists,
  onEditList,
  drag,
  resize,
  sort,
  onSort,
}: {
  column: DataViewColumn<Row>;
  /** Admins: a managed list's column gets the caret, which calls onEditList. */
  canEditLists?: boolean;
  onEditList?: (list: LookupListKey, column: string) => void;
  drag?: HeaderDrag;
  resize?: HeaderResize;
  /** This column's order, when the module offers sorting on it. */
  sort?: HeaderSort | null;
  onSort?: () => void;
}) {
  const list = column.edit?.list;
  const editList =
    column.edit?.editList ??
    (list && canEditLists && onEditList ? () => onEditList(list, column.header) : undefined);
  const thRef = useRef<HTMLTableCellElement>(null);
  const width = resize?.width;
  return (
    <th
      ref={thRef}
      scope="col"
      data-column={column.key}
      aria-sort={ariaSort(sort ?? null)}
      draggable={drag ? true : undefined}
      onDragStart={
        drag
          ? (e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", column.key);
              drag.onStart();
            }
          : undefined
      }
      onDragOver={
        drag
          ? (e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              drag.onOver();
            }
          : undefined
      }
      onDrop={
        drag
          ? (e) => {
              e.preventDefault();
              drag.onDrop();
            }
          : undefined
      }
      onDragEnd={drag?.onEnd}
      style={width ? { width, minWidth: width, maxWidth: width } : undefined}
      // `sticky` sits on the cells, not only on the <thead>: with
      // border-collapse the collapsed borders belong to the table and scroll
      // away with it, so a stuck row would lose its grid lines. The inset
      // shadow redraws the edges the stuck row needs to read as a header.
      className={`${headerCellClass} px-2.5 py-0.5 text-left print:px-3 print:py-2 font-medium text-ink-muted ${drag ? "cursor-grab active:cursor-grabbing" : ""} ${drag?.over ? "bg-accent-soft" : "bg-surface-raised"} ${drag?.dragging ? "opacity-50" : ""} ${column.edit && !width ? CELL_WIDTH[cellWidthKind(column.edit)] : ""} ${priorityClass[column.priority]}`}
    >
      <div className="flex min-h-control items-center justify-between gap-1">
        <span className="wrap-break-word">{column.header}</span>
        {sort && onSort ? (
          <SortButton header={column.header} testId={column.key} state={sort} onSort={onSort} />
        ) : null}
        {editList ? (
          <IconButton label={lookupLists.edit(column.header)} onClick={editList}>
            <path d="M4 6l4 4 4-4" />
          </IconButton>
        ) : null}
      </div>
      {resize ? (
        <ResizeHandle
          label={datasheet.resizeColumn(column.header)}
          orientation="vertical"
          value={width}
          estimate={column.edit ? CELL_WIDTH_PX[cellWidthKind(column.edit)] : COLUMN_WIDTH_MIN}
          onResize={(next) => resize.onResize(clampWidth(next))}
          onCommit={resize.onCommit}
          measure={() => thRef.current?.offsetWidth ?? 0}
          className={`absolute top-0 z-10 h-full cursor-col-resize after:absolute after:inset-y-0 after:content-[''] ${resize.atTableEdge ? "after:-left-5 after:right-0" : "after:-inset-x-2"} ${resize.atTableEdge ? "right-0 w-1" : "-right-1 w-2"}`}
        />
      ) : null}
    </th>
  );
}

/**
 * A splitter (WAI-ARIA "window splitter"): drag it, or focus it and use the
 * arrow keys. `measure` reads the size when a drag starts; vertical handles
 * resize along x (columns), horizontal ones along y (rows).
 */
export function ResizeHandle({
  label,
  orientation,
  value,
  estimate,
  onResize,
  onCommit,
  measure,
  className,
  focusable = true,
}: {
  label: string;
  orientation: "vertical" | "horizontal";
  /** The current size, once the user set one. */
  value: number | undefined;
  /** The default size in px before it is measured (server render, hydration). */
  estimate: number;
  onResize: (size: number) => void;
  onCommit: () => void;
  measure: () => number;
  className: string;
  /** Only one handle per axis needs a tab stop (e.g. rows: the dialog covers keyboard). */
  focusable?: boolean;
}) {
  const start = useRef<{ pointer: number; size: number } | null>(null);
  const handle = useRef<HTMLDivElement>(null);
  // A focusable splitter must expose its size (aria-valuenow): the user's size, else an estimate on
  // the server, then the rendered size, written straight to the DOM so measuring never re-renders.
  useLayoutEffect(() => {
    if (value === undefined && focusable) {
      handle.current?.setAttribute("aria-valuenow", String(Math.round(measure())));
    }
  });
  const axis = (e: React.PointerEvent) => (orientation === "vertical" ? e.clientX : e.clientY);
  const [less, more] =
    orientation === "vertical" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  return (
    <div
      ref={handle}
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value ?? estimate)}
      tabIndex={focusable ? 0 : -1}
      aria-hidden={focusable ? undefined : true}
      draggable={false}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        // Don't start the header's drag-to-move or select text.
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { pointer: axis(e), size: measure() };
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        onResize(start.current.size + axis(e) - start.current.pointer);
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        start.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onCommit();
      }}
      onKeyDown={(e) => {
        if (e.key !== less && e.key !== more) return;
        e.preventDefault();
        e.stopPropagation();
        onResize((value ?? measure()) + (e.key === more ? RESIZE_STEP : -RESIZE_STEP));
      }}
      onKeyUp={(e) => {
        if (e.key === less || e.key === more) onCommit();
      }}
      className={`touch-none hover:bg-accent/40 focus-visible:bg-accent/40 ${className}`}
    />
  );
}

export function IconButton({
  label,
  onClick,
  disabled,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex min-h-mini min-w-mini items-center justify-center rounded-md hover:bg-surface-sunken disabled:opacity-40 print:hidden ${className ?? "text-ink-muted"}`}
    >
      <svg
        viewBox="0 0 16 16"
        className="size-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {children}
      </svg>
    </button>
  );
}
