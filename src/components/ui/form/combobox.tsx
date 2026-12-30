"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Chevron } from "../chevron";
import { usePopoverPlacement } from "../popover-placement";
import { closeAfterBlur } from "./close-after-blur";
import { NoMatchNote } from "./no-match-note";
import { useFieldAria } from "./field";
import { matchesNone, NO_MATCH, rankByMatch } from "./rank-options";

/**
 * Minimal ARIA 1.2 combobox : text input + filtered listbox popup.
 * Keyboard complete (↑ ↓ Enter Esc), aria-activedescendant pattern, verified
 * by axe on /kitchen-sink. The selected value is submitted through a hidden
 * input so it participates in FormData like every native control. The arrow
 * is always shown, like a select's, and reopening after a choice lists every
 * option again.
 */
export interface ComboboxOption {
  value: string;
  label: string;
  /** What a typed name is compared with, when the label says more than the name. */
  name?: string;
  /** With `personIdName`: the person this option stands for, submitted by name and id. */
  personId?: number;
}

/** How an answer was given: from the list, by Enter on typed text, or by leaving the box. */
export type CommitBy = "pick" | "enter" | "leave";

export interface ComboboxProps {
  /** The field the chosen value submits under; a box that adds (`onPick`) submits nothing itself. */
  name?: string;
  options: ComboboxOption[];
  defaultValue?: string;
  onSelect?: (option: ComboboxOption | null) => void;
  /** Accessible name when there is no surrounding <Field> label (e.g. a grid cell). */
  ariaLabel?: string;
  placeholder?: string;
  /** Borderless, to fill a bordered grid cell (the team grid's new-member row). */
  inCell?: boolean;
  /**
   * Makes the box "pick one, or type a name": text that matches no option is
   * submitted under this second field name instead of being thrown away. The
   * two hidden inputs are exclusive — a pick clears the typed name and a typed
   * name clears the pick — so the row behind them can hold the same rule.
   */
  freeTextName?: string;
  /** The typed name to start with, when the stored value was free text. */
  defaultFreeText?: string;
  /**
   * Makes the box an adder, like the project team's add row: each choice is handed over here and
   * the box empties, with the caret still in it, ready for the next one. It keeps no choice of
   * its own, so `onSelect` and `defaultValue` do not apply.
   */
  onPick?: (option: ComboboxOption) => void;
  /** Becomes the choice when it changes, for an option that was saved under a new value. */
  replacement?: ComboboxOption | null;
  /** Put the caret in the box once it is on screen (a command that opens a form on it). */
  autoFocus?: boolean;
  /**
   * Shown under the box while the typed text names no option, which typing alone never picks.
   * `clear` empties the box, for a control in it that has dealt with the name some other way.
   */
  noMatch?: (text: string, clear: () => void) => React.ReactNode;
  /**
   * A first list item, always there while the list is open, that hands the typed text over to
   * create what is not in the list yet. The arrows reach it above the first option.
   */
  addNew?: { label: string; onChoose: (text: string) => void };
  /**
   * With `freeTextName`: newly typed text that names two or more options is not an answer. The
   * list stays open on them under this note, and the surrounding form does not submit.
   */
  ambiguousNote?: string;
  /** With `freeTextName`: the field a chosen person's id submits under. */
  personIdName?: string;
  /** Enter takes an option only when the arrows chose it or the text is its whole name. */
  keepTyped?: boolean;
  /** Hears the finished answer: a pick, or the typed text on Enter and on leaving the box. */
  onCommit?: (text: string, option: ComboboxOption | null, by: CommitBy) => void;
  /** Escape with the list closed; the box first goes back to what it started with. */
  onEscape?: () => void;
  onFocus?: () => void;
  invalid?: boolean;
  busy?: boolean;
  /** The typed-name field carries a picked option's name too, for a column that keeps both. */
  keepName?: boolean;
  /** Hears the answer as it stands, for a caller that holds it in state. */
  onValue?: (text: string, value: string) => void;
}

const ADD_NEW = -1;

/** The most rows the list draws; typing narrows a longer one. */
const LIST_LIMIT = 100;

const nameKey = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase();
const nameOf = (option: ComboboxOption) => nameKey(option.name ?? option.label);

