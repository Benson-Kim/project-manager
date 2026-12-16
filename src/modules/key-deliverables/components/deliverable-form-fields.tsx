"use client";

import { Field } from "@/components/ui/form/field";
import { DatePicker, Input, Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { VisibilitySelect } from "@/components/ui/form/visibility-select";
import { toDateInput } from "@/lib/format";
import { projects, visibility } from "@/lib/messages/projects";
import { keyDeliverables } from "@/lib/messages/wbs";
import { StakeholderMultiSelect } from "@/modules/stakeholders/components/stakeholder-picker";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import type { KeyDeliverableRow } from "../schemas/key-deliverable";

function numberText(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

export function DeliverableFormFields({
  projectId,
  deliverable,
  defaultStart,
  rolledUp,
  milestone,
  isExternal,
  canEdit,
  canAddStakeholder,
  focusField,
  assigneeOptions,
  selectedAssignees,
  errors,
  onAddAssignee,
  onRemoveAssignee,
}: {
  projectId: number;
  deliverable?: KeyDeliverableRow;
  defaultStart: Date;
  rolledUp: boolean;
  milestone: boolean;
  isExternal: boolean;
  canEdit: boolean;
  canAddStakeholder: boolean;
  focusField: "assignees" | null;
  assigneeOptions: StakeholderOption[];
  selectedAssignees: { id: number; name: string }[];
  errors: Record<string, string[]>;
  onAddAssignee: (opt: StakeholderOption) => void;
  onRemoveAssignee: (id: number) => void;
}) {
  return (
    <fieldset disabled={!canEdit} className="flex flex-col gap-4">
      <Field
        label={keyDeliverables.deliverable}
        name="keyRequirement"
        errors={errors.keyRequirement}
      >
        <Textarea name="keyRequirement" defaultValue={deliverable?.KeyRequirement ?? ""} />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field
          label={
            milestone
              ? keyDeliverables.milestoneDate
              : rolledUp
                ? keyDeliverables.rolledUp(keyDeliverables.startDate)
                : keyDeliverables.startDate
          }
          name="startDate"
          errors={errors.startDate}
        >
          <DatePicker
            name="startDate"
            readOnly={rolledUp}
            defaultValue={toDateInput(deliverable ? deliverable.StartDate : defaultStart)}
          />
        </Field>
        {milestone ? null : (
          <Field
            label={
              rolledUp
                ? keyDeliverables.rolledUp(keyDeliverables.deadline)
                : keyDeliverables.deadline
            }
            name="deadline"
            errors={errors.deadline}
          >
            <DatePicker
              name="deadline"
              readOnly={rolledUp}
              defaultValue={toDateInput(deliverable?.Deadline)}
            />
          </Field>
        )}
        <Field
          label={keyDeliverables.requestedDate}
          name="requestedDate"
          errors={errors.requestedDate}
        >
          <DatePicker name="requestedDate" defaultValue={toDateInput(deliverable?.RequestedDate)} />
        </Field>
        {/* No stored-date pair: an actual date may fall either side of the one it was
            aimed at, so there is no order for the form to check. */}
        <Field label={keyDeliverables.actualDate} name="actualDate" errors={errors.actualDate}>
          <DatePicker name="actualDate" defaultValue={toDateInput(deliverable?.ActualDate)} />
        </Field>
        <Field label={keyDeliverables.status} name="status" errors={errors.status}>
          <ListSelect
            list="key-deliverable.status"
            current={deliverable?.Status}
            name="status"
            defaultValue={deliverable?.Status ?? ""}
          >
            <option value="">{projects.none}</option>
          </ListSelect>
        </Field>
        <Field label={keyDeliverables.priority} name="priority" errors={errors.priority}>
          <ListSelect
            list="key-deliverable.priority"
            current={deliverable?.Priority}
            name="priority"
            defaultValue={deliverable?.Priority ?? ""}
          >
            <option value="">{projects.none}</option>
          </ListSelect>
        </Field>
        {rolledUp ? null : (
          <>
            <Field
              label={keyDeliverables.schedule.percentComplete}
              name="percentComplete"
              errors={errors.percentComplete}
            >
              <Input
                name="percentComplete"
                inputMode="decimal"
                placeholder={keyDeliverables.schedule.notStated}
                defaultValue={numberText(deliverable?.PercentComplete)}
              />
            </Field>
            <Field
              label={keyDeliverables.schedule.plannedHours}
              name="plannedHours"
              errors={errors.plannedHours}
            >
              <Input
                name="plannedHours"
                inputMode="decimal"
                defaultValue={numberText(deliverable?.PlannedHours)}
              />
            </Field>
          </>
        )}
        <Field label={visibility.label} name="visibilityScope" errors={errors.visibilityScope}>
          <VisibilitySelect
            name="visibilityScope"
            defaultValue={deliverable?.VisibilityScope ?? "Shared"}
            isExternal={isExternal}
            testId="deliverable-visibility"
          />
        </Field>
      </div>

      <Field label={keyDeliverables.assignees} name="assigneeIds[]">
        <StakeholderMultiSelect
          projectId={projectId}
          canAdd={canAddStakeholder}
          options={assigneeOptions}
          selected={selectedAssignees}
          disabled={!canEdit}
          inputName="assigneeIds[]"
          removeLabel={keyDeliverables.removeAssignee}
          emptyPlaceholder={keyDeliverables.unassigned}
          autoFocus={focusField === "assignees" && canEdit}
          onAdd={onAddAssignee}
          onRemove={onRemoveAssignee}
        />
      </Field>
    </fieldset>
  );
}
