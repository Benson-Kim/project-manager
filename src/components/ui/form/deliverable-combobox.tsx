"use client";

import { useState } from "react";
import { useAddDeliverable, useCanAddDeliverable } from "@/components/ui/form/add-rights";
import { AddingCombobox, type AddDialogProps } from "@/components/ui/form/adding-combobox";
import type { ComboboxOption } from "@/components/ui/form/combobox";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input } from "@/components/ui/form/inputs";
import { MultiSelect, type MultiSelectOption } from "@/components/ui/form/multi-select";
import { OwnEvents } from "@/components/ui/form/own-events";
import { QuickAddDialog } from "@/components/ui/form/quick-add-dialog";
import { toDateInput } from "@/lib/format";
import { keyDeliverables as keyDeliverablesMessages } from "@/lib/messages/wbs";

const D = keyDeliverablesMessages;

/** A deliverable just added from a picker. */
export interface AddedDeliverable {
  id: number;
  label: string;
  /** Its expected date, YYYY-MM-DD. */
  end: string;
}

/** Pick one of the project's deliverables, or add one on the spot when the viewer may. */
export function DeliverableCombobox({
  projectId,
  name,
  options,
  defaultValue,
  emptyLabel,
  parentId = null,
  onSelect,
  onAdded,
}: {
  projectId: number;
  name: string;
  options: readonly ComboboxOption[];
  defaultValue: string;
  /** Offers no deliverable at all, under this wording. */
  emptyLabel?: string;
  /** The item a new deliverable goes under; null is the top level. */
  parentId?: number | null;
  onSelect?: (option: ComboboxOption | null) => void;
  /** Told of a new deliverable before it is picked. */
  onAdded?: (deliverable: AddedDeliverable) => void;
}) {
  const canAdd = useCanAddDeliverable(projectId);
  return (
    <AddingCombobox
      name={name}
      defaultValue={defaultValue}
      options={[
        ...(emptyLabel === undefined ? [] : [{ value: "", label: emptyLabel }]),
        ...options,
      ]}
      onSelect={onSelect}
      add={
        canAdd
          ? {
              label: D.addNew,
              dialog: ({ name: typed, onCreated, onClose }) => (
                <NewDeliverableDialog
                  projectId={projectId}
                  parentId={parentId}
                  name={typed}
                  onClose={onClose}
                  onAdded={(deliverable) => {
                    onAdded?.(deliverable);
                    onCreated({ value: String(deliverable.id), label: deliverable.label });
                  }}
                />
              ),
            }
          : undefined
      }
    />
  );
}

/** The shared MultiSelect over a project's deliverables, with the same "Add a deliverable". */
export function DeliverableMultiSelect({
  projectId,
  canAdd: allowed,
  onAdd,
  ...rest
}: Omit<React.ComponentProps<typeof MultiSelect>, "addNew"> & {
  projectId: number;
  /** Where no project layout says it (a board outside projects); the action checks it again. */
  canAdd?: boolean;
  onAdd: (option: MultiSelectOption) => void;
}) {
  const here = useCanAddDeliverable(projectId);
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <>
      <MultiSelect
        {...rest}
        onAdd={onAdd}
        addNew={(allowed ?? here) ? { label: D.addNew, onChoose: setTyped } : undefined}
      />
      {typed === null ? null : (
        <OwnEvents>
          <NewDeliverableDialog
            projectId={projectId}
            parentId={null}
            name={typed}
            onClose={() => setTyped(null)}
            onAdded={({ id, label }) => {
              onAdd({ id, label });
              setTyped(null);
            }}
          />
        </OwnEvents>
      )}
    </>
  );
}

/** A deliverable's name and dates; it joins the work breakdown as the last item of its level. */
function NewDeliverableDialog({
  projectId,
  parentId,
  name,
  onAdded,
  onClose,
}: Pick<AddDialogProps, "name" | "onClose"> & {
  projectId: number;
  parentId: number | null;
  onAdded: (deliverable: AddedDeliverable) => void;
}) {
  const addDeliverable = useAddDeliverable();
  const [today] = useState(() => {
    const now = new Date();
    return toDateInput(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
  });
  return (
    <QuickAddDialog
      title={D.newDeliverable}
      testId="deliverable"
      save={async (text) => {
        const label = text("name").trim();
        const end = text("end");
        const result = await addDeliverable({
          projectId,
          name: label,
          parentId,
          afterId: null,
          start: text("start"),
          end,
        });
        return result.ok ? { ok: true, data: { id: result.data.id, label, end } } : result;
      }}
      savedText={(deliverable) => D.added(deliverable.label)}
      // The breakdown's own editor needs no refresh, so the action asks for none.
      refresh
      onSaved={onAdded}
      onClose={onClose}
    >
      {(errors) => (
        <>
          <Field label={D.deliverable} name="name" errors={errors.name}>
            <Input name="name" required maxLength={4000} defaultValue={name} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={D.startDate} name="start" errors={errors.start}>
              <DatePicker name="start" defaultValue={today} />
            </Field>
            <Field label={D.deadline} name="end" errors={errors.end}>
              <DatePicker name="end" defaultValue={today} />
            </Field>
          </div>
        </>
      )}
    </QuickAddDialog>
  );
}
