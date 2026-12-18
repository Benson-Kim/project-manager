"use client";

import { useState } from "react";
import { BinIcon } from "@/components/ui/action-icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/form/inputs";
import { useRecordDialogs } from "@/components/ui/record-dialogs";
import { RecordSwitcher } from "@/components/ui/record-switcher";
import { actions as actionsMessages, rowActions } from "@/lib/messages/common";
import { responsibility as responsibilityMessages } from "@/lib/messages/projects";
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

/** Switches between the project's matrices; New, Rename and Delete sit beside the switcher. */
export function ResponsibilityMatrixMenu({
  matrices,
  selected,
  can,
  onCreate,
  onRename,
  onDelete,
}: {
  matrices: readonly ResponsibilityMatrixSummary[];
  selected: ResponsibilityMatrixSummary | null;
  can: { create: boolean; update: boolean; delete: boolean };
  onCreate: (matrix: NewMatrix) => void;
  onRename: (matrix: ResponsibilityMatrixSummary, name: string) => void;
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
        actions={[
          {
            id: "new",
            label: rowActions.new,
            name: t.newMatrix,
            testId: "responsibility-matrix-new",
            hidden: !can.create,
            run: () => show("new"),
          },
          {
            id: "rename",
            label: rowActions.rename,
            name: rowActions.of(rowActions.rename, t.entity, name),
            testId: "responsibility-matrix-rename",
            hidden: !selected || !can.update,
            run: () => show("rename"),
          },
          {
            id: "delete",
            label: actionsMessages.delete,
            name: rowActions.of(actionsMessages.delete, t.entity, name),
            icon: <BinIcon />,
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
            <RenameForm
              name={selected.name}
              onCancel={close}
              onSubmit={(next) => {
                close();
                if (next !== selected.name) onRename(selected, next);
              }}
            />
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
  name,
  onSubmit,
  onCancel,
}: {
  name: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(name);
  return (
    <form
      className="flex flex-col gap-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onSubmit(value.trim());
      }}
    >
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
        <Button type="submit" disabled={!value.trim()} data-testid="responsibility-rename-save">
          {actionsMessages.save}
        </Button>
      </DialogActions>
    </form>
  );
}
