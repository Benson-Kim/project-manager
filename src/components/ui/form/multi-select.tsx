"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { usePopoverPlacement } from "../popover-placement";
import { closeAfterBlur } from "./close-after-blur";
import { useFieldContext } from "./field";
import { NoMatchNote } from "./no-match-note";
import { matchesNone, NO_MATCH, rankByMatch } from "./rank-options";

/** A row of a lookup the record links to by id (requirements ⇄ deliverables, stakeholders). */
export interface MultiSelectOption {
  id: number;
  label: string;
}

/**
 * What the picker itself works in: an opaque `value` and the text shown for it.
 * An id-bound set uses the id as its value, a managed list's set uses the label.
 */
export interface MultiSelectItem {
  value: string;
  label: string;
}

/** The highlighted row when it is "Add a …", above the first option. */
const ADD_NEW = -1;

/** A picked option; its hidden input carries the value in the form's data. */
export function ChipTag<T extends string | number>({
  id,
  label,
  inputName,
  removeLabel,
  disabled,
  onRemove,
}: {
  id: T;
  label: string;
  inputName: string;
  removeLabel: (label: string) => string;
  disabled: boolean;
  onRemove: (id: T) => void;
}) {
  return (
    <span className="inline-flex h-6 max-w-full items-center gap-0.5 rounded-full border border-line bg-surface-raised pr-0.5 pl-2.5 text-xs text-ink">
      <input type="hidden" name={inputName} value={id} />
      <span className="truncate">{label}</span>
      {!disabled && (
        <button
          type="button"
          aria-label={removeLabel(label)}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-sm text-ink-muted hover:bg-surface hover:text-danger focus-visible:outline-2 focus-visible:outline-focus"
          onClick={() => onRemove(id)}
        >
          ×
        </button>
      )}
    </span>
  );
}

/**
 * Type to filter, pick to add a chip; each chip submits a hidden `inputName`
 * entry. The ARIA combobox pattern of the shared single-select Combobox.
 *
 * One picker for every kind of set: the id-bound MultiSelect and the managed
 * list's LabelMultiSelect are both this component with their values mapped,
 * so the chips, the panel and the keyboard contract are the same everywhere.
 */
