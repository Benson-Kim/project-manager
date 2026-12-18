"use client";

import { useCallback, useMemo, useState } from "react";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { OwnEvents } from "@/components/ui/form/own-events";
import { QuickAddDialog } from "@/components/ui/form/quick-add-dialog";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";
import { createStakeholderAction } from "../actions";
import { stakeholderOption, typedNameValues } from "../names";
import type { StakeholderOption } from "../repository/stakeholder-options";

const FIELDS = ["firstName", "lastName", "roleDescription", "emailAddress"] as const;
type QuickField = (typeof FIELDS)[number];

const LABELS: Record<QuickField, string> = {
  firstName: stakeholdersMessages.firstName,
  lastName: stakeholdersMessages.lastName,
  roleDescription: stakeholdersMessages.roleDescription,
  emailAddress: stakeholdersMessages.emailAddress,
};

/**
 * The picker's "Add new" item: closed until chosen, then holds the text that was typed so the
 * dialog starts from it.
 */
export function useStakeholderQuickCreate(canAdd: boolean) {
  const [draft, setDraft] = useState<string | null>(null);
  const addNew = useMemo(
    () =>
      canAdd
        ? { label: stakeholdersMessages.picker.addNew, onChoose: (text: string) => setDraft(text) }
        : undefined,
    [canAdd],
  );
  const close = useCallback(() => setDraft(null), []);
  return { draft, addNew, close };
}

/**
 * A new stakeholder made where they are being picked, in the same dialog as every other picker's
 * "Add new" (it opens over the page and pushes nothing down): the same create action and checks
 * as the stakeholder register. OwnEvents keeps its Save from submitting a form around the picker.
 */
export function StakeholderQuickCreate({
  projectId,
  typed,
  title = stakeholdersMessages.picker.newStakeholder,
  onCreated,
  onCancel,
}: {
  projectId: number;
  typed: string;
  /** The dialog's title; "New stakeholder" unless the page names it for what it adds. */
  title?: string;
  onCreated: (option: StakeholderOption) => void;
  onCancel: () => void;
}) {
  const [start] = useState(() => typedNameValues(projectId, typed));
  return (
    <OwnEvents>
      <QuickAddDialog
        title={title}
        testId="stakeholder"
        refresh
        save={(text) =>
          createStakeholderAction({
            projectId: String(projectId),
            ...Object.fromEntries(FIELDS.map((f) => [f, text(f)])),
          })
        }
        savedText={(saved) => stakeholdersMessages.stakeholderAdded(stakeholderOption(saved).name)}
        onSaved={(saved) => onCreated(stakeholderOption(saved))}
        onClose={onCancel}
      >
        {(errors) => (
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map((field, index) => (
              <Field key={field} label={LABELS[field]} name={field} errors={errors[field]}>
                <Input
                  name={field}
                  type={field === "emailAddress" ? "email" : "text"}
                  defaultValue={start[field] ?? ""}
                  autoFocus={index === 0}
                />
              </Field>
            ))}
          </div>
        )}
      </QuickAddDialog>
    </OwnEvents>
  );
}
