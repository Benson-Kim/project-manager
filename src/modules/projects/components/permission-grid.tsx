"use client";

import { useRef, useState } from "react";
import { UndoIcon } from "@/components/ui/action-icons";
import { Chevron } from "@/components/ui/chevron";
import { menuPoint } from "@/components/ui/context-menu";
import { OVERRIDE_VERBS, type OverridableModule } from "@/lib/auth/rbac";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { PermissionCell } from "./permission-cell";
import { navRows, nextPlace, placeFrom, placeId, type Place } from "./permission-grid-nav";
import { PermissionMenu } from "./permission-menu";
import {
  SECTION_LABELS,
  VERB_LABELS,
  cellState,
  changedSections,
  isReadDenied,
  withCell,
  withColumn,
  withSections,
  type CellAction,
  type Draft,
  type PermissionGroup,
  type SectionAction,
} from "./permission-matrix";

const P = projectsMessages.permissions;

const COLUMNS =
  "grid items-center px-pad grid-cols-[minmax(0,1fr)_repeat(4,2.625rem)_2rem] sm:grid-cols-[minmax(0,1fr)_repeat(4,5.5rem)_8.5rem] lg:grid-cols-[minmax(0,1fr)_repeat(4,6.5rem)_9rem]";

/** A name is a place in the grid too: it takes the focus and has a menu. */
const NAME = "flex min-w-0 items-center self-stretch rounded-sm outline-offset-[-2px]";

function RowButton({
  action,
  name,
  hint,
  children,
}: {
  action: SectionAction;
  /** The section or group it acts on. */
  name: string;
  hint: string;
  /** Its word; without one it is the arrow that resets. */
  children?: string;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      data-row={action}
      data-hint={hint}
      aria-label={P.actionOn(children ?? hint, name)}
      className="flex h-6 min-w-6 cursor-pointer items-center justify-center rounded px-1.5 text-xs font-medium text-ink-muted hover:bg-hover hover:text-ink"
    >
      {children ?? <UndoIcon className="size-3.5" />}
    </button>
  );
}

/** A row's actions: words under the mouse or the keyboard focus, one ⋮ where there is no hover or room. */
function RowActions({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div role="gridcell" className="flex justify-end">
      <span className="invisible hidden items-center opacity-0 transition-[opacity,visibility] duration-fast group-hover/row:visible group-hover/row:opacity-100 group-has-focus-visible/row:visible group-has-focus-visible/row:opacity-100 [@media(hover:hover)]:sm:flex">
        {children}
      </span>
      <button
        type="button"
        tabIndex={-1}
        data-more=""
        aria-haspopup="menu"
        aria-label={P.moreFor(name)}
        className="flex size-mini cursor-pointer items-center justify-center rounded text-ink-muted [@media(hover:hover)]:sm:hidden"
      >
        <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden="true">
          <circle cx="8" cy="3" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="8" cy="13" r="1.4" />
        </svg>
      </button>
    </div>
  );
}

/** Under an element, where a key or a press on it opens its menu. */
function below(element: Element) {
  const { left, bottom } = element.getBoundingClientRect();
  return { x: left, y: bottom + 2 };
}

/** The place an event is in: a cell, a name or a heading, else the row around it. */
function placeAt(target: EventTarget) {
  const element = target instanceof Element ? target : null;
  const here = element?.closest<HTMLElement>("[data-nav]") ?? null;
  const id = here?.dataset.nav ?? element?.closest<HTMLElement>("[data-of]")?.dataset.of;
  const place = placeFrom(id);
  return id && place ? { id, place, here } : null;
}

/**
 * The sections × View / Add / Edit / Delete of the permissions window (ADR-0099), in the project
 * menu's groups. One Tab stop: arrows move between the cells, names and column headings; Enter,
 * Space, Shift+F10 or a right-click opens the place's menu. A finger has no hover, so a tap on a
 * cell opens its menu. Group and column actions change only the rows in view.
 */