export function MultiSelectField({
  options,
  selected,
  disabled,
  inputName,
  removeLabel,
  emptyPlaceholder,
  autoFocus = false,
  noMatch,
  addNew,
  onAdd,
  onRemove,
}: {
  options: readonly MultiSelectItem[];
  selected: readonly MultiSelectItem[];
  disabled: boolean;
  inputName: string;
  removeLabel: (label: string) => string;
  /** Shown in the input when there is nothing to pick. */
  emptyPlaceholder: string;
  /** Put the caret in the field once it is on screen (a command that opens a form on it). */
  autoFocus?: boolean;
  /**
   * Shown under the box while the typed text names no option, which typing alone never adds.
   * `clear` empties the box, for a control in it that has added the person some other way.
   */
  noMatch?: (text: string, clear: () => void) => React.ReactNode;
  /** A first list item that hands the typed text over to create what is not listed (see Combobox). */
  addNew?: { label: string; onChoose: (text: string) => void };
  onAdd: (item: MultiSelectItem) => void;
  onRemove: (value: string) => void;
}) {
  const listboxId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const fieldRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // Enter takes an option the text does not match only once the arrows chose it.
  const keyedRef = useRef(false);
  const fieldCtx = useFieldContext();

  const selectedValues = useMemo(() => new Set(selected.map((s) => s.value)), [selected]);

  // A frame later, not on mount: a dialog focuses its first field as it opens,
  // which would otherwise land after this and take the caret away.
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const ranked = useMemo(
    () =>
      rankByMatch(
        options.filter((o) => !selectedValues.has(o.value)),
        query,
        (o) => o.label,
      ),
    [options, query, selectedValues],
  );
  const filtered = ranked.map((r) => r.option);
  const unmatched = noMatch !== undefined && matchesNone(options, query, (o) => o.label);
  // Placed against the whole field, so a panel that opens upwards sits above the chips and every
  // chosen item stays in reach of its ×.
  const firstIndex = addNew ? ADD_NEW : 0;
  const itemCount = filtered.length + (addNew ? 1 : 0);
  const listed = open && itemCount > 0;
  const onAddNew = addNew !== undefined && activeIndex === ADD_NEW;
  usePopoverPlacement(fieldRef, listRef, listed, {
    fit: true,
    contentKey: itemCount,
  });

  // The panel closes on each pick: its options take mousedown, so left open it swallows a click
  // aimed at whatever sits under the field (a sheet's Save). Click, typing or ↓ brings it back.
  // Counts the picks and clears that put the caret back in the box.
  const [refocus, setRefocus] = useState(0);
  useEffect(() => {
    if (refocus > 0) inputRef.current?.focus();
  }, [refocus]);
  const clear = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    setOpen(false);
    setRefocus((n) => n + 1);
  }, []);
  const pick = useCallback(
    (item: MultiSelectItem) => {
      onAdd(item);
      clear();
    },
    [onAdd, clear],
  );

  const chooseAddNew = () => {
    if (!addNew) return;
    const text = query.trim();
    keyedRef.current = false;
    setQuery("");
    setActiveIndex(0);
    setOpen(false);
    addNew.onChoose(text);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      keyedRef.current = true;
      if (!open) setOpen(true);
      else setActiveIndex((i) => Math.min(i + 1, Math.max(filtered.length - 1, firstIndex)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      keyedRef.current = true;
      setActiveIndex((i) => Math.max(i - 1, firstIndex));
    } else if (e.key === "Enter") {
      if (open && onAddNew && keyedRef.current) {
        e.preventDefault();
        chooseAddNew();
        return;
      }
      const active = ranked[activeIndex];
      if (open && active && (keyedRef.current || active.rank < NO_MATCH)) {
        e.preventDefault();
        pick(filtered[activeIndex]);
      }
    } else if (e.key === "Backspace" && query === "" && selected.length > 0) {
      onRemove(selected[selected.length - 1].value);
    } else if (e.key === "Escape") {
      if (open) {
        e.stopPropagation();
        setOpen(false);
      }
    }
  };

  return (
    <div ref={fieldRef} className="relative">
      {/* The chips sit inside the box, before the text, like an e-mail's recipients. */}
      <div
        className={`flex min-h-control flex-wrap items-center gap-1 rounded-md border border-line px-1.5 py-0.5 ${disabled ? "bg-surface-sunken" : "bg-surface"} focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-focus`}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        {selected.map((s) => (
          <ChipTag
            key={s.value}
            id={s.value}
            label={s.label}
            inputName={inputName}
            removeLabel={removeLabel}
            disabled={disabled}
            onRemove={onRemove}
          />
        ))}
        {!disabled && (
          <input
            ref={inputRef}
            id={fieldCtx?.inputId}
            role="combobox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={
              !open
                ? undefined
                : onAddNew
                  ? `${listboxId}-add-new`
                  : filtered[activeIndex]
                    ? `${listboxId}-${filtered[activeIndex].value}`
                    : undefined
            }
            aria-invalid={fieldCtx?.invalid || undefined}
            aria-describedby={fieldCtx?.invalid ? fieldCtx.errorId : undefined}
            autoComplete="off"
            placeholder={options.length === 0 ? emptyPlaceholder : ""}
            className="min-h-6 min-w-24 flex-1 bg-transparent px-1 text-sm text-ink"
            // The box draws the focus ring; the global :focus-visible rule is unlayered, so only an
            // inline style keeps the input from drawing a second one inside it.
            style={{ outline: "none" }}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActiveIndex(0);
              keyedRef.current = false;
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onBlur={(e) => closeAfterBlur(e.currentTarget, () => setOpen(false))}
            onKeyDown={onKeyDown}
          />
        )}
      </div>
      {!disabled && (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          hidden={!listed}
          className="fixed z-(--z-dropdown) max-h-60 overflow-auto rounded-md border border-line bg-surface-raised shadow-lg"
        >
          {addNew ? (
            <li
              id={`${listboxId}-add-new`}
              role="option"
              aria-selected={false}
              data-testid="combobox-add-new"
              className={`flex min-h-control cursor-pointer items-center gap-2 px-3 text-sm font-medium text-accent first:rounded-t-md last:rounded-b-md ${
                filtered.length > 0 ? "border-b border-line" : ""
              } ${onAddNew ? "bg-accent-soft" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                chooseAddNew();
              }}
              onMouseEnter={() => setActiveIndex(ADD_NEW)}
            >
              <span aria-hidden="true">+</span>
              {addNew.label}
            </li>
          ) : null}
          {ranked.map(({ option, rank }, idx) => (
            <li
              key={option.value}
              id={`${listboxId}-${option.value}`}
              role="option"
              aria-selected={false}
              className={`flex min-h-control cursor-pointer items-center px-3 text-sm first:rounded-t-md last:rounded-b-md ${
                idx === activeIndex ? "bg-accent-soft" : ""
              } ${rank < NO_MATCH ? "text-ink" : "text-ink-muted"}`}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(option);
              }}
              onMouseEnter={() => setActiveIndex(idx)}
            >
              {option.label}
            </li>
          ))}
        </ul>
      )}
      {!disabled && noMatch ? (
        <NoMatchNote unmatched={unmatched} text={query} clear={clear} render={noMatch} />
      ) : null}
    </div>
  );
}

const asItem = (option: MultiSelectOption): MultiSelectItem => ({
  value: String(option.id),
  label: option.label,
});

/** The picker over rows the record links to by id; chips submit the id. */
export function MultiSelect({
  options,
  selected,
  onAdd,
  onRemove,
  ...rest
}: {
  options: readonly MultiSelectOption[];
  selected: readonly MultiSelectOption[];
  disabled: boolean;
  inputName: string;
  removeLabel: (label: string) => string;
  emptyPlaceholder: string;
  autoFocus?: boolean;
  noMatch?: (text: string, clear: () => void) => React.ReactNode;
  addNew?: { label: string; onChoose: (text: string) => void };
  onAdd: (option: MultiSelectOption) => void;
  onRemove: (id: number) => void;
}) {
  const items = useMemo(() => options.map(asItem), [options]);
  const chips = useMemo(() => selected.map(asItem), [selected]);
  const byValue = useMemo(
    () => new Map(options.map((option) => [String(option.id), option])),
    [options],
  );
  const add = useCallback(
    (item: MultiSelectItem) => {
      const option = byValue.get(item.value);
      if (option) onAdd(option);
    },
    [byValue, onAdd],
  );
  const remove = useCallback((value: string) => onRemove(Number(value)), [onRemove]);

  return (
    <MultiSelectField {...rest} options={items} selected={chips} onAdd={add} onRemove={remove} />
  );
}
