"use client";

import { datasheet as datasheetMessages } from "@/lib/messages/common";
import {
  actions as actionsMessages,
  customColumns as customColumnsMessages,
} from "@/lib/messages/common";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-styles";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { failureMessage } from "@/components/ui/data-view/datasheet";
import {
  RowHeightField,
  type ColumnSettings,
  type TableLayoutProps,
} from "@/components/ui/data-view/table-layout-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { customCellField } from "@/lib/custom-columns/kinds";
import { MAX_REGISTER_COLUMNS, type RegisterColumn } from "@/lib/custom-columns/register";
import { moveKey, orderColumns } from "@/lib/list-layout";
import {
  NO_DRAFTS,
  asOpened,
  columnSteps,
  hasBlankName,
  moveAddedColumns,
  namesAfter,
  renamedBuiltIns,
  type ColumnDrafts,
  type ColumnsNow,
  type CustomColumnActionSet,
} from "./column-drafts";
import { AddedColumnDetails, ColumnRow, NewColumnFields } from "./column-settings-rows";

export type { CustomColumnActionSet } from "./column-drafts";

const M = requirementsMessages.columns;
const C = customColumnsMessages;

type OwnNames = ReturnType<typeof namesAfter>;

interface CustomColumnsProps extends Omit<ColumnsNow, "everyProject"> {
  /** The list of every project: no one space, so it has the viewer's own names and no added columns. */
  everyProject?: boolean;
  can: { create: boolean; update: boolean; delete: boolean };
  actions: CustomColumnActionSet;
  title?: string;
}

/**
 * A list's one dialog for its columns: their order, their names, the added ones and the row
 * height. Someone who may not change the columns gets the plain "Table layout" instead.
 */
export function customColumnSettings(props: CustomColumnsProps): ColumnSettings | undefined {
  const { can } = props;
  if (!can.create && !can.update && !can.delete) return undefined;
  return {
    label: M.open,
    render: (layout) => <CustomColumnsDialog {...props} layout={layout} />,
  };
}

/**
 * Order, names and added columns in one list, saved together. The order is the viewer's own; a
 * built-in column's name changes only its heading; up to five columns can be added, and one is
 * deleted with its values, which an administrator can restore. Where a person can reuse names
 * (`saveOwnNames`), saving a rename asks whether to use the names everywhere, also when the dialog
 * was closed before the save was done.
 */
function CustomColumnsDialog({
  layout,
  title = M.title,
  ...props
}: CustomColumnsProps & { layout: TableLayoutProps }) {
  const router = useRouter();
  const { toast } = useToast();
  const [asking, setAsking] = useState<OwnNames | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { saveOwnNames } = props.actions;

  const reuseEverywhere = () => {
    if (!saveOwnNames || !asking) return;
    startTransition(async () => {
      setError(null);
      const result = await saveOwnNames({ everywhere: true, names: asking });
      if (!result.ok) return setError(failureMessage(result.error));
      setAsking(null);
      toast({ variant: "success", title: C.everywhere.done });
      router.refresh();
      notifySaved();
    });
  };

  return (
    <>
      <Dialog
        open={layout.open}
        onOpenChange={layout.onOpenChange}
        title={title}
        description={
          props.everyProject ? C.everywhere.hint : props.projectId === null ? M.hintShared : M.hint
        }
        wide
      >
        {layout.open ? (
          <ColumnsEditor
            {...props}
            layout={layout}
            onRenamed={(names) => {
              setError(null);
              if (saveOwnNames) setAsking(names);
            }}
          />
        ) : null}
      </Dialog>
      <Dialog
        open={asking !== null && !layout.open}
        onOpenChange={(open) => !open && setAsking(null)}
        title={C.everywhere.title}
        description={C.everywhere.body}
      >
        <div data-testid="register-names-question">
          <p className="text-sm text-ink-muted">{C.everywhere.later}</p>
          <ErrorSummary message={error} />
          <DialogActions>
            <Button variant="secondary" disabled={pending} onClick={() => setAsking(null)}>
              {C.everywhere.no}
            </Button>
            <Button
              pending={pending}
              data-testid="register-names-question-yes"
              onClick={reuseEverywhere}
            >
              {C.everywhere.yes}
            </Button>
          </DialogActions>
        </div>
      </Dialog>
    </>
  );
}

