"use client";

import { buttonClass } from "@/components/ui/button-styles";
import { MoveColumnButtons } from "@/components/ui/data-view/table-layout-dialog";
import { Field } from "@/components/ui/form/field";
import { FIELD_PAIR } from "@/components/ui/form/field-row";
import { Input, Select, Textarea } from "@/components/ui/form/inputs";
import {
  CHOICE_LABEL_MAX,
  COLUMN_KIND_SPECS,
  COLUMN_NAME_MAX,
  REGISTER_KINDS,
} from "@/lib/custom-columns/kinds";
import type { RegisterColumn } from "@/lib/custom-columns/register";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { customColumns as customColumnsMessages } from "@/lib/messages/common";
import type { ColumnDrafts, NewColumn, RegisterKind } from "./column-drafts";

const M = requirementsMessages.columns;
const C = customColumnsMessages;

export type ChangeDrafts = (change: (drafts: ColumnDrafts) => ColumnDrafts) => void;

function KindSelect({
  label,
  ...select
}: {
  label?: string;
  value: RegisterKind;
  testId: string;
  disabled?: boolean;
  onPick: (kind: RegisterKind) => void;
}) {
  const { value, testId, disabled, onPick } = select;
  return (
    <Select
      aria-label={label}
      value={value}
      disabled={disabled}
      data-testid={testId}
      onChange={(event) => onPick(event.target.value as RegisterKind)}
    >
      {REGISTER_KINDS.map((kind) => (
        <option key={kind} value={kind}>
          {COLUMN_KIND_SPECS[kind].label}
        </option>
      ))}
    </Select>
  );
}

/** One column: its place in the table, its name when that can be changed, and what it holds. */
export function ColumnRow({
  place,
  header,
  name,
  defaultName,
  testId,
  move,
  canRename,
  onRename,
  onDelete,
  children,
}: {
  /** Counted from one; null for a column this table does not show. */
  place: number | null;
  header: string;
  /** What the name box reads; null for a column whose name is fixed. */
  name: string | null;
  defaultName?: string;
  testId?: string;
  move: { first: boolean; last: boolean; onUp: () => void; onDown: () => void } | null;
  canRename: boolean;
  onRename: (name: string) => void;
  onDelete?: () => void;
  children?: React.ReactNode;
}) {
  const renamed = name !== null && defaultName !== undefined && name.trim() !== defaultName;
  return (
    <li
      className="flex flex-col gap-1 rounded-md border border-line px-2 py-1"
      data-testid={testId}
    >
      <div className="flex min-h-10 items-center gap-1">
        <span className="w-6 shrink-0 text-xs text-ink-muted" aria-hidden="true">
          {place ?? "–"}
        </span>
        {name === null || !canRename ? (
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{header}</span>
        ) : (
          <Input
            aria-label={M.rename(header)}
            className="min-w-0 flex-1"
            value={name}
            maxLength={COLUMN_NAME_MAX}
            required
            data-testid={testId ? `${testId}-name` : undefined}
            onChange={(event) => onRename(event.target.value)}
          />
        )}
        {move ? <MoveColumnButtons header={header} {...move} /> : null}
        {onDelete ? (
          <button
            type="button"
            className={buttonClass("danger", "compact")}
            aria-label={`${C.deleteColumn}: ${header}`}
            data-testid="register-column-delete"
            onClick={onDelete}
          >
            ×
          </button>
        ) : null}
      </div>
      {renamed ? (
        <div className="flex flex-wrap items-center gap-2 pl-7 text-xs text-ink-muted">
          {M.defaultName(defaultName)}
          {canRename ? (
            <button
              type="button"
              className={buttonClass("ghost", "compact")}
              aria-label={M.resetLabel(header)}
              data-testid={testId ? `${testId}-reset` : undefined}
              onClick={() => onRename(defaultName)}
            >
              {M.reset}
            </button>
          ) : null}
        </div>
      ) : null}
      {children ? <div className="flex flex-col gap-2 pb-1 pl-7">{children}</div> : null}
    </li>
  );
}

