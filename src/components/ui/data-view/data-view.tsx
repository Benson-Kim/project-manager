"use client";

import {
  actions as actionsMessages,
  datasheet as datasheetMessages,
  feedback as feedbackMessages,
  list as listMessages,
  pageHistory as pageHistoryMessages,
} from "@/lib/messages/common";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  clampRowHeight,
  moveKey,
  normalizeLayout,
  orderColumns,
  type ListLayout,
} from "@/lib/list-layout";
import { optionColor, type LookupListKey, type OptionColor } from "@/lib/lookup-lists";
import { selectAllState, toggleAll } from "./selection";
import {
  DEFAULT_PAGE_SIZE,
  resolveSort,
  totalPages,
  type SortDir,
  type ViewMode,
} from "@/lib/list-params";
import { createStep, editStep, recordKey } from "@/lib/undo/steps";
import { usePageHistory } from "../../undo/page-history";
import { useAnnouncer } from "../announcer";
import { useLookupLists } from "../lookup-lists";
import { EmptyState } from "../states";
import { useToast } from "../toast";
import { AnchorSlot } from "@/modules/cross-links/components/anchor-slot";
import { TONES } from "../tones";
import { TableLayoutDialog, type TableLayoutProps } from "./table-layout-dialog";
import {
  CELL_WIDTH,
  cellWidthKind,
  DEFAULT_ROW_HEIGHT,
  rowHeightVar,
  rowLines,
  failureMessage,
  isEditableTarget,
  keepsOnOneLine,
  rowSaveQueue,
  type CellSaveResult,
} from "./datasheet";
import {
  DatasheetAddRow,
  DatasheetCell,
  HeaderCell,
  IconButton,
  ResizeHandle,
  cellClass,
  editableCellClass,
  headerCellClass,
} from "./datasheet-cells";
import { ClampedCell } from "./cell-clamp";
import { ListEditorDialog } from "./list-editor-dialog";
import { ListPager } from "./list-pager";
import { saveListLayout, saveViewPreference } from "./save-view-preference";
import { headerSort, sortTokenOf } from "./sorting";
import { StickyScrollbar } from "./sticky-scrollbar";
import { priorityClass, rowSelectionLabel, type DataViewColumn, type DataViewProps } from "./types";
import { useListUrlState } from "./use-list-url-state";
import { notifySaved } from "@/lib/cross-window";
import { FULLSCREEN_FRAME, useFullscreen } from "@/components/shell/use-fullscreen";
import { usePrintWhenReady } from "../print-button";
import { MenuButton, MenuSeparator, MoreMenu } from "../menu";
import { GridIcon, ListIcon, Segmented } from "../segmented";
import { usePrintFit } from "../use-print-fit";