export function PermissionGrid({
  draft,
  groups,
  disabled,
  onChange,
  empty,
}: {
  draft: Draft;
  /** The groups and rows in view. */
  groups: readonly PermissionGroup[];
  disabled: boolean;
  onChange: (next: Draft) => void;
  /** In place of the rows when none are in view. */
  empty: React.ReactNode;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef(1);
  const pointerRef = useRef("mouse");
  const menuWasRef = useRef<string | null>(null);
  const [current, setCurrent] = useState("");
  const [menu, setMenu] = useState<{
    id: string;
    at: { x: number; y: number };
    /** The window: a menu is put in it, past the rows' own scrolling. */
    container: HTMLElement | null;
  } | null>(null);

  const rows = navRows(groups);
  const known = rows.some((row) => row.some((place) => place.id === current));
  // The first section's View to begin with, or the View heading when no row is in view.
  const stop = known ? current : (rows[2]?.[1] ?? rows[0]![0]!).id;
  const changed = changedSections(draft);
  const inView = groups.flatMap((group) => [...group.modules]);

  const change = (next: Draft) => {
    if (!disabled) onChange(next);
  };

  const setPlace = (place: Place, action: CellAction) => {
    if (place.kind === "cell") change(withCell(draft, place.module, place.verb, action));
    if (place.kind === "column") change(withColumn(draft, inView, place.verb, action));
  };

  const setRows = (place: Place, action: SectionAction) => {
    if (place.kind === "column") return;
    const modules =
      place.kind === "group"
        ? (groups.find((group) => group.key === place.group)?.modules ?? [])
        : [place.module];
    change(withSections(draft, modules, action));
  };

  const goTo = (id: string) => {
    setCurrent(id);
    gridRef.current?.querySelector<HTMLElement>(`[data-nav="${id}"]`)?.focus();
  };

  const openMenu = (id: string, at: { x: number; y: number }) => {
    goTo(id);
    setMenu({
      id,
      at,
      container: gridRef.current?.closest<HTMLElement>("[role='dialog']") ?? null,
    });
  };

  const onClick = (event: React.MouseEvent) => {
    const target = event.target as Element;
    const found = placeAt(target);
    if (!found) return;
    const { id, place, here } = found;
    columnRef.current = "verb" in place ? OVERRIDE_VERBS.indexOf(place.verb) + 1 : 0;
    goTo(id);

    const row = target.closest<HTMLElement>("[data-row]")?.dataset.row;
    if (row) return setRows(place, row as SectionAction);

    const set = target.closest<HTMLElement>("[data-set]")?.dataset.set;
    if (set && pointerRef.current === "mouse") return setPlace(place, set as CellAction);

    const opener = target.closest("[data-more]") ?? ("verb" in place ? here : null);
    if (opener && menuWasRef.current !== id) openMenu(id, below(opener));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const found = placeAt(event.target);
    if (!found?.here) return;
    if (
      ["Enter", " ", "ContextMenu"].includes(event.key) ||
      (event.shiftKey && event.key === "F10")
    ) {
      event.preventDefault();
      openMenu(found.id, below(found.here));
      return;
    }
    const key = { name: event.key, ctrl: event.ctrlKey || event.metaKey };
    const next = nextPlace(rows, found.id, key, columnRef.current);
    if (!next) return;
    event.preventDefault();
    columnRef.current = next.column;
    goTo(next.id);
  };

  return (
    <div
      className="contents"
      // These menus answer a right-click here, so neither the page's nor the desktop app's opens.
      onContextMenu={(event) => {
        event.preventDefault();
        const found = placeAt(event.target);
        if (found) openMenu(found.id, menuPoint(event));
      }}
    >
      <div
        ref={gridRef}
        role="grid"
        aria-label={P.grid}
        aria-busy={disabled}
        data-testid="permission-matrix"
        className="relative min-h-0 flex-1 scroll-pt-11 overflow-x-hidden overflow-y-auto overscroll-contain text-sm"
        onPointerDownCapture={(event) => {
          pointerRef.current = event.pointerType;
          // A press closes an open menu before its click, which must not open the same one again.
          menuWasRef.current = menu?.id ?? null;
        }}
        onMouseDown={(event) => {
          // The place takes the focus (goTo), not the button in it.
          if ((event.target as Element).closest("[data-set], [data-row], [data-more]")) {
            event.preventDefault();
          }
        }}
        onClick={onClick}
        onKeyDown={onKeyDown}
      >
        <div
          role="row"
          className={`${COLUMNS} sticky top-0 z-10 min-h-row border-b border-line bg-surface text-xs font-medium text-ink-muted`}
        >
          <div role="columnheader">{P.section}</div>
          {OVERRIDE_VERBS.map((verb) => {
            const id = placeId({ kind: "column", verb });
            return (
              <div key={verb} role="columnheader" className="flex justify-center">
                <button
                  type="button"
                  data-nav={id}
                  tabIndex={id === stop ? 0 : -1}
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === id}
                  className="group/heading flex min-h-mini cursor-pointer items-center gap-1 rounded-md transition-colors duration-fast hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink sm:px-2"
                >
                  {VERB_LABELS[verb]}
                  <span className="opacity-60 transition-opacity duration-fast group-hover/heading:opacity-100 group-aria-expanded/heading:opacity-100 max-sm:hidden">
                    <Chevron open={menu?.id === id} size={10} />
                  </span>
                </button>
              </div>
            );
          })}
          <div role="columnheader">
            <span className="sr-only">{P.actions}</span>
          </div>
        </div>
        {groups.length === 0 ? (
          <div role="row">
            <div role="gridcell" className="p-pad">
              {empty}
            </div>
          </div>
        ) : null}
        {groups.map((group) => {
          const id = placeId({ kind: "group", group: group.key });
          return (
            <div key={group.key} role="rowgroup">
              <div
                role="row"
                data-of={id}
                className={`${COLUMNS} group/row min-h-mini border-b border-line bg-surface-raised`}
              >
                <div
                  role="rowheader"
                  aria-colspan={5}
                  aria-haspopup="menu"
                  data-nav={id}
                  tabIndex={id === stop ? 0 : -1}
                  className={`${NAME} col-span-5 text-xs font-semibold tracking-wide text-ink-muted uppercase`}
                >
                  {group.label}
                </div>
                <RowActions name={group.label}>
                  <RowButton action="read" name={group.label} hint={P.groupReadHint}>
                    {P.groupReadOnly}
                  </RowButton>
                  <RowButton action="hide" name={group.label} hint={P.groupHideHint}>
                    {P.hide}
                  </RowButton>
                  {group.modules.some((module) => changed.has(module)) ? (
                    <RowButton action="reset" name={group.label} hint={P.resetGroup} />
                  ) : null}
                </RowActions>
              </div>
              {group.modules.map((module) => (
                <SectionRow
                  key={module}
                  draft={draft}
                  module={module}
                  changed={changed.has(module)}
                  stop={stop}
                />
              ))}
            </div>
          );
        })}
      </div>
      {menu ? (
        <PermissionMenu
          key={`${menu.id} ${menu.at.x} ${menu.at.y}`}
          at={menu.at}
          place={placeFrom(menu.id)!}
          draft={draft}
          groups={groups}
          container={menu.container}
          onClose={() => setMenu(null)}
          onSet={setPlace}
          onRows={setRows}
        />
      ) : null}
    </div>
  );
}