/** What an added column holds, and the choices of a choice list. */
export function AddedColumnDetails({
  column,
  drafts,
  can,
  change,
}: {
  column: RegisterColumn;
  drafts: ColumnDrafts;
  can: { create: boolean; update: boolean; delete: boolean };
  change: ChangeDrafts;
}) {
  const id = column.ColumnId;
  const kind = drafts.kinds[id] ?? { kind: column.Kind, choices: "" };
  const setKind = (next: typeof kind) =>
    change((now) => ({ ...now, kinds: { ...now.kinds, [id]: next } }));
  const added = drafts.newChoices[id] ?? [];
  const setAdded = (choices: readonly string[]) =>
    change((now) => ({ ...now, newChoices: { ...now.newChoices, [id]: choices } }));

  return (
    <>
      {column.HasValues || !can.update ? (
        <p className="text-xs text-ink-muted">
          {COLUMN_KIND_SPECS[column.Kind].label}
          {column.HasValues ? `. ${M.kindLocked}` : ""}
        </p>
      ) : (
        <KindSelect
          label={`${M.changeKind}: ${column.Name}`}
          value={kind.kind}
          testId="register-column-kind"
          onPick={(picked) => setKind({ ...kind, kind: picked })}
        />
      )}
      {kind.kind === "choice" && column.Kind !== "choice" ? (
        <Textarea
          aria-label={M.choices}
          rows={2}
          placeholder={M.choicesHint}
          value={kind.choices}
          onChange={(event) => setKind({ ...kind, choices: event.target.value })}
        />
      ) : null}
      {column.Kind === "choice" && kind.kind === "choice" ? (
        <div className="flex flex-col gap-1" data-testid="register-choices">
          {column.Options.filter((option) => !drafts.removedChoices.includes(option.id)).map(
            (option) => (
              <div key={option.id} className="flex items-center gap-1">
                <Input
                  aria-label={M.renameChoice(option.label)}
                  className="min-w-0 flex-1"
                  value={drafts.choiceNames[option.id] ?? option.label}
                  maxLength={CHOICE_LABEL_MAX}
                  disabled={!can.update}
                  data-testid={`register-choice-${option.id}-name`}
                  onChange={(event) =>
                    change((now) => ({
                      ...now,
                      choiceNames: { ...now.choiceNames, [option.id]: event.target.value },
                    }))
                  }
                />
                {can.delete ? (
                  <button
                    type="button"
                    className={buttonClass("ghost", "compact")}
                    aria-label={M.deleteChoice(option.label)}
                    onClick={() =>
                      change((now) => ({
                        ...now,
                        choiceNames: { ...now.choiceNames, [option.id]: option.label },
                        removedChoices: [...now.removedChoices, option.id],
                      }))
                    }
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ),
          )}
          {added.map((label, index) => (
            <Input
              key={index}
              aria-label={M.newChoice(column.Name)}
              value={label}
              maxLength={CHOICE_LABEL_MAX}
              autoFocus={label === ""}
              data-testid="register-choice-new"
              onChange={(event) =>
                setAdded(added.map((each, at) => (at === index ? event.target.value : each)))
              }
            />
          ))}
          {can.create ? (
            <button
              type="button"
              className={`${buttonClass("secondary", "compact")} self-start`}
              disabled={added.some((label) => label.trim() === "")}
              onClick={() => setAdded([...added, ""])}
            >
              {M.addChoice}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** A column being added: it is made with everything else when the dialog is saved. */
export function NewColumnFields({
  column,
  onChange,
  onRemove,
}: {
  column: NewColumn;
  onChange: (column: NewColumn) => void;
  onRemove: () => void;
}) {
  return (
    <li
      className="flex flex-col gap-2 rounded-md border border-line p-2"
      data-testid="register-column-new"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-ink">{C.addColumnTitle}</h3>
        <button
          type="button"
          className={buttonClass("ghost", "compact")}
          aria-label={C.dropNewColumn}
          onClick={onRemove}
        >
          ×
        </button>
      </div>
      <div className={FIELD_PAIR}>
        <Field label={C.columnName} name="name">
          <Input
            name="name"
            value={column.name}
            maxLength={COLUMN_NAME_MAX}
            required
            autoFocus
            data-testid="register-column-add-name"
            onChange={(event) => onChange({ ...column, name: event.target.value })}
          />
        </Field>
        <Field label={C.columnKind} name="kind">
          <KindSelect
            value={column.kind}
            testId="register-column-add-kind"
            onPick={(kind) => onChange({ ...column, kind })}
          />
        </Field>
      </div>
      {column.kind === "choice" ? (
        <Field label={M.choices} name="choices">
          <Textarea
            name="choices"
            rows={3}
            placeholder={M.choicesHint}
            value={column.choices}
            data-testid="register-column-add-choices"
            onChange={(event) => onChange({ ...column, choices: event.target.value })}
          />
        </Field>
      ) : null}
    </li>
  );
}
