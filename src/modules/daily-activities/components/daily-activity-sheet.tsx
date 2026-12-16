"use client";

import {
  actions,
  app,
  confirmDelete as confirmDeleteMessages,
  feedback,
} from "@/lib/messages/common";
import { dailyActivities } from "@/lib/messages/projects";
import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { StoredDates } from "@/components/ui/form/stored-dates";
import { useSheetFormActions } from "@/components/ui/form/use-sheet-form-actions";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import type { AttachmentRow } from "@/modules/file-storage/schemas/attachment";
import { buildTodoFromDailyActivityAction } from "@/modules/todo-items/actions";
import {
  createDailyActivityAction,
  deleteDailyActivityAction,
  updateDailyActivityAction,
} from "../actions";
import {
  NO_LINK_OPTIONS,
  type DailyActivityLinkOptions,
  type DailyActivityRow,
} from "../schemas/daily-activity";
import {
  dailyActivityFormSchema,
  updateDailyActivityFormSchema,
} from "../schemas/daily-activity-form";
import { DailyActivityFormFields } from "./daily-activity-fields";

/**
 * Daily Activity detail/edit sheet (ADR-0010 default pattern): edit is the
 * default content, URL-synced via ?id= (numeric id or "new"); closing clears
 * the param. Project scope travels as a hidden field.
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
  const [pickerDirty, setPickerDirty] = useState(false);

  const close = () => update({ id: null });
  // Time is logged against items of the activity's own project; a project-less one has none.
  const hasProject = (activity ? activity.ProjectId : projectId) !== null;
  const recordKey = activity ? activity.DailyActivityId : isNew ? "new" : "closed";
  const serverKey = activity
    ? `${activity.DailyActivityId}:${activity.RowVer}`
    : isNew
      ? "new"
      : "closed";
  const resetLocal = useCallback(() => {
    setPickerDirty(false);
    setBuildSummary(null);
  }, []);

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
    formKey,
    shownRowVer,
  } = useSheetFormActions({
    isEdit: activity !== null,
    onSuccess: close,
    form,
    dirty: pickerDirty,
    onClean: resetLocal,
    recordKey,
    serverKey,
    rowVer: activity?.RowVer ?? 0,
    createAction: createDailyActivityAction,
    copy: {
      name: activity?.Task ?? activity?.MyActivity ?? dailyActivities.newActivity,
      identity: ["dailyActivityId", "rowVer"],
    },
    updateAction: updateDailyActivityAction,
    deleteAction: (rowVer: number) =>
      deleteDailyActivityAction({
        dailyActivityId: activity!.DailyActivityId,
        rowVer,
      }),
  });

  const onBuildTodo = () => {
    if (!activity) return;
    startBuildTransition(async () => {
      const result = await buildTodoFromDailyActivityAction({
        dailyActivityId: activity.DailyActivityId,
      });
      if (result.ok) {
        toast({ variant: "success", title: dailyActivities.todoCreated });
        router.refresh();
        notifySaved();
      } else {
        setBuildSummary(result.error.message);
      }
    });
  };

  const open = isNew || activity !== null;
  const title = activity
    ? (activity.Task ?? activity.MyActivity ?? app.untitled)
    : dailyActivities.newActivity;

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
          key={formKey}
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
              <input type="hidden" name="rowVer" value={shownRowVer} />
              <StoredDates
                dates={{
                  requestDate: activity.RequestDate,
                  completeDate: activity.CompleteDate,
                }}
              />
            </>
          ) : null}

          <DailyActivityFormFields
            activity={activity}
            attachments={attachments}
            uploadsEnabled={uploadsEnabled}
            canEdit={canEdit}
            hasProject={hasProject}
            projectId={projectId ?? null}
            linkOptions={linkOptions}
            errors={form.errors}
            onPersonSelect={() => {
              setPickerDirty(true);
              markDirty();
            }}
          />

          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="daily-activity-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {activity && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="daily-activity-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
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
              {dailyActivities.buildTodo}
            </Button>
          </div>
        ) : null}

        {activity ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(
              dailyActivities.entity,
              activity.Task ?? activity.MyActivity ?? app.untitled,
            )}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={() => onDelete(shownRowVer)}
            pending={pending}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={showUnsaved}
        onOpenChange={setShowUnsaved}
        title={feedback.unsavedChangesTitle}
        body={feedback.unsavedChangesBody}
        confirmLabel={feedback.discard}
        onConfirm={discardAndNavigate}
        pending={false}
      />
    </>
  );
}
