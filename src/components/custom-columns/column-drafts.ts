import type { ActionResult } from "@/lib/action";
import { editRowVer, sameBy } from "@/lib/edit-row-version";
import { REGISTER_KINDS, customCellField } from "@/lib/custom-columns/kinds";
import {
  type BuiltInColumn,
  type ColumnLabel,
  type RegisterColumn,
  renamedColumns,
} from "@/lib/custom-columns/register";

export type RegisterKind = (typeof REGISTER_KINDS)[number];

type ColumnAction<Output = unknown> = (input: unknown) => Promise<ActionResult<Output>>;

/** The server actions one screen's column dialog calls: each screen binds its own entity. */
export type CustomColumnActionSet = Record<
  | "setLabel"
  | "clearLabel"
  | "createColumn"
  | "deleteColumn"
  | "createChoice"
  | "renameChoice"
  | "deleteChoice"
  | "setColumnKind",
  ColumnAction
> & {
  renameColumn: ColumnAction<RegisterColumn>;
  moveColumn: ColumnAction<RegisterColumn[]>;
  /** The lists whose names a person can reuse in every project (daily activities, to-dos). */
  saveOwnNames?: ColumnAction;
};

export interface NewColumn {
  id: number;
  name: string;
  kind: RegisterKind;
  choices: string;
}

/** What has been changed in the dialog and not saved yet. */
export interface ColumnDrafts {
  /** New headings by column key, built-in or added. */
  names: Readonly<Record<string, string>>;
  kinds: Readonly<Record<number, { kind: RegisterKind; choices: string }>>;
  choiceNames: Readonly<Record<number, string>>;
  removedChoices: readonly number[];
  newChoices: Readonly<Record<number, readonly string[]>>;
  newColumns: readonly NewColumn[];
}

export const NO_DRAFTS: ColumnDrafts = {
  names: {},
  kinds: {},
  choiceNames: {},
  removedChoices: [],
  newChoices: {},
  newColumns: [],
};

export interface ColumnsNow {
  projectId: number | null;
  everyProject: boolean;
  builtIns: readonly BuiltInColumn[];
  labels: readonly ColumnLabel[];
  columns: readonly RegisterColumn[];
}

/** One save, and what is no longer waiting once it went through. */
export interface ColumnStep {
  run: () => Promise<ActionResult<unknown>>;
  saved: (drafts: ColumnDrafts) => ColumnDrafts;
  /** What the dialog's own save changes in the lists it opened with. */
  reopened?: (opened: ColumnsNow) => ColumnsNow;
}

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

function without<T>(record: Readonly<Record<string | number, T>>, key: string | number) {
  return Object.fromEntries(Object.entries(record).filter(([each]) => each !== String(key)));
}

const nameNow = (now: ColumnsNow, column: BuiltInColumn) =>
  now.labels.find((label) => label.ColumnKey === column.key)?.Label ?? column.name;

/** The built-in columns whose heading the dialog changes. */
export function renamedBuiltIns(now: ColumnsNow, drafts: ColumnDrafts): BuiltInColumn[] {
  return now.builtIns.filter((column) => {
    const name = drafts.names[column.key]?.trim();
    return name !== undefined && name !== nameNow(now, column);
  });
}

/** Every built-in heading that is not the default one, as it will read after saving. */
export function namesAfter(now: ColumnsNow, drafts: ColumnDrafts) {
  return renamedColumns(
    now.builtIns,
    (key) =>
      drafts.names[key]?.trim() ?? now.labels.find((label) => label.ColumnKey === key)?.Label,
  );
}

const sameLabel = sameBy((label: ColumnLabel) => label.Label);
const sameColumn = sameBy((column: RegisterColumn) => [column.Name, column.Kind]);
const sameOption = sameBy((option: RegisterColumn["Options"][number]) => option.label);

/**
 * The lists as they are now, each row carrying the version a save from this dialog may name: one
 * that someone else renamed or retyped since the dialog opened keeps the version it opened with.
 */
