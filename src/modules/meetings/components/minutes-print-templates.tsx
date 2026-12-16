"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Select, Switch } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import {
  actions as actionsMessages,
  confirmDelete as confirmDeleteMessages,
} from "@/lib/messages/common";
import { minutesPrint as minutesPrintMessages } from "@/lib/messages/meetings";
import {
  createPrintTemplateAction,
  deletePrintTemplateAction,
  setDefaultPrintTemplateAction,
  updatePrintTemplateAction,
} from "../actions/print-layout";
import { layoutSummary, parseLayoutJson, type MinutesLayout } from "../schemas/print-layout";
import { TEMPLATE_NAME_MAX, type PrintTemplateRow } from "../schemas/print-template";

const P = minutesPrintMessages;

/** A template's paper, page direction and typeface, as the picker lists it. */
export function templateDetails(template: Pick<PrintTemplateRow, "LayoutJson">): string | null {
  const layout = parseLayoutJson(template.LayoutJson);
  if (!layout) return null;
  const { size, orientation, typeface } = layoutSummary(layout);
  return P.templateDetails(P.pageSizes[size], P.orientations[orientation], P.typefaces[typeface]);
}

/**
 * The saved print templates of this meeting's reader: apply one, save the page as one (personal,
 * or shared with the project for a manager), update, make default or delete one the reader may
 * change. A template carries the whole page: arrangement, look and page direction. The procs
 * decide again who may write which.
 */
export function MinutesPrintTemplates({
  templates,
  layout,
  projectId,
  canApply,
  canWrite,
  canShare,
  onApply,
}: {
  /** The reader's personal templates and this project's shared ones. */
  templates: readonly PrintTemplateRow[];
  /** The page as arranged now, for "Save as template" and "Update template". */
  layout: MinutesLayout;
  projectId: number;
  /** Applying a template changes the page shown. */
  canApply: boolean;
  /** The reader may save templates and change the ones the list marks as theirs to change. */
  canWrite: boolean;
  /** A project manager may share a template with the project and change shared ones. */
  canShare: boolean;
  onApply: (layout: MinutesLayout, name: string) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const selected = templates.find((t) => t.MinutesPrintTemplateId === selectedId) ?? null;
  const mayChange = (t: PrintTemplateRow) => canWrite && t.CanEdit;
  const personal = templates.filter((t) => t.ProjectId === null);
  const sharedTemplates = templates.filter((t) => t.ProjectId !== null);

  const run = <T,>(
    task: () => Promise<ActionResult<T>>,
    done: string,
    after?: (data: T) => void,
  ) => {
    setRefusal(null);
    startTransition(async () => {
      const result = await task();
      if (!result.ok) {
        setRefusal(result.error.message);
        return;
      }
      after?.(result.data);
      toast({ variant: "success", title: done });
      announce(done);
      router.refresh();
      notifySaved();
    });
  };

  const apply = () => {
    if (!selected) return;
    const parsed = parseLayoutJson(selected.LayoutJson);
    if (!parsed) return;
    onApply(parsed, selected.Name);
    announce(P.templateApplied(selected.Name));
  };

  const saveAs = () =>
    run(
      () =>
        createPrintTemplateAction({
          name: name.trim(),
          projectId: shared && canShare ? projectId : null,
          layout,
        }),
      P.templateSaved,
      (saved) => {
        setNaming(false);
        setSelectedId(saved.MinutesPrintTemplateId);
      },
    );

  const option = (t: PrintTemplateRow) => {
    const label = t.IsDefault ? P.isDefault(t.Name) : t.Name;
    const details = templateDetails(t);
    return (
      <option key={t.MinutesPrintTemplateId} value={t.MinutesPrintTemplateId}>
        {details ? P.templateOption(label, details) : label}
      </option>
    );
  };

  return (
    <div className="flex flex-col gap-2" data-testid="minutes-print-templates">
      <div role="group" aria-label={P.templates} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm text-ink" htmlFor={`${id}-template`}>
          {P.template}
          <Select
            id={`${id}-template`}
            value={selectedId ?? ""}
            onChange={(event) => setSelectedId(Number(event.target.value) || null)}
            data-testid="print-template-select"
          >
            <option value="">{templates.length === 0 ? P.noTemplates : P.chooseTemplate}</option>
            {personal.length > 0 ? (
              <optgroup label={P.personal}>{personal.map(option)}</optgroup>
            ) : null}
            {sharedTemplates.length > 0 ? (
              <optgroup label={P.shared}>{sharedTemplates.map(option)}</optgroup>
            ) : null}
          </Select>
        </label>
        <Button
          type="button"
          variant="secondary"
          disabled={!selected || !canApply || pending}
          onClick={apply}
          data-testid="print-template-apply"
        >
          {P.applyTemplate}
        </Button>
        {selected && mayChange(selected) ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                run(
                  () =>
                    updatePrintTemplateAction({
                      minutesPrintTemplateId: selected.MinutesPrintTemplateId,
                      name: selected.Name,
                      layout,
                      rowVer: selected.RowVer,
                    }),
                  P.templateUpdated,
                )
              }
              data-testid="print-template-update"
            >
              {P.updateTemplate}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending || selected.IsDefault}
              onClick={() =>
                run(
                  () =>
                    setDefaultPrintTemplateAction({
                      minutesPrintTemplateId: selected.MinutesPrintTemplateId,
                      rowVer: selected.RowVer,
                    }),
                  P.defaultSet(selected.Name),
                )
              }
              data-testid="print-template-default"
            >
              {P.makeDefault}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => setConfirming(true)}
              data-testid="print-template-delete"
            >
              {P.deleteTemplate}
            </Button>
          </>
        ) : null}
        {canWrite ? (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setName("");
              setShared(false);
              setRefusal(null);
              setNaming(true);
            }}
            data-testid="print-template-save-as"
          >
            {P.saveAsTemplate}
          </Button>
        ) : null}
      </div>
      {refusal && !naming ? (
        <p role="alert" className="text-sm text-danger">
          {refusal}
        </p>
      ) : null}

      <Dialog open={naming} onOpenChange={setNaming} title={P.saveAsTemplate}>
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== "") saveAs();
          }}
        >
          <label className="flex flex-col gap-1 text-sm text-ink" htmlFor={`${id}-name`}>
            {P.templateName}
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={TEMPLATE_NAME_MAX}
              required
              autoFocus
              onChange={(event) => setName(event.target.value)}
              data-testid="print-template-name"
            />
          </label>
          {canShare ? (
            <Switch
              label={P.shareWithProject}
              checked={shared}
              onChange={(event) => setShared(event.target.checked)}
            />
          ) : null}
          {refusal ? (
            <p role="alert" className="text-sm text-danger">
              {refusal}
            </p>
          ) : null}
          <DialogActions onCancel={() => setNaming(false)}>
            <Button type="submit" pending={pending} disabled={name.trim() === ""}>
              {P.saveAsTemplate}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={selected ? confirmDeleteMessages.title(P.templateEntity, selected.Name) : ""}
        body={confirmDeleteMessages.body}
        confirmLabel={actionsMessages.delete}
        pending={pending}
        onConfirm={() => {
          if (!selected) return;
          run(
            () =>
              deletePrintTemplateAction({
                minutesPrintTemplateId: selected.MinutesPrintTemplateId,
                rowVer: selected.RowVer,
              }),
            P.templateDeleted,
            () => {
              setConfirming(false);
              setSelectedId(null);
            },
          );
        }}
      />
    </div>
  );
}