/** A row's optimistic-concurrency version, when the module carries one. */
function rowVersion(row: unknown): number | null {
  const value = (row as { RowVer?: unknown } | null)?.RowVer;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The saved rows a freshly served page has not caught up with. A refresh fired by one save can
 * answer after the next save has already been written, so dropping every saved row on any new
 * page would put the value from before that save back on the screen. A row is kept until the
 * server sends it at the version its save returned, or later.
 */
function rowsStillAhead<Row>(
  saved: Map<string | number, Row>,
  rows: Row[],
  getRowId: (row: Row) => string | number,
): Map<string | number, Row> {
  if (!saved.size) return saved;
  const ahead = new Map<string | number, Row>();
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

const MOBILE_MEDIA_QUERY = "(max-width: 767px)";

function subscribeMobileViewport(onStoreChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const media = window.matchMedia(MOBILE_MEDIA_QUERY);
  media.addEventListener("change", onStoreChange);
  return () => media.removeEventListener("change", onStoreChange);
}

function getMobileViewportSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

function getMobileViewportServerSnapshot(): boolean {
  return false;
}

function ColumnSettingsDialog({
  render,
  ...dialog
}: TableLayoutProps & { render: (dialog: TableLayoutProps) => ReactNode }) {
  return render(dialog);
}

/**
 * The ONE list component (ADR-0006): grid/list toggle (persisted per user per
 * module + URL-synced), server-side paging, selection + bulk bar, roving
 * keyboard navigation, empty/zero-result states. Server Components fetch the
 * page and pass rows down — this component never fetches data.
 *
 * Datasheet mode (ADR-0023, `datasheet` prop): in list view the table is an
 * Access-style grid — editable cells save on Enter/blur through the module's
 * update action, a persistent new-entry row adds records, and list-bound
 * columns carry a caret that opens the dropdown-list editor (Admins, ADR-0022)
 * — so does "Edit list…" at the end of every list-bound select. Coloured values
 * tint their cells; lists set to colour rows tint the whole row (migration 020).
 * In list view every table's layout can be changed — drag a header to move it,
 * drag its edge to resize it, drag a row's bottom edge for the row height, or
 * use the "Table layout" dialog — and it is kept per user per module.
 */
export function DataView<Row>({
  moduleKey,
  rows,
  totalCount,
  page,
  pageSize = DEFAULT_PAGE_SIZE,
  initialView,
  initialLayout,
  rowTone,
  getRowId,
  getRowLabel,
  renderCard,
  columns,
  sort,
  onOpen,
  bulkActions,
  datasheet,
  renderToolbar,
  empty,
  filtersActive = false,
  moreItems,
  columnSettings,
}: DataViewProps<Row>) {
  const router = useRouter();
  const { searchParams, update } = useListUrlState();
  const { announce } = useAnnouncer();
  const pageHistory = usePageHistory();
  const { toast } = useToast();
  const { canEdit: canEditLists, lists } = useLookupLists();
  const [selected, setSelected] = useState<Array<string | number>>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const pressedRow = useRef<number | null>(null);
  // The table's scroll box, mirrored by the sticky horizontal scrollbar.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const fullPage = useFullscreen();
  usePrintFit(scrollerRef);
  // ?print=all: the page sent every row, so print them, then go back to the page that was open.
  const printingAll = searchParams.get("print") === "all";
  const keptPage = page > 1 ? String(page) : null;
  usePrintWhenReady(printingAll, () => update({ print: null, page: keptPage }));
  // Rows the datasheet saved since the server last sent this page (new RowVer),
  // so a second edit before the refresh lands doesn't conflict.
  const [saved, setSaved] = useState<Map<string | number, Row>>(() => new Map());
  const [editingList, setEditingList] = useState<{ list: LookupListKey; column: string } | null>(
    null,
  );
  const [layout, setLayout] = useState<ListLayout | null>(initialLayout ?? null);
  // The latest layout for saving at the end of a resize gesture (no stale closure).
  const layoutRef = useRef(layout);
  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);
  const savingRef = useRef<Promise<unknown>>(Promise.resolve());
  const [arranging, setArranging] = useState(false);
  const [drag, setDrag] = useState<{ key: string; over: string | null } | null>(null);
  const shownColumns = orderColumns(columns, layout?.order);
  const rowHeight = layout?.rowHeight ?? DEFAULT_ROW_HEIGHT;
  // Track previous rows identity to reset activeIndex on page/search changes
  // (React-recommended setState-during-render pattern — not an effect).
  const [prevRows, setPrevRows] = useState(rows);

  const isMobileViewport = useSyncExternalStore(
    subscribeMobileViewport,
    getMobileViewportSnapshot,
    getMobileViewportServerSnapshot,
  );
  const [explicitView, setExplicitView] = useState<ViewMode | null>(null);
  const urlView = searchParams.get("view");
  const hasUrlView = urlView === "grid" || urlView === "list";
  const defaultView: ViewMode =
    isMobileViewport && !printingAll && !explicitView ? "grid" : initialView;
  const view: ViewMode = hasUrlView ? urlView : (explicitView ?? defaultView);
  // The order the server actually used: the URL's column when this module
  // offers it, else the module's default — the same resolution its page makes
  // before it calls the proc (resolveSort).
  const currentSort = resolveSort(sort, {
    sort: searchParams.get("sort"),
    dir: searchParams.get("dir"),
  });
  const pages = totalPages(totalCount, pageSize);
  const hasQuery =
    Boolean(searchParams.get("q")) || Boolean(searchParams.get("filter")) || filtersActive;
  const sheet = view === "list" ? datasheet : undefined;

  useEffect(() => {
    announce(feedbackMessages.resultsAnnouncement(rows.length, totalCount));
    // Announce whenever the visible result set changes.
  }, [announce, rows.length, totalCount]);

  // P1 fix: reset active index whenever the row set identity changes (search,
  // filter, page) so keyboard nav always starts from a valid index.
  // React-recommended setState-during-render pattern (avoids cascading renders).
  if (prevRows !== rows) {
    setPrevRows(rows);
    setActiveIndex(0);
    setSaved((current) => rowsStillAhead(current, rows, getRowId));
  }

  const shownRows = saved.size ? rows.map((row) => saved.get(getRowId(row)) ?? row) : rows;

  const setView = useCallback(
    (next: ViewMode) => {
      setExplicitView(next);
      const apply = () => update({ view: next });
      // View Transitions API for the grid<->list morph (ADR-0007), CSS-free fallback.
      if ("startViewTransition" in document) {
        (
          document as Document & { startViewTransition: (cb: () => void) => void }
        ).startViewTransition(apply);
      } else {
        apply();
      }
      // Persist server-side (proc + cookie fallback) — fire and forget.
      void saveViewPreference({ moduleKey, viewMode: next }).catch(() => undefined);
    },
    [moduleKey, update],
  );

  const toggleSelected = useCallback((id: string | number) => {
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );
  }, []);

  const clearSelection = useCallback(() => setSelected([]), []);

  const shownIds = shownRows.map(getRowId);
  const allState = selectAllState(selected, shownIds);
  const toggleAllShown = () => setSelected((current) => toggleAll(current, shownIds));

  /** Asks the proc for a new order; the page reloads with it (page 1 again). */
  const sortBy = (column: DataViewColumn<Row>, dir: SortDir) => {
    update({ sort: sortTokenOf(column), dir });
    announce(listMessages.sortAnnouncement(column.header, dir));
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (shownRows.length === 0) return;
    // Keys typed into a cell, select or button belong to that control.
    if (isEditableTarget(event.target as HTMLElement)) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, shownRows.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      const row = shownRows[activeIndex];
      if (row && onOpen) onOpen(row);
    } else if (event.key === " " && bulkActions) {
      event.preventDefault();
      const row = shownRows[activeIndex];
      if (row) toggleSelected(getRowId(row));
    } else if (event.key === "Escape") {
      clearSelection();
    }
  };

  useEffect(() => {
    // Keep the active row visible while arrowing through the list. A row pressed with the pointer
    // is left where it is: scrolling under the press moves it onto something else.
    const pressed = pressedRow.current;
    pressedRow.current = null;
    if (pressed === activeIndex) return;
    const active = containerRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const [rowSaves] = useState(() => rowSaveQueue<Row>());
  const saveCell = async (
    row: Row,
    column: DataViewColumn<Row>,
    value: string,
    extra?: Record<string, string>,
  ): Promise<CellSaveResult> => {
    let conflicted = false;
    const saved = await rowSaves(getRowId(row), row, (latest) =>
      writeCell(latest, column, value, extra, () => {
        conflicted = true;
      }),
    );
    return saved || (conflicted ? "conflict" : false);
  };

  const writeCell = async (
    row: Row,
    column: DataViewColumn<Row>,
    value: string,
    extra?: Record<string, string>,
    onConflict?: () => void,
  ): Promise<Row | null> => {
    if (!sheet || !column.edit) return null;
    const edit = column.edit;
    const result = await (extra
      ? sheet.saveCell(row, edit.field, value, extra)
      : sheet.saveCell(row, edit.field, value));
    if (!result.ok) {
      if (result.error.code === "CONFLICT") onConflict?.();
      toast({ variant: "error", title: failureMessage(result.error, column.header) });
      return null;
    }
    const id = getRowId(row);
    const show = (next: Row) => setSaved((current) => new Map(current).set(id, next));
    const written = { ...row, ...result.data };
    show(written);
    const cellValues = (of: Row) => ({ [edit.field]: edit.value(of), ...edit.extra?.(of) });
    const before = cellValues(row);
    const after = { ...before, [edit.field]: value, ...extra };
    if (Object.keys(after).some((key) => before[key] !== after[key])) {
      pageHistory.record(
        editStep({
          label: column.header,
          key: recordKey(moduleKey, id),
          row,
          saved: result.data,
          before,
          after,
          book: pageHistory.book,
          current: cellValues,
          write: (latest, values) => {
            const { [edit.field]: typed, ...beside } = values;
            return edit.extra
              ? sheet.saveCell(latest, edit.field, String(typed), beside as Record<string, string>)
              : sheet.saveCell(latest, edit.field, String(typed));
          },
          onSaved: show,
        }),
      );
    }
    announce(datasheetMessages.saved(column.header));
    router.refresh();
    notifySaved();
    return written;
  };

  const addEntry = async (values: Record<string, string>) => {
    const addRow = sheet!.addRow!;
    const result = await addRow.add(values);
    if (result.ok) {
      const undo = addRow.undo;
      if (undo && result.data && typeof result.data === "object") {
        pageHistory.record(
          createStep({
            label: pageHistoryMessages.newRow,
            created: result.data,
            keyOf: (created) => recordKey(moduleKey, undo.id(created)),
            book: pageHistory.book,
            remove: undo.remove,
            add: () => addRow.add(values),
          }),
        );
      }
      announce(datasheetMessages.added);
      router.refresh();
      notifySaved();
    } else {
      toast({ variant: "error", title: failureMessage(result.error) });
    }
    return result;
  };

  /** Stores a layout (null = the module's default) and shows it. */
  const saveLayout = (next: ListLayout | null) => {
    const stored = normalizeLayout(
      columns.map((column) => column.key),
      next,
    );
    setLayout(stored);
    layoutRef.current = stored;
    // One save at a time, in order: two quick arrow-key steps must not land out of order.
    // A refused save used to be swallowed, so a column that sprang back read as
    // "reordering does not work" with nothing to report. The layout on screen is already the new one, so the toast
    // says what will not outlast the page rather than undoing the gesture.
    savingRef.current = savingRef.current
      .then(() => saveListLayout({ moduleKey, layout: stored }))
      .then((saved) => {
        if (!saved) toast({ variant: "error", title: datasheetMessages.layoutNotSaved });
      })
      .catch(() => toast({ variant: "error", title: datasheetMessages.layoutNotSaved }));
  };

  const applyColumnOrder = (keys: string[]) => {
    saveLayout({ ...layoutRef.current, order: keys });
    announce(datasheetMessages.columnsArranged);
  };

  /** Drops the dragged header onto `target`: the dragged column takes its place. */
  const dropColumn = (target: string) => {
    const dragged = drag?.key;
    setDrag(null);
    if (!dragged || dragged === target) return;
    const keys = shownColumns.map((column) => column.key);
    applyColumnOrder(moveKey(keys, keys.indexOf(dragged), keys.indexOf(target)));
  };

  /**
   * A live resize (drag or arrow keys) — stored by commitLayout when the gesture ends. The ref is
   * updated here, not only by the effect, because a key-up can commit before the effect runs.
   */
  const showLayout = (next: ListLayout) => {
    layoutRef.current = next;
    setLayout(next);
  };
  const resizeColumn = (key: string, width: number) =>
    showLayout({
      ...layoutRef.current,
      widths: { ...layoutRef.current?.widths, [key]: width },
    });
  const resizeRows = (height: number) =>
    showLayout({ ...layoutRef.current, rowHeight: clampRowHeight(height) });
  const commitLayout = () => saveLayout(layoutRef.current);

  /** A resized column's fixed width (header, cells and new-entry row alike). */
  const columnStyle = (column: DataViewColumn<Row>): React.CSSProperties | undefined => {
    const width = layout?.widths?.[column.key];
    return width ? { width, minWidth: width, maxWidth: width } : undefined;
  };

  /**
   * A row's colour: the module's own rule first (e.g. an overdue to-do), then
   * its value in the first column — in display order — whose list colours rows.
   */
  const toneOf = (row: Row): OptionColor | null => {
    const own = rowTone?.(row);
    if (own) return own;
    for (const column of shownColumns) {
      const list = column.edit?.list ? lists[column.edit.list] : undefined;
      if (list?.tintRows) {
        const color = optionColor(list, column.edit!.value(row));
        if (color) return color;
      }
    }
    return null;
  };

  const editList =
    canEditLists && sheet
      ? (list: LookupListKey, column: string) => setEditingList({ list, column })
      : undefined;

  // Nothing added yet. With a new-entry row the toolbar stays, in every view: on a phone the
  // grid opens first, and the toolbar is the way to the list, its row and the page's tools.
  const neverAdded = totalCount === 0 && !hasQuery;
  if (neverAdded && !datasheet?.addRow) {
    return <>{empty}</>;
  }

  const rowLabel = (row: Row) => (getRowLabel ? getRowLabel(row) : String(getRowId(row)));

  const layoutDialog: TableLayoutProps = {
    columns: shownColumns,
    rowHeight,
    open: arranging,
    onOpenChange: setArranging,
    onApply: ({ order, rowHeight: height }) => {
      saveLayout({
        ...layoutRef.current,
        order,
        rowHeight: height === DEFAULT_ROW_HEIGHT ? undefined : height,
      });
      announce(datasheetMessages.layoutSaved);
    },
    onReset: () => {
      saveLayout(null);
      announce(datasheetMessages.layoutSaved);
    },
  };

  // The tools a list needs less often, behind ⋮: Table layout or Columns, Full screen, Print, then
  // the module's own (renderToolbar's second argument, for a bar that adds its own in between).
  const menuItems = (
    <>
      {view === "list" || columnSettings ? (
        <MenuButton testId="table-layout" onClick={() => setArranging(true)}>
          {columnSettings?.label ?? datasheetMessages.tableLayout}
        </MenuButton>
      ) : null}
      <MenuButton testId={`${moduleKey}-fullscreen`} onClick={() => void fullPage.toggle()}>
        {fullPage.label}
      </MenuButton>
      <MenuButton
        testId={`${moduleKey}-print`}
        onClick={() => update({ print: "all", page: keptPage })}
      >
        {listMessages.print}
      </MenuButton>
      {moreItems ? (
        <>
          <MenuSeparator />
          {moreItems}
        </>
      ) : null}
    </>
  );

  // Modules place this at the end of their toolbar (renderToolbar): List / Grid, then ⋮.
  const viewToggle = (
    <div className="ml-auto flex shrink-0 items-center gap-2 print:hidden">
      <Segmented
        label={listMessages.viewToggle}
        value={view}
        testId="view"
        onChange={setView}
        options={[
          { value: "list", label: listMessages.viewList, icon: <ListIcon /> },
          { value: "grid", label: listMessages.viewGrid, icon: <GridIcon /> },
        ]}
      />
      <MoreMenu testId="list-more">{menuItems}</MoreMenu>
    </div>
  );

  // The new-entry row is persistent: it stays under the data
  // with a search or filter active too — like Access's new-record row.
  const showTable = view === "list" && (shownRows.length > 0 || Boolean(sheet?.addRow));
  const actionsColumn = Boolean(sheet && (onOpen || sheet.addRow));

  return (
    <div
      data-testid="data-view"
      data-fit-frame={fullPage.active || undefined}
      className={
        fullPage.active
          ? `${FULLSCREEN_FRAME} flex flex-col gap-2 px-pad pb-pad`
          : "flex flex-col gap-2"
      }
    >
      {renderToolbar ? (
        renderToolbar(viewToggle, menuItems, view)
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-ink-muted" data-testid="result-count">
            {feedbackMessages.resultsAnnouncement(rows.length, totalCount)}
          </p>
          {viewToggle}
        </div>
      )}

      {selected.length > 0 && bulkActions ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-accent bg-accent-soft px-2 py-1 print:hidden">
          <p className="text-sm font-medium text-ink">
            {listMessages.selectedCount(selected.length)}
          </p>
          <div className="flex items-center gap-2">
            {bulkActions(selected, clearSelection)}
            {allState === "all" ? null : (
              <button
                type="button"
                onClick={toggleAllShown}
                className="min-h-control px-3 text-sm font-medium text-ink-muted"
              >
                {actionsMessages.selectAll}
              </button>
            )}
            <button
              type="button"
              onClick={clearSelection}
              className="min-h-control px-3 text-sm font-medium text-ink-muted"
            >
              {actionsMessages.clearSelection}
            </button>
          </div>
        </div>
      ) : null}

      {shownRows.length === 0 && !showTable ? (
        neverAdded ? (
          empty
        ) : (
          <EmptyState title={listMessages.zeroResultsTitle} body={listMessages.zeroResultsBody} />
        )
      ) : (
        <div ref={containerRef} onKeyDown={onKeyDown}>
          {view === "grid" ? (
            <ul
              data-testid="data-view-grid"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3"
            >
              {shownRows.map((row, index) => {
                const id = getRowId(row);
                const numericId =
                  typeof id === "number" ? id : /^[1-9]\d*$/.test(String(id)) ? Number(id) : null;
                const anchorKey = numericId !== null ? `row:${numericId}` : null;
                const anchorLabel = getRowLabel?.(row) ?? String(id);
                const selectLabel = rowSelectionLabel(row, getRowLabel) ?? String(id);
                return (
                  <li
                    key={id}
                    id={anchorKey ? `cl-${anchorKey}` : undefined}
                    data-active={index === activeIndex || undefined}
                    onPointerDown={() => (pressedRow.current = index)}
                    data-cl-anchor={anchorKey ? "record" : undefined}
                    data-cl-anchor-key={anchorKey ?? undefined}
                    data-cl-entity-id={numericId ?? undefined}
                    data-cl-anchor-label={anchorKey ? anchorLabel : undefined}
                  >
                    <DataRowShell
                      index={index}
                      activeIndex={activeIndex}
                      selectable={Boolean(bulkActions)}
                      selectLabel={selectLabel}
                      selected={selected.includes(id)}
                      onToggleSelect={() => toggleSelected(id)}
                      onOpen={onOpen ? () => onOpen(row) : undefined}
                      onFocus={() => setActiveIndex(index)}
                      className={`rounded-lg border border-line bg-surface-raised p-pad ${bulkActions ? "pr-10" : ""}`}
                    >
                      {renderCard(row)}
                      {anchorKey ? (
                        <AnchorSlot
                          anchorKind="record"
                          anchorKey={anchorKey}
                          entityId={numericId}
                          className="mt-2"
                        />
                      ) : null}
                    </DataRowShell>
                  </li>
                );
              })}
            </ul>
          ) : (
            // `relative`: absolutely positioned descendants (sr-only labels) belong to this
            // scroller, not to <main> — else a wide table stretches the whole page.
            // A horizontal scroller also captures vertical stickiness, so the table scrolls in
            // its own box (at most one screen under the app header) and the header row sticks
            // to it; scroll-pt keeps arrowed rows clear of it.
            // That box puts its own horizontal scrollbar a screen down, so StickyScrollbar
            // mirrors it within reach and is the only one shown:
            // the box's own bar (--hbar tall, measured by StickyScrollbar) hangs below the
            // clip, while wheel, touch and keyboard still scroll the box. `clip`, unlike
            // `hidden`, makes no scroll container, so the bar below still sticks to the page;
            // `flow-root` keeps the negative margin inside the clip instead of pulling the bar
            // up over the hidden one.
            <>
              <div
                data-testid="data-view-clip"
                className="flow-root overflow-clip print:overflow-visible"
              >
                <div
                  ref={scrollerRef}
                  data-testid="data-view-scroller"
                  data-print-fit
                  className="relative max-h-[var(--fit-h,calc(100dvh-5rem))] scroll-pt-10 overflow-auto mb-[calc(var(--hbar,0px)*-1)] print:mb-0 print:max-h-none print:overflow-visible"
                >
                  <table
                    data-testid="data-view-table"
                    data-print-table
                    style={
                      {
                        "--row-h": rowHeightVar(layout?.rowHeight),
                        "--cell-lines": rowLines(layout?.rowHeight),
                      } as React.CSSProperties
                    }
                    className="w-full border-collapse border border-line text-sm"
                  >
                    <thead className="sticky top-0 z-20 print:static">
                      <tr>
                        {bulkActions ? (
                          <th className={`w-10 ${headerCellClass} px-2 print:hidden`}>
                            <SelectAllBox
                              state={allState}
                              disabled={shownIds.length === 0}
                              onToggle={toggleAllShown}
                            />
                          </th>
                        ) : null}
                        {shownColumns.map((col, index) => {
                          const order = headerSort(col, sort, currentSort);
                          return (
                            <HeaderCell
                              key={col.key}
                              column={col}
                              canEditLists={Boolean(sheet) && canEditLists}
                              onEditList={(list, column) => setEditingList({ list, column })}
                              sort={order}
                              onSort={order ? () => sortBy(col, order.next) : undefined}
                              resize={{
                                width: layout?.widths?.[col.key],
                                onResize: (width) => resizeColumn(col.key, width),
                                onCommit: commitLayout,
                                atTableEdge: !actionsColumn && index === shownColumns.length - 1,
                              }}
                              drag={{
                                dragging: drag?.key === col.key,
                                over:
                                  Boolean(drag) && drag?.over === col.key && drag.key !== col.key,
                                onStart: () => setDrag({ key: col.key, over: null }),
                                onOver: () =>
                                  setDrag((current) =>
                                    current && current.over !== col.key
                                      ? { ...current, over: col.key }
                                      : current,
                                  ),
                                onDrop: () => dropColumn(col.key),
                                onEnd: () => setDrag(null),
                              }}
                            />
                          );
                        })}
                        {actionsColumn ? (
                          <th
                            className={`w-20 ${headerCellClass} px-2.5 text-left font-medium text-ink-muted print:hidden`}
                          >
                            <span className="sr-only">{datasheetMessages.actions}</span>
                          </th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {shownRows.map((row, index) => {
                        const id = getRowId(row);
                        const editable = Boolean(sheet?.canEditRow(row));
                        const tone = toneOf(row);
                        // Access-style row height: the first cell's bottom edge resizes every row
                        // (pointer only; the Table layout dialog is the keyboard way). It straddles
                        // the edge, except on the last row: below the table it would make the box
                        // scroll a few pixels and show a vertical scrollbar on a short list.
                        const lastRow = index === shownRows.length - 1;
                        const rowHandle = (
                          <ResizeHandle
                            label={datasheetMessages.resizeRows}
                            orientation="horizontal"
                            value={layout?.rowHeight}
                            estimate={rowHeight}
                            onResize={resizeRows}
                            onCommit={commitLayout}
                            measure={() => rowHeight}
                            focusable={false}
                            className={`absolute left-0 z-10 w-full cursor-row-resize ${lastRow ? "bottom-0 h-1" : "-bottom-1 h-2"}`}
                          />
                        );
                        const numericId =
                          typeof id === "number"
                            ? id
                            : /^[1-9]\d*$/.test(String(id))
                              ? Number(id)
                              : null;
                        const anchorKey = numericId !== null ? `row:${numericId}` : null;
                        const anchorLabel = getRowLabel?.(row) ?? String(id);
                        const selectLabel = rowSelectionLabel(row, getRowLabel) ?? String(id);
                        return (
                          <tr
                            key={id}
                            id={anchorKey ? `cl-${anchorKey}` : undefined}
                            data-active={index === activeIndex || undefined}
                            data-cl-anchor={anchorKey ? "record" : undefined}
                            data-cl-anchor-key={anchorKey ?? undefined}
                            data-cl-entity-id={numericId ?? undefined}
                            data-cl-anchor-label={anchorKey ? anchorLabel : undefined}
                            tabIndex={index === activeIndex ? 0 : -1}
                            onPointerDown={() => (pressedRow.current = index)}
                            onFocus={() => setActiveIndex(index)}
                            onClick={
                              onOpen
                                ? (e) => {
                                    // Clicks on a cell's control edit it; the rest of the row opens the record.
                                    if (!isEditableTarget(e.target as HTMLElement)) onOpen(row);
                                  }
                                : undefined
                            }
                            data-tone={tone ?? undefined}
                            className={`${onOpen ? "cursor-pointer" : ""} ${tone ? TONES[tone].fill : index === activeIndex ? "bg-surface-raised" : ""}`}
                          >
                            {bulkActions ? (
                              <td className={`relative w-10 ${cellClass} px-2 print:hidden`}>
                                <input
                                  type="checkbox"
                                  aria-label={selectLabel}
                                  checked={selected.includes(id)}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => toggleSelected(id)}
                                  className="size-6"
                                />
                                {rowHandle}
                              </td>
                            ) : null}
                            {shownColumns.map((col, colIndex) => {
                              const handle = !bulkActions && colIndex === 0 ? rowHandle : null;
                              const style = columnStyle(col);
                              const rendered = col.render(row);
                              const slotNode =
                                colIndex === 0 && anchorKey ? (
                                  <AnchorSlot
                                    anchorKind="record"
                                    anchorKey={anchorKey}
                                    entityId={numericId}
                                    className="ms-1.5 align-middle"
                                  />
                                ) : null;
                              return editable && col.edit && (col.edit.editable?.(row) ?? true) ? (
                                <td
                                  key={col.key}
                                  style={style}
                                  className={`relative ${editableCellClass} ${style ? "" : CELL_WIDTH[cellWidthKind(col.edit)]} ${priorityClass[col.priority]}`}
                                >
                                  <DatasheetCell
                                    row={row}
                                    editor={col.edit}
                                    label={datasheetMessages.cellLabel(col.header, rowLabel(row))}
                                    header={col.header}
                                    onSave={(value, extra) => saveCell(row, col, value, extra)}
                                    onEditList={
                                      col.edit.list && editList
                                        ? () => editList(col.edit!.list!, col.header)
                                        : undefined
                                    }
                                  />
                                  {slotNode}
                                  {handle}
                                </td>
                              ) : (
                                <td
                                  key={col.key}
                                  style={style}
                                  className={`relative ${cellClass} ${keepsOnOneLine(rendered) ? "whitespace-nowrap" : `whitespace-pre-line ${style ? "wrap-anywhere" : "wrap-break-word"}`} ${priorityClass[col.priority]}`}
                                >
                                  {col.clamp ||
                                  col.edit?.kind === "rich" ||
                                  (typeof rendered === "string" &&
                                    rendered !== "" &&
                                    !keepsOnOneLine(rendered)) ? (
                                    <ClampedCell
                                      name={{ column: col.header, row: rowLabel(row) }}
                                      rich={col.edit?.kind === "rich"}
                                    >
                                      {rendered}
                                    </ClampedCell>
                                  ) : (
                                    rendered
                                  )}
                                  {slotNode}
                                  {handle}
                                </td>
                              );
                            })}
                            {actionsColumn ? (
                              <td className={`${cellClass} print:hidden`}>
                                {onOpen ? (
                                  <IconButton
                                    label={datasheetMessages.open(rowLabel(row))}
                                    onClick={() => onOpen(row)}
                                  >
                                    <path d="M6 3h7v7M13 3L5 11" />
                                  </IconButton>
                                ) : null}
                              </td>
                            ) : null}
                          </tr>
                        );
                      })}
                      {sheet?.addRow ? (
                        <DatasheetAddRow
                          columns={shownColumns}
                          hasSelectColumn={Boolean(bulkActions)}
                          columnStyle={columnStyle}
                          onAdd={addEntry}
                          onEditList={editList}
                        />
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
              <StickyScrollbar targetRef={scrollerRef} />
            </>
          )}
        </div>
      )}

      {printingAll ? null : <ListPager page={page} pages={pages} />}

      {columnSettings ? (
        <ColumnSettingsDialog render={columnSettings.render} {...layoutDialog} />
      ) : (
        <TableLayoutDialog {...layoutDialog} />
      )}

      {editingList ? (
        <ListEditorDialog
          listKey={editingList.list}
          column={editingList.column}
          open
          onOpenChange={(open) => {
            if (!open) setEditingList(null);
          }}
        />
      ) : null}
    </div>
  );
}

function SelectAllBox({
  state,
  disabled,
  onToggle,
}: {
  state: ReturnType<typeof selectAllState>;
  disabled: boolean;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={actionsMessages.selectAll}
      checked={state === "all"}
      disabled={disabled}
      onChange={onToggle}
      className="size-6"
    />
  );
}

function DataRowShell({
  index,
  activeIndex,
  selectable,
  selectLabel,
  selected,
  onToggleSelect,
  onOpen,
  onFocus,
  className,
  children,
}: {
  index: number;
  activeIndex: number;
  selectable: boolean;
  selectLabel: string;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen?: () => void;
  onFocus: () => void;
  className: string;
  children: React.ReactNode;
}) {
  const contentId = useId();
  const box = `relative w-full text-left ${selected ? "ring-2 ring-accent" : ""} ${className}`;
  // An openable card is a box with a full-size <button> behind its content, named by that
  // content. Keyboard users still open it with Enter/Space (WCAG 2.1 SC 2.1.1), and a link in
  // the card (a project's name) stays a real link rather than a control nested in a button
  // (axe nested-interactive). A click on the link follows the link, not the card.
  const card = onOpen ? (
    <div
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("a")) return;
        onFocus();
        onOpen();
      }}
      className={`cursor-pointer ${box}`}
    >
      <button
        type="button"
        aria-labelledby={contentId}
        tabIndex={index === activeIndex ? 0 : -1}
        onFocus={onFocus}
        className="absolute inset-0 cursor-pointer rounded-[inherit]"
      />
      <div id={contentId} className="relative">
        {children}
      </div>
    </div>
  ) : (
    <div tabIndex={index === activeIndex ? 0 : -1} onFocus={onFocus} className={box}>
      {children}
    </div>
  );
  if (!selectable) return card;
  // The checkbox sits over the card as a sibling: a control nested inside the
  // card's <button> is not reliably announced or operable (axe nested-interactive).
  return (
    <div className="relative w-full">
      {card}
      <input
        type="checkbox"
        aria-label={selectLabel}
        checked={selected}
        onClick={(e) => e.stopPropagation()}
        onChange={onToggleSelect}
        className="absolute top-2 right-2 z-10 size-6"
      />
    </div>
  );
}
