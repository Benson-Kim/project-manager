"use client";

import { DeliverableCombobox } from "@/modules/key-deliverables/components/deliverable-combobox";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Attachments } from "@/components/ui/attachments/attachments";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { DatePicker, Input, Select, Switch, Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { SectionHeading } from "@/components/ui/form/section-heading";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { useToast } from "@/components/ui/toast";
import { toDateInput } from "@/lib/format";
import { messages } from "@/lib/messages";
import {
  createDailyActivityAction,
  deleteDailyActivityAction,
  updateDailyActivityAction,
} from "../actions";
import {
  NO_LINK_OPTIONS,
  type DailyActivityLinkOptions,
  type DailyActivityRow,
  type LinkOption,
} from "../schemas/daily-activity";
import {
  dailyActivityFormSchema,
  updateDailyActivityFormSchema,
} from "../schemas/daily-activity-form";
import { buildTodoFromDailyActivityAction } from "@/modules/todo-items/actions";
import type { AttachmentRow } from "@/modules/file-storage/schemas/attachment";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { notifySaved } from "@/lib/cross-window";
import { PersonPicker } from "@/modules/people/components/person-picker";

const T = messages.financialControl.time;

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

/**
 * Daily Activity detail/edit sheet  default pattern): edit is the
 * default content, URL-synced via ?id= (numeric id or "new"); closing clears
 * the param. Project scope travels as a hidden field .
 */
export function DailyActivitySheet({
  activity,
  attachments = null,
  uploadsEnabled,
  isNew,
  projectId,
  canEdit,
  canDelete,
  canCreateTodo,
  linkOptions = NO_LINK_OPTIONS,
}: {
  activity: DailyActivityRow | null;
  /** The open activity's attachments (usp_DailyActivity_ListFiles); null when none is open. */
  attachments?: AttachmentRow[] | null;
  /** False on a desktop PC whose uploads folder is not set up yet (ADR-0026 §9). */
  uploadsEnabled: boolean;
  isNew: boolean;
  projectId: number | null;
  canEdit: boolean;
  canDelete: boolean;
  canCreateTodo?: boolean;
  /** What this project's time can be logged against; empty on the cross-project page. */
  linkOptions?: DailyActivityLinkOptions;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { update } = useListUrlState();
  const schema = activity ? updateDailyActivityFormSchema : dailyActivityFormSchema;
  const form = useZodForm(schema);
  const [buildPending, startBuildTransition] = useTransition();
  const [buildSummary, setBuildSummary] = useState<string | null>(null);

  const close = () => update({ id: null });
  // Time is logged against items of the activity's own project; a project-less one has none.
  const hasProject = (activity ? activity.ProjectId : projectId) !== null;

  const {
    pending,
    summary,
    conflict,
    recovery,
    confirmDelete,
    setConfirmDelete,
    onSubmit,
    onDelete,
    markDirty,
    showUnsaved,
    setShowUnsaved,
    requestClose,
    discardAndNavigate,
  } = useSheetFormActions({
    isEdit: activity !== null,
    onSuccess: close,
    form,
    createAction: createDailyActivityAction,
    copy: {
      name: activity?.Task ?? activity?.MyActivity ?? messages.dailyActivities.newActivity,
      identity: ["dailyActivityId", "rowVer"],
    },
    updateAction: updateDailyActivityAction,
    deleteAction: () =>
      deleteDailyActivityAction({
        dailyActivityId: activity!.DailyActivityId,
        rowVer: activity!.RowVer,
      }),
  });

  const onBuildTodo = () => {
    if (!activity) return;
    startBuildTransition(async () => {
      const result = await buildTodoFromDailyActivityAction({
        dailyActivityId: activity.DailyActivityId,
      });
      if (result.ok) {
        toast({ variant: "success", title: messages.dailyActivities.todoCreated });
        router.refresh();
        notifySaved();
      } else {
        setBuildSummary(result.error.message);
      }
    });
  };

  const open = isNew || activity !== null;
  const title = activity
    ? (activity.Task ?? activity.MyActivity ?? messages.app.untitled)
    : messages.dailyActivities.newActivity;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={title}
      >
        <form
          noValidate
          onChange={canEdit ? markDirty : undefined}
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="daily-activity-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />
          <input type="hidden" name="projectId" value={activity?.ProjectId ?? projectId ?? 0} />
          {activity ? (
            <>
              <input type="hidden" name="dailyActivityId" value={activity.DailyActivityId} />
              <input type="hidden" name="rowVer" value={activity.RowVer} />
              <StoredDates
                dates={{
                  requestDate: activity.RequestDate,
                  completeDate: activity.CompleteDate,
                }}
              />
            </>
          ) : null}

          <fieldset disabled={!canEdit} className="flex flex-col gap-5">
            {/* ── Activity section ── */}
            <section aria-labelledby="activity-section-heading" className="flex flex-col gap-4">
              <SectionHeading id="activity-section-heading">
                {messages.dailyActivities.activitySection}
              </SectionHeading>
              <Field label={messages.dailyActivities.task} name="task" errors={form.errors.task}>
                <Textarea name="task" rows={3} defaultValue={activity?.Task ?? ""} />
              </Field>
              <Field
                label={messages.dailyActivities.myActivity}
                name="myActivity"
                errors={form.errors.myActivity}
              >
                <Textarea name="myActivity" rows={3} defaultValue={activity?.MyActivity ?? ""} />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field
                  label={messages.dailyActivities.activityDate}
                  name="activityDate"
                  errors={form.errors.activityDate}
                >
                  <DatePicker
                    name="activityDate"
                    defaultValue={toDateInput(activity?.ActivityDate)}
                  />
                </Field>
                <Field
                  label={messages.dailyActivities.requestDate}
                  name="requestDate"
                  errors={form.errors.requestDate}
                >
                  <DatePicker
                    name="requestDate"
                    defaultValue={toDateInput(activity?.RequestDate)}
                  />
                </Field>
                <Field
                  label={messages.dailyActivities.completeDate}
                  name="completeDate"
                  errors={form.errors.completeDate}
                >
                  <DatePicker
                    name="completeDate"
                    defaultValue={toDateInput(activity?.CompleteDate)}
                  />
                </Field>
              </div>
              <Field
                label={messages.dailyActivities.activityStatus}
                name="activityStatusId"
                errors={form.errors.activityStatusId}
              >
                <ListSelect
                  list="daily-activity.status"
                  current={activity?.ActivityStatusId}
                  currentLabel={activity?.ActivityStatus}
                  name="activityStatusId"
                  defaultValue={activity?.ActivityStatusId ? String(activity.ActivityStatusId) : ""}
                >
                  <option value="">{messages.dailyActivities.noStatus}</option>
                </ListSelect>
              </Field>
            </section>

            {/* ── Details section ── */}
            <section aria-labelledby="activity-details-heading" className="flex flex-col gap-4">
              <SectionHeading id="activity-details-heading">
                {messages.dailyActivities.detailsSection}
              </SectionHeading>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={messages.dailyActivities.requester}
                  name="requester"
                  errors={form.errors.requester}
                >
                  <PersonPicker
                    personIdName="requesterPersonId"
                    textName="requester"
                    defaultPersonId={activity?.RequesterPersonId}
                    defaultPersonName={activity?.RequesterPersonName}
                    defaultText={activity?.Requester}
                    onSelect={canEdit ? markDirty : undefined}
                  />
                </Field>
                <Field
                  label={messages.dailyActivities.assignedTo}
                  name="assignedTo"
                  errors={form.errors.assignedTo}
                >
                  <PersonPicker
                    personIdName="assignedToPersonId"
                    textName="assignedTo"
                    defaultPersonId={activity?.AssignedToPersonId}
                    defaultPersonName={activity?.AssignedToPersonName}
                    defaultText={activity?.AssignedTo}
                    onSelect={canEdit ? markDirty : undefined}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={messages.dailyActivities.contactMethod}
                  name="contactMethod"
                  errors={form.errors.contactMethod}
                >
                  <ListSelect
                    list="daily-activity.contact-method"
                    current={activity?.ContactMethod}
                    name="contactMethod"
                    defaultValue={activity?.ContactMethod ?? ""}
                  >
                    <option value="">{messages.dailyActivities.noStatus}</option>
                  </ListSelect>
                </Field>
                <Field
                  label={messages.dailyActivities.taskType}
                  name="taskType"
                  errors={form.errors.taskType}
                >
                  <ListSelect
                    list="daily-activity.task-type"
                    current={activity?.TaskType}
                    name="taskType"
                    defaultValue={activity?.TaskType ?? ""}
                  >
                    <option value="">{messages.dailyActivities.allTaskTypes}</option>
                  </ListSelect>
                </Field>
              </div>
            </section>

            {/* ── Metrics section ── */}
            <section aria-labelledby="activity-metrics-heading" className="flex flex-col gap-4">
              <SectionHeading id="activity-metrics-heading">
                {messages.dailyActivities.metricsSection}
              </SectionHeading>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label={messages.dailyActivities.timeSpent}
                  name="timeSpent"
                  errors={form.errors.timeSpent}
                >
                  <Input
                    type="number"
                    name="timeSpent"
                    min={0}
                    max={9999.99}
                    step={0.01}
                    aria-label={`${messages.dailyActivities.timeSpent} (${messages.dailyActivities.timeSpentSuffix})`}
                    defaultValue={
                      activity?.TimeSpent !== null ? String(activity?.TimeSpent ?? "") : ""
                    }
                  />
                </Field>
                <Field
                  label={messages.dailyActivities.progress}
                  name="progress"
                  errors={form.errors.progress}
                >
                  <Input
                    type="number"
                    name="progress"
                    min={0}
                    max={100}
                    aria-label={`${messages.dailyActivities.progress} (${messages.dailyActivities.progressSuffix})`}
                    defaultValue={
                      activity?.Progress !== null ? String(activity?.Progress ?? "") : ""
                    }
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
                    errors={form.errors.keyDeliverableId}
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
                      onSelect={canEdit ? markDirty : undefined}
                    />
                  </Field>
                  <Field label={T.boardCard} name="boardCardId" errors={form.errors.boardCardId}>
                    <LinkSelect
                      name="boardCardId"
                      options={linkOptions.boardCards}
                      current={activity?.BoardCardId ?? null}
                    />
                  </Field>
                  <Field
                    label={T.financialLine}
                    name="financialLineId"
                    errors={form.errors.financialLineId}
                  >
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
                <Field
                  label={T.hourlyRate}
                  name="hourlyRateSnapshot"
                  errors={form.errors.hourlyRateSnapshot}
                >
                  <Input
                    type="number"
                    name="hourlyRateSnapshot"
                    min={0}
                    step={0.01}
                    defaultValue={
                      activity?.HourlyRateSnapshot != null
                        ? String(activity.HourlyRateSnapshot)
                        : ""
                    }
                  />
                </Field>
              </div>
              <Field
                label={messages.dailyActivities.comments}
                name="comments"
                errors={form.errors.comments}
              >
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

          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="daily-activity-save">
                {messages.actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {messages.actions.cancel}
            </Button>
            {activity && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="daily-activity-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {messages.actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {/* ── Build to-do section (req 13.1) — shown when viewing an existing activity and canCreateTodo ── */}
        {activity && canCreateTodo ? (
          <div className="flex flex-col gap-2 border-t border-line pt-4 px-4">
            {buildSummary ? (
              <p className="text-sm text-red-600" role="alert">
                {buildSummary}
              </p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              pending={buildPending}
              data-testid="build-todo-from-activity"
              onClick={onBuildTodo}
            >
              {messages.dailyActivities.buildTodo}
            </Button>
          </div>
        ) : null}

        {activity ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={messages.confirmDelete.title(
              messages.dailyActivities.entity,
              activity.Task ?? activity.MyActivity ?? messages.app.untitled,
            )}
            body={messages.confirmDelete.body}
            confirmLabel={messages.actions.delete}
            onConfirm={onDelete}
            pending={pending}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={messages.feedback.unsavedChangesTitle}
        body={messages.feedback.unsavedChangesBody}
        confirmLabel={messages.feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