export function asOpened(opened: ColumnsNow, now: ColumnsNow): ColumnsNow {
  return {
    ...now,
    labels: now.labels.map((label) => {
      const started = opened.labels.find((each) => each.ColumnKey === label.ColumnKey);
      return { ...label, RowVer: started ? editRowVer(started, label, sameLabel) : null };
    }),
    columns: now.columns.map((column) => {
      const started = opened.columns.find((each) => each.ColumnId === column.ColumnId);
      if (!started) return column;
      return {
        ...column,
        RowVer: editRowVer(started, column, sameColumn),
        Options: column.Options.map((option) => {
          const before = started.Options.find((each) => each.id === option.id);
          return before ? { ...option, rowVer: editRowVer(before, option, sameOption) } : option;
        }),
      };
    }),
  };
}

/** A name box left empty, which no save may send. */
export function hasBlankName(drafts: ColumnDrafts): boolean {
  return [
    ...Object.values(drafts.names),
    ...Object.values(drafts.choiceNames),
    ...drafts.newColumns.map((column) => column.name),
  ].some((name) => name.trim() === "");
}

/** The saves a dialog's changes need, in an order where none makes a later one out of date. */
export function columnSteps(
  now: ColumnsNow,
  drafts: ColumnDrafts,
  actions: CustomColumnActionSet,
): ColumnStep[] {
  return [
    ...builtInSteps(now, drafts, actions),
    ...now.columns.flatMap((column) => addedColumnSteps(column, drafts, actions)),
    ...drafts.newColumns.map((column) => ({
      run: () =>
        actions.createColumn({
          projectId: now.projectId,
          name: column.name.trim(),
          kind: column.kind,
          choices: column.kind === "choice" ? lines(column.choices) : undefined,
        }),
      saved: (left: ColumnDrafts) => ({
        ...left,
        newColumns: left.newColumns.filter((each) => each.id !== column.id),
      }),
    })),
  ];
}

function builtInSteps(
  now: ColumnsNow,
  drafts: ColumnDrafts,
  actions: CustomColumnActionSet,
): ColumnStep[] {
  const renamed = renamedBuiltIns(now, drafts);
  const { saveOwnNames } = actions;
  if (renamed.length === 0) return [];
  const forget = (keys: readonly string[]) => (left: ColumnDrafts) => ({
    ...left,
    names: keys.reduce<ColumnDrafts["names"]>((names, key) => without(names, key), left.names),
  });
  if (now.everyProject && saveOwnNames)
    return [
      {
        run: () => saveOwnNames({ everywhere: false, names: namesAfter(now, drafts) }),
        saved: forget(renamed.map((column) => column.key)),
      },
    ];
  return renamed.map((column) => {
    const label = now.labels.find((each) => each.ColumnKey === column.key);
    const name = drafts.names[column.key]!.trim();
    const space = { projectId: now.projectId, columnKey: column.key };
    // Clearing the space's name would show the person's reused one again, so over that one the
    // default is given as a name of its own.
    const clears = name === column.name && label && label.RowVer !== null && !label.Mine;
    return {
      run: () =>
        clears
          ? actions.clearLabel({ ...space, rowVer: label.RowVer })
          : actions.setLabel({ ...space, label: name, rowVer: label?.RowVer ?? null }),
      saved: forget([column.key]),
      reopened: (opened: ColumnsNow) => ({
        ...opened,
        labels: [
          ...opened.labels.filter((each) => each.ColumnKey !== column.key),
          { ColumnKey: column.key, Label: name, RowVer: null },
        ],
      }),
    };
  });
}

