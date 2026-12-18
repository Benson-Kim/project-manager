"use client";

import { Attachments } from "@/components/ui/attachments/attachments";
import { Field } from "@/components/ui/form/field";
import { DatePicker, Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { toDateInput } from "@/lib/format";
import { financialControl } from "@/lib/messages/financials";
import { datasheet } from "@/lib/messages/common";
import { dailyActivities } from "@/lib/messages/projects";
import type { AttachmentRow } from "@/modules/file-storage/schemas/attachment";
import { DeliverableCombobox } from "@/components/ui/form/deliverable-combobox";
import { PersonPicker } from "@/modules/people/components/person-picker";
import type {
  DailyActivityLinkOptions,
  DailyActivityRow,
  LinkOption,
} from "../schemas/daily-activity";

const T = financialControl.time;

/** The choices, with a saved link they no longer hold (hidden or since deleted) kept as it is. */
const withCurrent = (options: readonly LinkOption[], current: number | null): LinkOption[] =>
  current === null || options.some((o) => o.value === String(current))
    ? [...options]
    : [{ value: String(current), label: `#${current}` }, ...options];

/** A link select over those choices. */
function LinkSelect({
  name,
  options,
  current,
}: {
  name: string;
  options: readonly LinkOption[];
  current: number | null;
}) {
  return (
    <Select name={name} defaultValue={current === null ? "" : String(current)}>
      <option value="">{T.noLink}</option>
      {withCurrent(options, current).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

export function DailyActivityFormFields({
  activity,
  attachments,
  uploadsEnabled,
  canEdit,
  hasProject,
  projectId,
  linkOptions,
  errors,
  onPersonSelect,
}: {
  activity: DailyActivityRow | null;
  attachments: AttachmentRow[] | null;
  uploadsEnabled: boolean;
  canEdit: boolean;
  hasProject: boolean;
  projectId: number | null;
  linkOptions: DailyActivityLinkOptions;
  errors: Record<string, string[]>;
  onPersonSelect?: () => void;
}) {
  return (
    <fieldset disabled={!canEdit} className="flex flex-col gap-5">
      {/* ── Activity section ── */}
      <section aria-labelledby="activity-section-heading" className="flex flex-col gap-4">
        <SectionHeading id="activity-section-heading">
          {dailyActivities.activitySection}
        </SectionHeading>
        <Field label={dailyActivities.task} name="task" errors={errors.task}>
          <Textarea name="task" rows={3} defaultValue={activity?.Task ?? ""} />
        </Field>
        <Field label={dailyActivities.myActivity} name="myActivity" errors={errors.myActivity}>
          <Textarea name="myActivity" rows={3} defaultValue={activity?.MyActivity ?? ""} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field
            label={dailyActivities.activityDate}
            name="activityDate"
            errors={errors.activityDate}
          >
            <DatePicker name="activityDate" defaultValue={toDateInput(activity?.ActivityDate)} />
          </Field>
          <Field label={dailyActivities.requestDate} name="requestDate" errors={errors.requestDate}>
            <DatePicker name="requestDate" defaultValue={toDateInput(activity?.RequestDate)} />
          </Field>
          <Field
            label={dailyActivities.completeDate}
            name="completeDate"
            errors={errors.completeDate}
          >
            <DatePicker name="completeDate" defaultValue={toDateInput(activity?.CompleteDate)} />
          </Field>
        </div>
        <Field
          label={dailyActivities.activityStatus}
          name="activityStatusId"
          errors={errors.activityStatusId}
        >
          <ListSelect
            list="daily-activity.status"
            current={activity?.ActivityStatusId}
            currentLabel={activity?.ActivityStatus}
            name="activityStatusId"
            defaultValue={activity?.ActivityStatusId ? String(activity.ActivityStatusId) : ""}
          >
            <option value="">{datasheet.noValue}</option>
          </ListSelect>
        </Field>
      </section>

      {/* ── Details section ── */}
      <section aria-labelledby="activity-details-heading" className="flex flex-col gap-4">
        <SectionHeading id="activity-details-heading">
          {dailyActivities.detailsSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={dailyActivities.requester} name="requester" errors={errors.requester}>
            <PersonPicker
              personIdName="requesterPersonId"
              textName="requester"
              defaultPersonId={activity?.RequesterPersonId}
              defaultPersonName={activity?.RequesterPersonName}
              defaultText={activity?.Requester}
              onSelect={canEdit ? onPersonSelect : undefined}
            />
          </Field>
          <Field label={dailyActivities.assignedTo} name="assignedTo" errors={errors.assignedTo}>
            <PersonPicker
              personIdName="assignedToPersonId"
              textName="assignedTo"
              defaultPersonId={activity?.AssignedToPersonId}
              defaultPersonName={activity?.AssignedToPersonName}
              defaultText={activity?.AssignedTo}
              onSelect={canEdit ? onPersonSelect : undefined}
            />
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={dailyActivities.contactMethod}
            name="contactMethod"
            errors={errors.contactMethod}
          >
            <ListSelect
              list="daily-activity.contact-method"
              current={activity?.ContactMethod}
              name="contactMethod"
              defaultValue={activity?.ContactMethod ?? ""}
            >
              <option value="">{datasheet.noValue}</option>
            </ListSelect>
          </Field>
          <Field label={dailyActivities.taskType} name="taskType" errors={errors.taskType}>
            <ListSelect
              list="daily-activity.task-type"
              current={activity?.TaskType}
              name="taskType"
              defaultValue={activity?.TaskType ?? ""}
            >
              <option value="">{datasheet.noValue}</option>
            </ListSelect>
          </Field>
        </div>
      </section>

      {/* ── Metrics section ── */}
      <section aria-labelledby="activity-metrics-heading" className="flex flex-col gap-4">
        <SectionHeading id="activity-metrics-heading">
          {dailyActivities.metricsSection}
        </SectionHeading>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={dailyActivities.timeSpent} name="timeSpent" errors={errors.timeSpent}>
            <Input
              type="number"
              name="timeSpent"
              min={0}
              max={9999.99}
              step={0.01}
              aria-label={`${dailyActivities.timeSpent} (${dailyActivities.timeSpentSuffix})`}
              defaultValue={activity?.TimeSpent !== null ? String(activity?.TimeSpent ?? "") : ""}
            />
          </Field>
          <Field label={dailyActivities.progress} name="progress" errors={errors.progress}>
            <Input
              type="number"
              name="progress"
              min={0}
              max={100}
              aria-label={`${dailyActivities.progress} (${dailyActivities.progressSuffix})`}
              defaultValue={activity?.Progress !== null ? String(activity?.Progress ?? "") : ""}
            />
          </Field>
        </div>
        {hasProject ? (
          <div
            className="grid grid-cols-1 gap-4 sm:grid-cols-3"
            role="group"
            aria-label={T.section}
          >
            <Field
              label={T.keyDeliverable}
              name="keyDeliverableId"
              errors={errors.keyDeliverableId}
            >
              <DeliverableCombobox
                key={linkOptions.keyDeliverables.length > 0 ? "loaded" : "loading"}
                projectId={activity?.ProjectId ?? projectId ?? 0}
                name="keyDeliverableId"
                options={withCurrent(
                  linkOptions.keyDeliverables,
                  activity?.KeyDeliverableId ?? null,
                )}
                defaultValue={String(activity?.KeyDeliverableId ?? "")}
                emptyLabel={T.noLink}
                onSelect={canEdit ? onPersonSelect : undefined}
              />
            </Field>
            <Field label={T.boardCard} name="boardCardId" errors={errors.boardCardId}>
              <LinkSelect
                name="boardCardId"
                options={linkOptions.boardCards}
                current={activity?.BoardCardId ?? null}
              />
            </Field>
            <Field label={T.financialLine} name="financialLineId" errors={errors.financialLineId}>
              <LinkSelect
                name="financialLineId"
                options={linkOptions.financialLines}
                current={activity?.FinancialLineId ?? null}
              />
            </Field>
          </div>
        ) : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Switch
            name="isBillable"
            label={T.billable}
            defaultChecked={activity?.IsBillable ?? false}
          />
          <Field label={T.hourlyRate} name="hourlyRateSnapshot" errors={errors.hourlyRateSnapshot}>
            <Input
              type="number"
              name="hourlyRateSnapshot"
              min={0}
              step={0.01}
              defaultValue={
                activity?.HourlyRateSnapshot != null ? String(activity.HourlyRateSnapshot) : ""
              }
            />
          </Field>
        </div>
        <Field label={dailyActivities.comments} name="comments" errors={errors.comments}>
          <RichTextEditor
            name="comments"
            defaultValue={activity?.Comments}
            imageUpload={{
              owner: "daily-activity",
              ownerId: activity?.DailyActivityId ?? null,
            }}
          />
        </Field>
      </section>

      {/* ── Attachments (ADR-0026): saved activities only; uploads save at once ── */}
      {activity && attachments ? (
        <Attachments
          owner="daily-activity"
          ownerId={activity.DailyActivityId}
          files={attachments}
          canAdd={canEdit}
          canRemove={canEdit}
          uploadsEnabled={uploadsEnabled}
        />
      ) : null}
    </fieldset>
  );
}