function ColumnsEditor({
  layout,
  everyProject = false,
  can,
  actions,
  onRenamed,
  ...space
}: CustomColumnsProps & {
  layout: TableLayoutProps;
  /** Built-in names were saved: every name the list now has that is not a default one. */
  onRenamed: (names: OwnNames) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const now: ColumnsNow = { ...space, everyProject };
  const { builtIns, columns } = now;
  const { saveOwnNames } = actions;
  const [opened, setOpened] = useState(now);
  const [drafts, setDrafts] = useState<ColumnDrafts>(NO_DRAFTS);
  const [order, setOrder] = useState(() => layout.columns.map((column) => column.key));
  const [height, setHeight] = useState(layout.rowHeight);
  const [everywhere, setEverywhere] = useState(false);
  const [deleting, setDeleting] = useState<RegisterColumn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nextId = useRef(0);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const inTable = orderColumns(layout.columns, order);
  const keys = inTable.map((column) => column.key);
  const elsewhere = builtIns.filter((column) => !keys.includes(column.key));
  const ordered = keys.some((key, index) => layout.columns[index]?.key !== key);
  const addedBy = new Map(columns.map((column) => [customCellField(column.ColumnId), column]));
  const renamed = renamedBuiltIns(now, drafts);
  const names = namesAfter(now, drafts);
  const canAdd = can.create && !everyProject;

  const fail = (message: string) => {
    if (shown.current) setError(message);
    else toast({ variant: "error", title: message });
  };
  const refresh = () => {
    router.refresh();
    notifySaved();
  };

  const save = () =>
    startTransition(async () => {
      setError(null);
      if (hasBlankName(drafts)) return setError(C.nameRequired);
      let named = false;
      const asksFor = () => {
        if (named && !everywhere) onRenamed(names);
      };
      const stop = (result: ActionResult<unknown>) => {
        if (result.ok) return false;
        refresh();
        fail(failureMessage(result.error));
        asksFor();
        return true;
      };
      let current = asOpened(opened, now);
      if (ordered && can.update && columns.length > 1) {
        const ids = keys.flatMap((key) => addedBy.get(key)?.ColumnId ?? []);
        const moved = await moveAddedColumns(columns, ids, actions.moveColumn);
        if (stop(moved)) return;
        if (moved.ok) current = asOpened(opened, { ...now, columns: moved.data });
      }
      const steps = columnSteps(current, drafts, actions);
      for (const [index, step] of steps.entries()) {
        if (stop(await step.run())) return;
        setDrafts(step.saved);
        if (step.reopened) setOpened(step.reopened);
        if (renamed.length > 0 && index === (everyProject ? 0 : renamed.length - 1)) named = true;
      }
      if (everywhere && saveOwnNames) {
        if (stop(await saveOwnNames({ everywhere: true, names }))) return;
        toast({ variant: "success", title: C.everywhere.done });
      }
      if (ordered || height !== layout.rowHeight)
        layout.onApply({ order: keys, rowHeight: height });
      if (steps.length > 0 || everywhere || ordered) refresh();
      asksFor();
      layout.onOpenChange(false);
    });

  const rename = (key: string) => (name: string) =>
    setDrafts((all) => ({ ...all, names: { ...all.names, [key]: name } }));

  const row = (column: { key: string; header: string }, index: number | null) => {
    const builtIn = builtIns.find((each) => each.key === column.key);
    const added = addedBy.get(column.key);
    return (
      <ColumnRow
        key={column.key}
        place={index === null ? null : index + 1}
        header={column.header}
        name={builtIn || added ? (drafts.names[column.key] ?? column.header) : null}
        defaultName={builtIn?.name}
        testId={builtIn ? `register-label-${column.key}` : added ? "register-column" : undefined}
        move={
          index === null
            ? null
            : {
                first: index === 0,
                last: index === keys.length - 1,
                onUp: () => setOrder(moveKey(keys, index, index - 1)),
                onDown: () => setOrder(moveKey(keys, index, index + 1)),
              }
        }
        canRename={can.update}
        onRename={rename(column.key)}
        onDelete={added && can.delete ? () => setDeleting(added) : undefined}
      >
        {added ? (
          <AddedColumnDetails column={added} drafts={drafts} can={can} change={setDrafts} />
        ) : null}
      </ColumnRow>
    );
  };

  return (
    <>
      <form
        className="flex max-h-[70vh] flex-col gap-3"
        data-testid="register-columns-dialog"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className="text-sm text-ink-muted">
          {datasheetMessages.arrangeHint}
          {can.update && columns.length > 1 ? ` ${M.sharedOrder}` : ""}
        </p>
        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 py-0.5">
          <ol className="flex flex-col gap-2" data-testid="column-order-list">
            {inTable.map((column, index) => row(column, index))}
            {elsewhere.map((column) =>
              row(
                {
                  key: column.key,
                  header:
                    now.labels.find((label) => label.ColumnKey === column.key)?.Label ??
                    column.name,
                },
                null,
              ),
            )}
            {drafts.newColumns.map((column) => (
              <NewColumnFields
                key={column.id}
                column={column}
                onChange={(next) =>
                  setDrafts((all) => ({
                    ...all,
                    newColumns: all.newColumns.map((each) => (each.id === next.id ? next : each)),
                  }))
                }
                onRemove={() =>
                  setDrafts((all) => ({
                    ...all,
                    newColumns: all.newColumns.filter((each) => each.id !== column.id),
                  }))
                }
              />
            ))}
          </ol>
          {!canAdd ? null : columns.length + drafts.newColumns.length >= MAX_REGISTER_COLUMNS ? (
            <p className="text-sm text-ink-muted">{M.limit(MAX_REGISTER_COLUMNS)}</p>
          ) : (
            <button
              type="button"
              className={`${buttonClass("secondary")} self-start`}
              data-testid="register-column-add"
              onClick={() => {
                const id = ++nextId.current;
                setDrafts((all) => ({
                  ...all,
                  newColumns: [...all.newColumns, { id, name: "", kind: "text", choices: "" }],
                }));
              }}
            >
              {C.addColumn}
            </button>
          )}
          {saveOwnNames && renamed.length === 0 && names.length > 0 ? (
            <label className="flex min-h-control items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="size-4 accent-(--accent)"
                checked={everywhere}
                data-testid="register-names-everywhere"
                onChange={(event) => setEverywhere(event.target.checked)}
              />
              {C.everywhere.action}
            </label>
          ) : null}
          <RowHeightField height={height} onChange={setHeight} />
        </div>
        <ErrorSummary message={error} />
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              layout.onReset();
              layout.onOpenChange(false);
            }}
          >
            {datasheetMessages.resetLayout}
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => layout.onOpenChange(false)}>
              {actionsMessages.cancel}
            </Button>
            <Button type="submit" pending={pending} data-testid="register-columns-save">
              {actionsMessages.save}
            </Button>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={C.deleteColumn}
        body={deleting ? M.deletePrompt(deleting.Name) : ""}
        confirmLabel={actionsMessages.delete}
        pending={pending}
        onConfirm={() => {
          const column = deleting;
          if (!column) return;
          startTransition(async () => {
            setError(null);
            const result = await actions.deleteColumn({
              columnId: column.ColumnId,
              rowVer: column.RowVer,
            });
            setDeleting(null);
            if (!result.ok) return fail(failureMessage(result.error));
            refresh();
          });
        }}
      />
    </>
  );
}
