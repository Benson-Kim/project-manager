"use client";

import {
  actions,
  app,
  confirmDelete as confirmDeleteMessages,
  errors,
  feedback,
} from "@/lib/messages/common";
import { parkingLot, stakeholders as stakeholdersMessages } from "@/lib/messages/projects";
import { StakeholderSelect } from "@/modules/stakeholders/components/stakeholder-picker";
import { PersonPicker } from "@/modules/people/components/person-picker";
import type { StakeholderOption } from "@/modules/stakeholders/repository/stakeholder-options";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { useSingleSave } from "@/components/ui/form/use-single-save";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import type { ConflictRecovery } from "@/components/ui/conflict-recovery";
import { useFormRecovery } from "@/components/ui/form/use-form-recovery";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Sheet } from "@/components/ui/dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { FIELD_PAIR } from "@/components/ui/form/field-row";
import { Textarea } from "@/components/ui/form/inputs";
import { ListSelect } from "@/components/ui/form/list-select";
import { useUnsavedChangesGuard } from "@/components/ui/form/use-unsaved-changes-guard";
import { useZodForm } from "@/components/ui/form/use-zod-form";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { useToast } from "@/components/ui/toast";
import { sheetUndo } from "@/lib/undo/steps";
import { usePageHistory } from "@/components/undo/page-history";
import { PARKING_LOT_STATUS, type ParkingLotItemRow } from "../schemas/parking-lot-item";
import {
  parkingLotItemFormSchema,
  updateParkingLotItemFormSchema,
  parkingLotItemFormValues,
} from "../schemas/parking-lot-item-form";
import {
  createParkingLotItemAction,
  deleteParkingLotItemAction,
  updateParkingLotItemAction,
} from "../actions";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { notifySaved } from "@/lib/cross-window";

/** A stored participant who is not in the list keeps their id, without a name. */
function withStored(options: StakeholderOption[], stored: number | null): StakeholderOption[] {
  return stored === null || options.some((o) => o.stakeholderId === stored)
    ? options
    : [...options, { stakeholderId: stored, name: stakeholdersMessages.notOnProject }];
}

/**
 * Parking lot detail/edit sheet (ADR-0010 default pattern): URL-synced via ?id=
 * (numeric id or "new"); closing clears the param. Project scope travels as a
 * hidden field. Status is a managed list (migration 031); a new item starts Active.
 */
