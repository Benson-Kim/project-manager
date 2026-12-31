"use client";

import { useState } from "react";
import { BinIcon } from "@/components/ui/action-icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/form/inputs";
import { useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher, type SwitcherSlots } from "@/components/ui/record-switcher";
import { actions as actionsMessages, rowActions } from "@/lib/messages/common";
import { responsibility as responsibilityMessages } from "@/lib/messages/projects";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import {
  RESPONSIBILITY_FRAMEWORKS,
  responsibilityFramework,
  type ResponsibilityFrameworkCode,
  type ResponsibilityRowKind,
} from "../schemas/responsibility-frameworks";
import type { ResponsibilityMatrixSummary } from "../schemas/responsibility-matrix";
import { RoleChips } from "./role-chips";

const t = responsibilityMessages;
const LABEL = "flex flex-col gap-0.5 text-[11px] text-ink-muted";
const NAME_MAX = 100;
const ROW_KINDS = Object.keys(t.rowKinds) as ResponsibilityRowKind[];

export interface NewMatrix {
  name: string;
  frameworkCode: ResponsibilityFrameworkCode;
  rowKind: ResponsibilityRowKind;
}

/** Switches between the project's matrices: the shared record switcher, with its dialogs. */
export function ResponsibilityMatrixMenu({
  matrices,
  selected,
  can,
  onCreate,
  onRename,
  onDelete,
  middle,
  end,
}: SwitcherSlots & {
  matrices: readonly ResponsibilityMatrixSummary[];
  selected: ResponsibilityMatrixSummary | null;
  can: { create: boolean; update: boolean; delete: boolean };
  onCreate: (matrix: NewMatrix) => void;
  onRename: (
    matrix: ResponsibilityMatrixSummary,
    name: string,
    settle: (refusal: string | null) => void,
  ) => void;
  onDelete: (matrix: ResponsibilityMatrixSummary) => void;
}) {
  const { show, close, dialog } = useRecordDialogs<"new" | "rename" | "delete">();
  const name = selected?.name ?? "";
  if (matrices.length === 0 && !can.create) return null;

  return (
    <>
      <RecordSwitcher
        label={t.matrices}
        testId="responsibility-matrix-menu"
        itemTestId="responsibility-matrix-item"
        current={
          selected
            ? {
                id: selected.id,
                name: `${selected.name} · ${responsibilityFramework(selected.frameworkCode).label}`,
              }
            : null
        }
        records={matrices.map((each) => ({
          id: each.id,
          name: each.name,
          href: `?m=${each.id}`,
        }))}
        middle={middle}
        end={end}
        onRename={selected && can.update ? () => show("rename") : undefined}
        create={{
          id: "new",
          label: t.newMatrix,
          testId: "responsibility-matrix-new",
          hidden: !can.create,
          run: () => show("new"),
        }}
        actions={[
          {
            id: "delete",
            label: actionsMessages.delete,
            name: rowActions.of(actionsMessages.delete, t.entity, name),
            icon: <BinIcon />,
            iconOnly: true,
            tone: "danger",
            testId: "responsibility-matrix-delete",
            hidden: !selected || !can.delete,
            run: () => show("delete"),
          },
        ]}
      />
      <Dialog {...dialog("new")} title={t.newMatrix}>
        <NewMatrixForm
          onCancel={close}
          onSubmit={(matrix) => {
            close();
            onCreate(matrix);
          }}
        />
      </Dialog>
      {selected ? (
        <>
          <Dialog {...dialog("rename")} title={t.renameTitle}>
            <RenameForm matrix={selected} onCancel={close} onRename={onRename} onDone={close} />
          </Dialog>
          <ConfirmDialog
            {...dialog("delete")}
            title={t.deleteTitle(selected.name)}
            body={t.deleteBody}
            confirmLabel={t.delete}
            onConfirm={() => {
              close();
              onDelete(selected);
            }}
          />
        </>
      ) : null}
    </>
  );
}

function NewMatrixForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (matrix: NewMatrix) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [frameworkCode, setFrameworkCode] = useState<ResponsibilityFrameworkCode>(
    RESPONSIBILITY_FRAMEWORKS[0].code,
  );
  const [rowKind, setRowKind] = useState<ResponsibilityRowKind>(
    RESPONSIBILITY_FRAMEWORKS[0].defaultRowKind,
  );
  const framework = responsibilityFramework(frameworkCode);
  return (
    <form
      className="flex flex-col gap-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (trimmed) onSubmit({ name: trimmed, frameworkCode, rowKind });
      }}
    >
      <label className={LABEL}>
        {t.name}
        <Input
          data-testid="responsibility-new-name"
          value={name}
          maxLength={NAME_MAX}
          required
          autoFocus
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className={LABEL}>
        {t.framework}
        <Select
          data-testid="responsibility-new-framework"
          value={frameworkCode}
          onChange={(event) => {
            const code = event.target.value as ResponsibilityFrameworkCode;
            setFrameworkCode(code);
            setRowKind(responsibilityFramework(code).defaultRowKind);
          }}
        >
          {RESPONSIBILITY_FRAMEWORKS.map((each) => (
            <option key={each.code} value={each.code}>
              {each.label}
            </option>
          ))}
        </Select>
      </label>
      <RoleChips framework={framework} />
      <label className={LABEL}>
        {t.rowKind}
        <Select
          data-testid="responsibility-new-rows"
          value={rowKind}
          onChange={(event) => setRowKind(event.target.value as ResponsibilityRowKind)}
        >
          {ROW_KINDS.map((each) => (
            <option key={each} value={each}>
              {t.rowKinds[each]}
            </option>
          ))}
        </Select>
      </label>
      <DialogActions onCancel={onCancel}>
        <Button type="submit" disabled={!name.trim()} data-testid="responsibility-new-save">
          {t.create}
        </Button>
      </DialogActions>
    </form>
  );
}

function RenameForm({
  matrix,
  onRename,
  onDone,
  onCancel,
}: {
  matrix: ResponsibilityMatrixSummary;
  onRename: (
    matrix: ResponsibilityMatrixSummary,
    name: string,
    settle: (refusal: string | null) => void,
  ) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const rowVer = useEditRowVer(matrix.rowVer, matrix.name);
  const [opened] = useState(matrix.name);
  const [value, setValue] = useState(matrix.name);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <form
      className="flex flex-col gap-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        const next = value.trim();
        if (!next || pending) return;
        if (next === opened) return onDone();
        setPending(true);
        setRefusal(null);
        onRename({ ...matrix, rowVer }, next, (message) => {
          setPending(false);
          if (message === null) onDone();
          else setRefusal(message);
        });
      }}
    >
      <ErrorSummary message={refusal} />
      <label className={LABEL}>
        {t.name}
        <Input
          data-testid="responsibility-rename-name"
          value={value}
          maxLength={NAME_MAX}
          required
          autoFocus
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <DialogActions onCancel={onCancel}>
        <Button
          type="submit"
          pending={pending}
          disabled={!value.trim()}
          data-testid="responsibility-rename-save"
        >
          {actionsMessages.save}
        </Button>
      </DialogActions>
    </form>
  );
}