function SectionRow({
  draft,
  module,
  changed,
  stop,
}: {
  draft: Draft;
  module: OverridableModule;
  changed: boolean;
  stop: string;
}) {
  const id = placeId({ kind: "section", module });
  const label = SECTION_LABELS[module];
  return (
    <div
      role="row"
      data-of={id}
      className={`${COLUMNS} group/row min-h-row border-b border-line transition-colors duration-fast hover:bg-surface-raised`}
    >
      <div
        role="rowheader"
        aria-haspopup="menu"
        data-nav={id}
        data-hint={label}
        data-hint-if-cut=""
        tabIndex={id === stop ? 0 : -1}
        className={`${NAME} gap-1 pr-1 ${
          isReadDenied(draft.choices, module) ? "text-ink-muted" : "text-ink"
        }`}
      >
        <span data-cut="" className="min-w-0 max-sm:wrap-anywhere sm:truncate">
          {label}
        </span>
        {changed ? (
          <span
            data-hint={P.changed}
            className="flex size-4 shrink-0 items-center justify-center text-accent"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            <span className="sr-only">{P.changed}</span>
          </span>
        ) : null}
      </div>
      {OVERRIDE_VERBS.map((verb) => {
        const nav = placeId({ kind: "cell", module, verb });
        return (
          <PermissionCell
            key={verb}
            module={module}
            verb={verb}
            nav={nav}
            current={nav === stop}
            {...cellState(draft, module, verb)}
          />
        );
      })}
      <RowActions name={label}>
        <RowButton action="full" name={label} hint={P.fullHint}>
          {P.full}
        </RowButton>
        <RowButton action="read" name={label} hint={P.readHint}>
          {P.readShort}
        </RowButton>
        <RowButton action="hide" name={label} hint={P.hideHint}>
          {P.hide}
        </RowButton>
        {changed ? <RowButton action="reset" name={label} hint={P.resetSection} /> : null}
      </RowActions>
    </div>
  );
}