export function ParkingLotItemSheet({
  item,
  isNew,
  projectId,
  canEdit,
  canDelete,
  participants,
}: {
  item: ParkingLotItemRow | null;
  participants: StakeholderOption[];
  isNew: boolean;
  projectId: number;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const { update, searchParams } = useListUrlState();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const pageHistory = usePageHistory();
  const undoStep = sheetUndo<ParkingLotItemRow>({
    moduleKey: "parking-lot",
    idOf: (row) => row.ParkingLotItemId,
    nameOf: (row) => row.ParkingLotItem,
    before: item,
    toFormValues: parkingLotItemFormValues,
    update: updateParkingLotItemAction,
    create: createParkingLotItemAction,
    remove: (row) =>
      deleteParkingLotItemAction({ parkingLotItemId: row.ParkingLotItemId, rowVer: row.RowVer }),
  });
  const schema = item ? updateParkingLotItemFormSchema : parkingLotItemFormSchema;
  const form = useZodForm(schema);
  const [pending, startTransition] = useSingleSave();
  const [summary, setSummary] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const recordKey = item ? item.ParkingLotItemId : isNew ? "new" : "closed";
  const serverKey = item ? `${item.ParkingLotItemId}:${item.RowVer}` : isNew ? "new" : "closed";
  const [shownRecordKey, setShownRecordKey] = useState(recordKey);
  const [shownServerKey, setShownServerKey] = useState(serverKey);
  const [shownRowVer, setShownRowVer] = useState(item?.RowVer ?? 0);
  const [formSeq, setFormSeq] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const pendingNavRef = useRef<(() => void) | null>(null);
  const { markClean } = useUnsavedChangesGuard(isDirty);

  if (shownRecordKey !== recordKey) {
    setShownRecordKey(recordKey);
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setIsDirty(false);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  } else if (shownServerKey !== serverKey && !isDirty) {
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    setFormSeq((seq) => seq + 1);
  }

  useEffect(() => {
    function handleBeforeNavigate(e: Event) {
      if (!isDirty) return;
      e.preventDefault();
      const detail = (e as CustomEvent<{ resume?: unknown }>).detail;
      const resume = typeof detail?.resume === "function" ? (detail.resume as () => void) : null;
      pendingNavRef.current = resume;
      setShowUnsaved(true);
    }
    window.addEventListener("before-navigate", handleBeforeNavigate);
    return () => window.removeEventListener("before-navigate", handleBeforeNavigate);
  }, [isDirty]);

  const close = () => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    setSummary(null);
    setConflict(false);
    form.reset();
    // Preserve the current page: update() strips 'page' unless explicitly included.
    const currentPage = searchParams.get("page");
    update({ id: null, ...(currentPage ? { page: currentPage } : {}) });
  };

  const reloadAfterConflict = () => {
    markClean();
    setIsDirty(false);
    setShowUnsaved(false);
    setConflict(false);
    setSummary(null);
    form.reset();
    setShownServerKey(serverKey);
    setShownRowVer(item?.RowVer ?? 0);
    setFormSeq((seq) => seq + 1);
    router.refresh();
  };

  const { track, recovery: baseRecovery } = useFormRecovery({
    name: item?.ParkingLotItem ?? parkingLot.newItem,
    identity: ["parkingLotItemId", "rowVer"],
    create: createParkingLotItemAction,
    onCreated: () => {
      markClean();
      setConflict(false);
      setSummary(null);
      close();
    },
  });
  const recovery: ConflictRecovery = { ...baseRecovery, discard: reloadAfterConflict };

  const discardAndNavigate = () => {
    const resume = pendingNavRef.current;
    pendingNavRef.current = null;
    close();
    resume?.();
  };

  const requestClose = () => {
    pendingNavRef.current = null;
    if (isDirty) {
      setShowUnsaved(true);
    } else {
      close();
    }
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    track(formEl);
    if (!form.validate(formEl)) {
      setSummary(errors.summaryTitle);
      return;
    }
    setSummary(null);
    setConflict(false);
    const data = new FormData(formEl);
    startTransition(async () => {
      try {
        const result = item
          ? await updateParkingLotItemAction(data)
          : await createParkingLotItemAction(data);
        if (result.ok) {
          const step = undoStep(result.data, data, pageHistory.book);
          if (step) pageHistory.record(step);
          toast({
            variant: "success",
            title: item ? feedback.saved : feedback.created,
          });
          announce(item ? feedback.saved : feedback.created);
          close();
          router.refresh();
          notifySaved();
        } else {
          if (result.error.code === "UNAUTHENTICATED") {
            router.push(`/login?reason=expired`);
            return;
          }
          form.applyResult(result);
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      } catch {
        setSummary(errors.INTERNAL);
      }
    });
  };

  const onDelete = () => {
    if (!item) return;
    startTransition(async () => {
      try {
        const result = await deleteParkingLotItemAction({
          parkingLotItemId: item.ParkingLotItemId,
          rowVer: shownRowVer,
        });
        setConfirmDelete(false);
        if (result.ok) {
          toast({ variant: "success", title: feedback.deleted });
          announce(feedback.deleted);
          close();
          router.refresh();
          notifySaved();
        } else {
          if (result.error.code === "UNAUTHENTICATED") {
            router.push(`/login?reason=expired`);
            return;
          }
          setSummary(result.error.message);
          if (result.error.code === "CONFLICT") setConflict(true);
        }
      } catch {
        setConfirmDelete(false);
        setSummary(errors.INTERNAL);
      }
    });
  };

  const open = isNew || item !== null;

  const sheetTitle = item
    ? (item.ParkingLotItem ?? app.untitled).length > 60
      ? (item.ParkingLotItem ?? app.untitled).slice(0, 57) + "…"
      : (item.ParkingLotItem ?? app.untitled)
    : parkingLot.newItem;

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
        }}
        title={sheetTitle}
      >
        <form
          key={`${recordKey}:${formSeq}`}
          ref={track}
          noValidate
          onBlur={canEdit ? form.onBlur : undefined}
          onSubmit={onSubmit}
          data-testid="parking-lot-form"
          className="flex flex-col gap-5"
        >
          <ErrorSummary message={summary} />
          <ConflictRecoveryButton conflict={conflict} recovery={recovery} />

          {/* Hidden fields */}
          <input type="hidden" name="projectId" value={item?.ProjectId ?? projectId} />
          {item ? (
            <>
              <input type="hidden" name="parkingLotItemId" value={item.ParkingLotItemId} />
              <input type="hidden" name="rowVer" value={shownRowVer} />
            </>
          ) : null}

          {!canEdit ? (
            <p id="read-only-desc" className="sr-only">
              {app.readOnly}
            </p>
          ) : null}
          <fieldset
            disabled={!canEdit}
            aria-describedby={!canEdit ? "read-only-desc" : undefined}
            className="flex flex-col gap-5"
            onChange={() => setIsDirty(true)}
          >
            <Field
              label={parkingLot.item}
              name="parkingLotItem"
              errors={form.errors.parkingLotItem}
            >
              <Textarea name="parkingLotItem" rows={4} defaultValue={item?.ParkingLotItem ?? ""} />
            </Field>

            <Field
              label={parkingLot.participant}
              name="stakeholderId"
              errors={form.errors.stakeholderId}
            >
              <StakeholderSelect
                name="stakeholderId"
                projectId={canEdit ? projectId : undefined}
                options={withStored(participants, item?.StakeholderId ?? null)}
                defaultValue={item?.StakeholderId ?? null}
                onSelect={() => setIsDirty(true)}
              />
            </Field>

            <Field
              label={parkingLot.followUpActions}
              name="followUpActions"
              errors={form.errors.followUpActions}
            >
              <RichTextEditor name="followUpActions" defaultValue={item?.FollowUpActions} />
            </Field>

            <div className={FIELD_PAIR}>
              <Field label={parkingLot.owner} name="owner" errors={form.errors.owner}>
                <PersonPicker
                  personIdName="ownerPersonId"
                  textName="owner"
                  keepName
                  defaultPersonId={item?.OwnerPersonId ?? null}
                  defaultPersonName={item?.Owner}
                  defaultText={item?.Owner}
                  onSelect={() => setIsDirty(true)}
                />
              </Field>
              <Field label={parkingLot.status} name="status" errors={form.errors.status}>
                <ListSelect
                  list="parking-lot-item.status"
                  current={item?.Status}
                  name="status"
                  defaultValue={item?.Status ?? PARKING_LOT_STATUS.active}
                ></ListSelect>
              </Field>
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2 py-2">
            {canEdit ? (
              <Button type="submit" pending={pending} data-testid="parking-lot-save">
                {actions.save}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" onClick={requestClose}>
              {actions.cancel}
            </Button>
            {item && canDelete ? (
              <Button
                type="button"
                variant="danger"
                data-testid="parking-lot-delete"
                onClick={() => setConfirmDelete(true)}
              >
                {actions.delete}
              </Button>
            ) : null}
          </div>
        </form>

        {item ? (
          <ConfirmDialog
            open={confirmDelete}
            onOpenChange={setConfirmDelete}
            title={confirmDeleteMessages.title(
              parkingLot.entity,
              (item.ParkingLotItem ?? app.untitled).length > 40
                ? (item.ParkingLotItem ?? app.untitled).slice(0, 37) + "…"
                : (item.ParkingLotItem ?? app.untitled),
            )}
            body={confirmDeleteMessages.body}
            confirmLabel={actions.delete}
            onConfirm={onDelete}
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