function addedColumnSteps(
  column: RegisterColumn,
  drafts: ColumnDrafts,
  actions: CustomColumnActionSet,
): ColumnStep[] {
  const { ColumnId: columnId } = column;
  const key = customCellField(columnId);
  const name = drafts.names[key]?.trim();
  const renames = name !== undefined && name !== column.Name;
  const kind = drafts.kinds[columnId];
  const changesKind = kind !== undefined && kind.kind !== column.Kind;
  const steps: ColumnStep[] = [];
  // A rename gives the column a new version, which the change of kind after it has to name.
  let rowVer = column.RowVer;
  if (renames)
    steps.push({
      run: async () => {
        const result = await actions.renameColumn({ columnId, name, rowVer });
        if (result.ok) rowVer = result.data.RowVer;
        return result;
      },
      saved: (left) => ({ ...left, names: without(left.names, key) }),
      reopened: (opened) => ({
        ...opened,
        columns: opened.columns.map((each) =>
          each.ColumnId === columnId ? { ...each, Name: name } : each,
        ),
      }),
    });
  if (changesKind)
    steps.push({
      run: () =>
        actions.setColumnKind({
          columnId,
          kind: kind.kind,
          choices: kind.kind === "choice" ? lines(kind.choices) : undefined,
          rowVer,
        }),
      saved: (left) => ({ ...left, kinds: without(left.kinds, columnId) }),
      reopened: (opened) => ({
        ...opened,
        columns: opened.columns.map((each) =>
          each.ColumnId === columnId ? { ...each, Kind: kind.kind } : each,
        ),
      }),
    });
  if (column.Kind !== "choice" || changesKind) return steps;

  for (const option of column.Options) {
    const label = drafts.choiceNames[option.id]?.trim();
    if (drafts.removedChoices.includes(option.id))
      steps.push({
        run: () => actions.deleteChoice({ optionId: option.id, rowVer: option.rowVer }),
        saved: (left) => ({
          ...left,
          removedChoices: left.removedChoices.filter((id) => id !== option.id),
        }),
      });
    else if (label !== undefined && label !== option.label)
      steps.push({
        run: () => actions.renameChoice({ optionId: option.id, label, rowVer: option.rowVer }),
        saved: (left) => ({ ...left, choiceNames: without(left.choiceNames, option.id) }),
        reopened: (opened) => ({
          ...opened,
          columns: opened.columns.map((each) => ({
            ...each,
            Options: each.Options.map((old) => (old.id === option.id ? { ...old, label } : old)),
          })),
        }),
      });
  }
  for (const label of drafts.newChoices[columnId] ?? []) {
    if (label.trim() === "") continue;
    steps.push({
      run: () => actions.createChoice({ columnId, label: label.trim() }),
      saved: (left) => ({
        ...left,
        newChoices: {
          ...left.newChoices,
          [columnId]: (left.newChoices[columnId] ?? []).filter((each) => each !== label),
        },
      }),
    });
  }
  return steps;
}

/**
 * Puts a project's added columns in the order the list has them, for everyone: the server moves a
 * column one place at a time and answers with every column's new version, which the saves after it
 * have to name.
 */
export async function moveAddedColumns(
  before: readonly RegisterColumn[],
  columnIds: readonly number[],
  moveColumn: CustomColumnActionSet["moveColumn"],
): Promise<ActionResult<RegisterColumn[]>> {
  let columns = [...before];
  const wanted = columnIds.filter((id) => before.some((column) => column.ColumnId === id));
  for (const [place, columnId] of wanted.entries()) {
    for (
      let at = columns.findIndex((column) => column.ColumnId === columnId);
      at > place;
      at = columns.findIndex((column) => column.ColumnId === columnId)
    ) {
      const result = await moveColumn({ columnId, direction: -1, rowVer: columns[at]!.RowVer });
      if (!result.ok) return result;
      const moved = result.data.findIndex((column) => column.ColumnId === columnId);
      const moves = moved >= 0 && moved < at;
      columns = result.data.flatMap((column) => {
        const known = before.find((each) => each.ColumnId === column.ColumnId);
        return known ? [{ ...known, RowVer: column.RowVer }] : [];
      });
      if (!moves) return { ok: true, data: columns };
    }
  }
  return { ok: true, data: columns };
}