export function Combobox({
  name,
  options,
  defaultValue,
  onSelect,
  ariaLabel,
  placeholder,
  inCell = false,
  freeTextName,
  defaultFreeText,
  onPick,
  replacement = null,
  autoFocus = false,
  noMatch,
  addNew,
  ambiguousNote,
  personIdName,
  keepTyped = false,
  onCommit,
  onEscape,
  onFocus,
  invalid = false,
  busy = false,
  keepName = false,
  onValue,
}: ComboboxProps) {
  const listboxId = useId();
  const aria = useFieldAria();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // Enter takes an option the text does not match only once the arrows chose it.
  const keyedRef = useRef(false);
  const initial = options.find((o) => o.value === defaultValue) ?? null;
  const [selected, setSelected] = useState<ComboboxOption | null>(initial);
  const [query, setQuery] = useState(initial?.label ?? defaultFreeText ?? "");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [replaced, setReplaced] = useState(replacement);
  if (replacement !== replaced) {
    setReplaced(replacement);
    if (replacement) {
      setSelected(replacement);
      setQuery(replacement.label);
    }
  }

  // A frame later, not on mount: a dialog focuses its first field as it opens,
  // which would otherwise land after this and take the caret away.
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const ranked = useMemo(
    () =>
      rankByMatch(options, query === selected?.label ? "" : query, (o) => o.label).slice(
        0,
        LIST_LIMIT,
      ),
    [options, query, selected],
  );
  const filtered = ranked.map((r) => r.option);
  const typedKey = nameKey(query);
  const ambiguous =
    ambiguousNote !== undefined &&
    !selected &&
    typedKey !== nameKey(defaultFreeText ?? "") &&
    options.filter((o) => nameOf(o) === typedKey).length > 1;
  const unmatched = noMatch !== undefined && matchesNone(options, query, (o) => o.label);
  const firstIndex = addNew ? ADD_NEW : 0;
  const lastIndex = Math.max(filtered.length - 1, firstIndex);
  const onAddNew = addNew !== undefined && activeIndex === ADD_NEW;
  const itemCount = filtered.length + (addNew ? 1 : 0);
  const listed = open && itemCount > 0;
  usePopoverPlacement(inputRef, listRef, listed, {
    fit: true,
    contentKey: itemCount,
  });

  const clear = useCallback(() => {
    keyedRef.current = false;
    setQuery("");
    setActiveIndex(0);
    setOpen(false);
    inputRef.current?.focus();
  }, []);

  const select = useCallback(
    (option: ComboboxOption | null) => {
      if (onPick) {
        if (option) onPick(option);
        clear();
        return;
      }
      setSelected(option);
      setQuery(option?.label ?? "");
      setOpen(false);
      onSelect?.(option);
      onValue?.(option?.name ?? option?.label ?? "", option?.value ?? "");
      if (option) onCommit?.(option.name ?? option.label, option, "pick");
    },
    [onPick, onSelect, onValue, onCommit, clear],
  );

  useEffect(() => {
    const input = inputRef.current;
    const form = input?.form;
    if (!ambiguous || !input || !form) return;
    const hold = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true);
      input.focus();
    };
    form.addEventListener("submit", hold, true);
    return () => form.removeEventListener("submit", hold, true);
  }, [ambiguous]);

  const chooseAddNew = useCallback(() => {
    if (!addNew) return;
    const text = query === selected?.label ? "" : query.trim();
    keyedRef.current = false;
    setOpen(false);
    if (onPick) setQuery("");
    addNew.onChoose(text);
  }, [addNew, query, selected, onPick]);

  // A list that opens under a resting mouse leaves the highlight with the keyboard: only a mouse
  // that moves takes it, or Enter would choose whatever row happened to land under the pointer.
  const pointTo = (event: React.MouseEvent, index: number) => {
    if (event.movementX !== 0 || event.movementY !== 0) setActiveIndex(index);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      keyedRef.current = true;
      if (!open) setOpen(true);
      else setActiveIndex((i) => Math.min(i + 1, lastIndex));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      keyedRef.current = true;
      setActiveIndex((i) => Math.max(i - 1, firstIndex));
    } else if (event.key === "Enter") {
      if (open && onAddNew && keyedRef.current) {
        event.preventDefault();
        chooseAddNew();
        return;
      }
      const active = ranked[activeIndex];
      const commitTyped = () => {
        if (!onCommit) return;
        event.preventDefault();
        setOpen(false);
        onCommit(query.trim(), selected, "enter");
      };
      const inexact = keepTyped && active !== undefined && nameOf(active.option) !== typedKey;
      if (ambiguous && !keyedRef.current) {
        event.preventDefault();
        setOpen(true);
      } else if (inexact && !keyedRef.current) {
        commitTyped();
      } else if (open && active && (keyedRef.current || active.rank < NO_MATCH)) {
        event.preventDefault();
        select(filtered[activeIndex]);
      } else {
        commitTyped();
      }
    } else if (event.key === "Escape") {
      if (listed) {
        event.stopPropagation();
        setOpen(false);
      }
      if (onEscape && (!open || ambiguous)) {
        setSelected(initial);
        setQuery(initial?.label ?? defaultFreeText ?? "");
        onEscape();
      }
    }
  };

  return (
    <div className="relative">
      {name ? (
        <input
          type="hidden"
          name={name}
          value={selected?.personId ? "" : (selected?.value ?? "")}
        />
      ) : null}
      {personIdName ? (
        <input type="hidden" name={personIdName} value={selected?.personId ?? ""} />
      ) : null}
      {freeTextName ? (
        <input
          type="hidden"
          name={freeTextName}
          value={
            selected
              ? keepName || selected.personId
                ? (selected.name ?? selected.label)
                : ""
              : query.trim()
          }
        />
      ) : null}
      <input
        ref={inputRef}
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
        autoComplete="off"
        aria-label={ariaLabel}
        placeholder={placeholder}
        className={`min-h-control w-full pr-8 text-sm text-ink placeholder:text-ink-muted aria-invalid:border-danger ${inCell ? "border-0 bg-transparent pl-2" : "rounded-md border border-line bg-surface pl-2.5"}`}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(0);
          keyedRef.current = false;
          onValue?.(e.target.value, "");
          if (selected && e.target.value !== selected.label) {
            setSelected(null);
            onSelect?.(null);
          }
        }}
        onFocus={() => setOpen(true)}
        onFocusCapture={onFocus}
        onClick={() => setOpen(true)}
        onBlur={(e) => {
          // A pick-only box returns to its choice; a box accepting typed names keeps its text, and
          // so does an adder, whose no-match note may hold the control that deals with it.
          closeAfterBlur(e.currentTarget, () => {
            // Two people of the typed name: the list stays until one is picked.
            if (!ambiguous) setOpen(false);
            if (!freeTextName && !onPick) setQuery(selected?.label ?? "");
            else if (!ambiguous && !selected) onCommit?.(query.trim(), null, "leave");
          });
        }}
        onKeyDown={onKeyDown}
        {...aria}
        {...(invalid || ambiguous ? { "aria-invalid": true } : null)}
        aria-busy={busy || undefined}
      />
      <span className="pointer-events-none absolute right-3 top-0 flex h-control items-center text-ink-muted">
        <Chevron open={listed} />
      </span>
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
            onMouseMove={(e) => pointTo(e, ADD_NEW)}
          >
            <span aria-hidden="true">+</span>
            {addNew.label}
          </li>
        ) : null}
        {ambiguous ? (
          <li role="presentation" className="px-3 py-2 text-sm font-medium text-danger">
            {ambiguousNote}
          </li>
        ) : null}
        {ranked.map(({ option, rank }, index) => (
          <li
            key={option.value}
            id={`${listboxId}-${option.value}`}
            role="option"
            aria-selected={selected?.value === option.value}
            className={`flex min-h-control cursor-pointer items-center px-3 text-sm first:rounded-t-md last:rounded-b-md ${
              index === activeIndex ? "bg-accent-soft" : ""
            } ${rank < NO_MATCH ? "text-ink" : "text-ink-muted"}`}
            onMouseDown={(e) => {
              e.preventDefault();
              select(option);
            }}
            onMouseMove={(e) => pointTo(e, index)}
          >
            {option.label}
          </li>
        ))}
      </ul>
      {noMatch ? (
        <NoMatchNote unmatched={unmatched} text={query} clear={clear} render={noMatch} />
      ) : null}
    </div>
  );
}
