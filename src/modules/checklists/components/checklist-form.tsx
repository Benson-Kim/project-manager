"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSingleSave } from "@/components/ui/form/use-single-save";
import { Button } from "@/components/ui/button";
import { DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { checklists } from "@/lib/messages/boards";
import { actions, errors } from "@/lib/messages/common";
import { firstError } from "@/lib/action-error";
import { createChecklistAction, renameChecklistAction } from "../actions";
import { CHECKLIST_NAME_MAX, type Checklist } from "../schemas/checklist";
import { notifySaved } from "@/lib/cross-window";
import { useEditRowVer } from "@/lib/use-edit-row-version";

const M = checklists;

/** Names a new checklist and opens it, or with `rename`, renames the open one. */
export function ChecklistForm({
  projectId,
  rename,
  onDone,
}: {
  projectId: number;
  rename?: Checklist;
  /** Closes the dialog the form sits in; given, the form also shows Cancel. */
  onDone?: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(rename?.Name ?? "");
  const [error, setError] = useState<string | null>(null);
  const rowVer = useEditRowVer(rename?.RowVer ?? 0, rename?.Name);
  const [pending, startTransition] = useSingleSave(() => setError(errors.notReached));

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    startTransition(async () => {
      if (rename) {
        const result = await renameChecklistAction({
          checklistId: rename.ChecklistId,
          name,
          rowVer,
        });
        if (!result.ok) return setError(firstError(result.error));
        onDone?.();
        router.refresh();
        notifySaved();
        return;
      }
      const result = await createChecklistAction({ projectId, name });
      if (!result.ok) return setError(firstError(result.error));
      onDone?.();
      router.push(`/projects/${projectId}/checklists?checklist=${result.data.ChecklistId}`);
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 text-left">
      <Field label={M.name} name="name" errors={error ? [error] : undefined}>
        <Input
          name="name"
          data-testid="checklist-name"
          value={name}
          maxLength={CHECKLIST_NAME_MAX}
          required
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
      </Field>
      <DialogActions onCancel={onDone}>
        <Button type="submit" pending={pending} data-testid="checklist-save">
          {rename ? actions.save : M.create}
        </Button>
      </DialogActions>
    </form>
  );
}
