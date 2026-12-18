"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { FIELD_PAIR } from "@/components/ui/form/field-row";
import { Input } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { people as peopleMessages } from "@/lib/messages/projects";
import { createPersonAction, updatePersonAction } from "../actions";
import {
  createPersonInput,
  PERSON_EMAIL_MAX,
  PERSON_LABEL_MAX,
  PERSON_NAME_MAX,
  updatePersonInput,
  type Person,
} from "../schemas/person";

const P = peopleMessages;

type FieldErrors = Record<string, string[]>;

const errorsOf = (issues: readonly { path: PropertyKey[]; message: string }[]): FieldErrors => {
  const next: FieldErrors = {};
  for (const issue of issues) (next[issue.path.join(".") || "_"] ??= []).push(issue.message);
  return next;
};

/**
 * Adding someone to the directory, or changing them. An administrator edits every field; a person
 * editing themselves changes only their name, and the rest is shown as it stands. Opened from a
 * picker it starts from the typed name and hands the new person back (`onCreated`).
 */
export function PersonFormDialog({
  person,
  canEditAll,
  canSetRate,
  initialName = "",
  onCreated,
  onClose,
}: {
  /** Null adds a new person. */
  person: Person | null;
  canEditAll: boolean;
  /** Rates are an administrator's to see and set. */
  canSetRate: boolean;
  /** The name a new person starts with. */
  initialName?: string;
  /** A picker's add: takes the new person, and the page behind is left as it is. */
  onCreated?: (person: { personId: number; displayName: string }) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const locked = !canEditAll;
  /** A new person from someone who may give a name and email only: the rest is left out. */
  const nameAndEmail = locked && person === null;

  const submit = (form: HTMLFormElement) => {
    const data = Object.fromEntries(new FormData(form));
    const values = {
      displayName: data.displayName,
      email: locked && person ? person.email : data.email,
      isExternal: locked ? (person?.isExternal ?? false) : data.isExternal === "on",
      roleTitle: locked ? (person?.roleTitle ?? null) : data.roleTitle,
      department: locked ? (person?.department ?? null) : data.department,
      defaultWeeklyHours: locked ? (person?.defaultWeeklyHours ?? 40) : data.defaultWeeklyHours,
      defaultHourlyRate: canSetRate ? data.defaultHourlyRate : (person?.defaultHourlyRate ?? null),
      ...(nameAndEmail ? { reuseByName: true } : {}),
      ...(person ? { personId: person.personId, rowVer: person.rowVer } : {}),
    };
    const parsed = (person ? updatePersonInput : createPersonInput).safeParse(values);
    if (!parsed.success) {
      setErrors(errorsOf(parsed.error.issues));
      return;
    }
    setErrors({});
    setError(null);
    start(async () => {
      try {
        const result = person ? await updatePersonAction(values) : await createPersonAction(values);
        if (result.ok) {
          const done = person ? P.saved : P.created;
          toast({ variant: "success", title: done });
          announce(done);
          notifySaved();
          if (onCreated)
            onCreated({
              personId: result.data.personId,
              displayName: String(data.displayName).trim(),
            });
          else router.refresh();
          onClose();
        } else {
          setErrors(result.error.fieldErrors ?? {});
          setError(result.error.message);
        }
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={person ? P.editTitle(person.displayName) : P.addTitle}
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        data-testid="person-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit(event.currentTarget);
        }}
      >
        <ErrorSummary message={error} />
        <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
          <Field label={P.displayName} name="displayName" errors={errors.displayName}>
            <Input
              name="displayName"
              required
              maxLength={PERSON_NAME_MAX}
              defaultValue={person?.displayName ?? initialName}
            />
          </Field>
          <Field label={P.email} name="email" errors={errors.email}>
            <Input
              name="email"
              type="email"
              maxLength={PERSON_EMAIL_MAX}
              readOnly={locked && person !== null}
              defaultValue={person?.email ?? ""}
            />
          </Field>
          {nameAndEmail ? null : (
            <>
              <div className={FIELD_PAIR}>
                <Field label={P.roleTitle} name="roleTitle" errors={errors.roleTitle}>
                  <Input
                    name="roleTitle"
                    maxLength={PERSON_LABEL_MAX}
                    readOnly={locked}
                    defaultValue={person?.roleTitle ?? ""}
                  />
                </Field>
                <Field label={P.department} name="department" errors={errors.department}>
                  <Input
                    name="department"
                    maxLength={PERSON_LABEL_MAX}
                    readOnly={locked}
                    defaultValue={person?.department ?? ""}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label={P.weeklyHours}
                  name="defaultWeeklyHours"
                  errors={errors.defaultWeeklyHours}
                >
                  <Input
                    name="defaultWeeklyHours"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={168}
                    step="0.25"
                    readOnly={locked}
                    defaultValue={person?.defaultWeeklyHours ?? 40}
                  />
                </Field>
                {canSetRate ? (
                  <Field
                    label={P.hourlyRate}
                    name="defaultHourlyRate"
                    errors={errors.defaultHourlyRate}
                  >
                    <Input
                      name="defaultHourlyRate"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      defaultValue={person?.defaultHourlyRate ?? ""}
                    />
                  </Field>
                ) : null}
              </div>
              <label className="flex min-h-control items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  name="isExternal"
                  disabled={locked}
                  defaultChecked={person?.isExternal ?? false}
                />
                {P.isExternal}
              </label>
            </>
          )}
        </fieldset>
        <DialogActions onCancel={pending ? undefined : onClose}>
          <Button type="submit" pending={pending} data-testid="person-save">
            {actionsMessages.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
