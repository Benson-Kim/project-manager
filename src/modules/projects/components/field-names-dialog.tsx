"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import { projects as projectsMessages } from "@/lib/messages/projects";
import { saveFieldNamesAction } from "../actions/field-labels";
import {
  PROJECT_FIELDS,
  saveFieldNamesInput,
  shownFieldNames,
  type FieldLabel,
} from "../schemas/field-label";

const M = projectsMessages.fieldNames;

interface Props {
  labels: FieldLabel[];
  onOpenChange: (open: boolean) => void;
}

export function FieldNamesDialog({ open, ...props }: Props & { open: boolean }) {
  return (
    <Dialog open={open} onOpenChange={props.onOpenChange} title={M.rename} description={M.everyone}>
      <FieldNamesForm {...props} />
    </Dialog>
  );
}

const draftOf = (labels: FieldLabel[]) => {
  const names = shownFieldNames(labels);
  return PROJECT_FIELDS.map(({ key, name }) => ({
    fieldKey: key,
    original: name,
    name: names[key],
    rowVer: labels.find((label) => label.FieldKey === key)?.RowVer ?? null,
  }));
};

/** Mounted while the dialog is open, so the versions it sends are the ones it opened with. */
function FieldNamesForm({ labels, onOpenChange }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [draft, setDraft] = useState(() => draftOf(labels));
  const [fieldErrors, setFieldErrors] = useState<Record<number, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [saving, startSaving] = useTransition();
  const [refreshing, startRefresh] = useTransition();

  if (reloading && !refreshing) {
    setReloading(false);
    setDraft(draftOf(labels));
    setFieldErrors({});
    setMessage(null);
    setConflict(false);
  }

  const rename = (index: number, name: string) =>
    setDraft((rows) => rows.map((row, at) => (at === index ? { ...row, name } : row)));

  const loadCurrent = () => {
    setReloading(true);
    startRefresh(() => router.refresh());
  };

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = saveFieldNamesInput.safeParse({
      fields: draft.map(({ fieldKey, original, name, rowVer }) => ({
        fieldKey,
        label: name.trim() === original ? null : name,
        rowVer,
      })),
    });
    if (!parsed.success) {
      setFieldErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [Number(issue.path[1]), issue.message]),
        ),
      );
      setMessage(errorsMessages.VALIDATION);
      return;
    }
    setFieldErrors({});
    setMessage(null);
    startSaving(async () => {
      let result: Awaited<ReturnType<typeof saveFieldNamesAction>>;
      try {
        result = await saveFieldNamesAction(parsed.data);
      } catch {
        setMessage(errorsMessages.notReached);
        return;
      }
      if (!result.ok) {
        const stale = result.error.code === "CONFLICT";
        setConflict(stale);
        setMessage(stale ? M.conflict : result.error.message);
        return;
      }
      onOpenChange(false);
      notifySaved();
      toast({ variant: "success", title: M.saved });
      announce(M.saved);
      router.refresh();
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} data-testid="field-names-form">
      <div className="flex flex-col gap-3">
        <ErrorSummary message={message} />
        {conflict ? (
          <div>
            <Button variant="secondary" pending={refreshing} onClick={loadCurrent}>
              {M.loadCurrent}
            </Button>
          </div>
        ) : null}
        {draft.map((row, index) => (
          <div key={row.fieldKey} className="flex flex-col items-start gap-1">
            <div className="self-stretch">
              <Field
                label={row.original}
                name={`fieldName-${row.fieldKey}`}
                errors={fieldErrors[index] ? [fieldErrors[index]] : undefined}
              >
                <Input value={row.name} onChange={(event) => rename(index, event.target.value)} />
              </Field>
            </div>
            {row.name.trim() !== row.original ? (
              <Button
                variant="ghost"
                aria-label={M.originalNameFor(row.original)}
                onClick={() => rename(index, row.original)}
              >
                {M.useOriginal}
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      <DialogActions onCancel={() => onOpenChange(false)}>
        <Button type="submit" pending={saving}>
          {M.save}
        </Button>
      </DialogActions>
    </form>
  );
}
