"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ConflictDialog } from "@/components/ui/conflict-dialog";
import {
  copyFileName,
  unsavedText,
  type ConflictRecovery,
  type SaveAsNewOutcome,
} from "@/components/ui/conflict-recovery";
import { Sheet } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import type { ActionResult } from "@/lib/action";
import { notifySaved } from "@/lib/cross-window";
import { confirmDelete as confirmDeleteMessages } from "@/lib/messages/common";
import { pageTemplates as pageTemplatesMessages } from "@/lib/messages/notes";
import {
  createPageTemplateAction,
  deletePageTemplateAction,
  setStarterHiddenAction,
  updatePageTemplateAction,
} from "../../../actions/page-templates";
import { sampleContext } from "../../../notebook/placeholders";
import {
  blankDraft,
  copyName,
  draftFields,
  draftFromEntry,
  draftInput,
  type TemplateDraft,
} from "../../../notebook/template-draft";
import {
  templateLibrary,
  templateMenu,
  type TemplateEntry,
  type TemplatePreviews,
} from "../../../notebook/template-library";
import type { PageTemplate } from "../../../notebook/templates";
import type { PageTemplateLibraryData } from "../../../schemas/page-template";
import { TemplateChooser } from "./template-chooser";
import { TemplateEditor } from "./template-editor";
import { TemplateManager } from "./template-manager";

const M = pageTemplatesMessages;

/** What the server hands the page for its templates. */
export interface PageTemplateSetup {
  data: PageTemplateLibraryData;
  previews: TemplatePreviews;
  /** The viewer's day, YYYY-MM-DD. */
  today: string;
  author: string;
  projectName: string | null;
  /** The person manages the page's project, so they may share a template with it. */
  canShare: boolean;
}

export type TemplatesView =
  | { kind: "choose" }
  | { kind: "manage" }
  | { kind: "edit"; draft: TemplateDraft; back: "manage" | null };

/**
 * The page's templates (ADR-0093): the chooser Insert opens, the manager, and the editor both of
 * them lead to. A refused save never reloads the page: a template changed elsewhere goes to the
 * shared conflict dialog, anything else is said beside the form.
 */
export function PageTemplates({
  view,
  onView,
  setup,
  projectId,
  notebookName,
  onApply,
}: {
  view: TemplatesView | null;
  onView: (view: TemplatesView | null) => void;
  setup: PageTemplateSetup;
  projectId: number | null;
  notebookName: string | null;
  onApply: (template: PageTemplate, mode: "replace" | "new-page") => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const [pending, startTransition] = useTransition();
  const [refusal, setRefusal] = useState<string | null>(null);
  const [written, setWritten] = useState<Record<number, number>>({});
  const [conflict, setConflict] = useState<ConflictRecovery | null>(null);
  const [deleting, setDeleting] = useState<TemplateEntry | null>(null);

  const library = useMemo(() => templateLibrary(setup.data, projectId), [setup.data, projectId]);
  const sample = useMemo(
    () =>
      sampleContext({
        today: setup.today,
        projectName: setup.projectName,
        notebookName,
        author: setup.author,
      }),
    [setup.today, setup.projectName, setup.author, notebookName],
  );
  const showShared = projectId !== null;

  const show = (next: TemplatesView | null) => {
    setRefusal(null);
    onView(next);
  };

  const refused = (error: { code: string; message: string }) =>
    error.code === "QUOTA_EXCEEDED" ? M.quota : error.message;

  const done = (title: string) => {
    toast({ variant: "success", title });
    announce(title);
    router.refresh();
    notifySaved();
  };

  const run = <T,>(
    task: () => Promise<ActionResult<T>>,
    onOk: (data: T) => void,
    onConflict?: () => ConflictRecovery,
  ) => {
    setRefusal(null);
    startTransition(async () => {
      const result = await task();
      if (result.ok) {
        onOk(result.data);
        return;
      }
      if (result.error.code === "CONFLICT" && onConflict) setConflict(onConflict());
      else setRefusal(refused(result.error));
    });
  };

  const createCopy = async (draft: TemplateDraft): Promise<SaveAsNewOutcome> => {
    const result = await createPageTemplateAction(
      draftInput({ ...draft, name: copyName(draft.name) }, projectId),
    );
    if (!result.ok) return { ok: false, message: refused(result.error) };
    router.refresh();
    notifySaved();
    show({ kind: "manage" });
    return { ok: true };
  };

  const recoveryFor = (draft: TemplateDraft): ConflictRecovery => ({
    unsavedCopy: () => ({
      fileName: copyFileName(draft.name, "txt"),
      type: "text/plain;charset=utf-8",
      content: unsavedText([
        { label: M.name, value: draft.name },
        { label: M.description, value: draft.description },
        { label: M.pageTitle, value: draft.title },
        { label: M.typeface, value: draft.fontFamily },
        { label: M.textSize, value: draft.fontSize },
        { label: M.body, value: draft.html },
      ]),
    }),
    saveAsNew: () => createCopy(draft),
    discard: () => {
      router.refresh();
      show({ kind: "manage" });
    },
  });

  const save = (draft: TemplateDraft, back: "manage" | null) => {
    const after = () => {
      done(M.saved);
      show(back ? { kind: back } : null);
    };
    const { id, rowVer } = draft;
    if (id === null || rowVer === null) {
      run(() => createPageTemplateAction(draftInput(draft, projectId)), after);
      return;
    }
    run(
      () => updatePageTemplateAction({ ...draftFields(draft), notePageTemplateId: id, rowVer }),
      (saved) => {
        const next = saved.RowVer;
        if (next !== undefined) setWritten((current) => ({ ...current, [id]: next }));
        after();
      },
      () => recoveryFor(draft),
    );
  };

  const remove = (entry: TemplateEntry) => {
    const row = entry.row;
    setDeleting(null);
    if (!row) return;
    const draft = draftFromEntry(entry, "edit", written);
    run(
      () =>
        deletePageTemplateAction({
          notePageTemplateId: row.NotePageTemplateId,
          rowVer: draft.rowVer ?? row.RowVer,
        }),
      () => done(M.deleted),
      () => recoveryFor(draft),
    );
  };

  const toggleHidden = (entry: TemplateEntry) => {
    const key = entry.starterKey;
    if (!key) return;
    run(
      () => setStarterHiddenAction({ starterKey: key, hidden: !entry.hidden }),
      () => done(entry.hidden ? M.shown(entry.template.name) : M.hidden(entry.template.name)),
    );
  };

  const editing = view?.kind === "edit" ? view : null;
  const managing = view?.kind === "manage" || editing !== null;

  return (
    <>
      <TemplateChooser
        open={view?.kind === "choose"}
        onOpenChange={(open) => show(open ? { kind: "choose" } : null)}
        menu={templateMenu(library)}
        previews={setup.previews}
        showShared={showShared}
        onApply={onApply}
        onManage={() => show({ kind: "manage" })}
      />
      <Sheet
        open={managing}
        onOpenChange={(open) => show(open ? { kind: "manage" } : null)}
        title={
          editing ? (editing.draft.id === null ? M.newTemplate : M.editTemplate) : M.managerTitle
        }
        wide
      >
        {editing ? (
          <TemplateEditor
            key={`${editing.draft.id ?? "new"}-${editing.draft.name}`}
            draft={editing.draft}
            canShare={setup.canShare && projectId !== null}
            sample={sample}
            pending={pending}
            refusal={refusal}
            onSave={(draft) => save(draft, editing.back)}
            onCancel={() => show(editing.back ? { kind: editing.back } : null)}
          />
        ) : (
          <TemplateManager
            library={library}
            showShared={showShared}
            pending={pending}
            refusal={refusal}
            actions={{
              onNew: () => show({ kind: "edit", draft: blankDraft(), back: "manage" }),
              onEdit: (entry) =>
                show({
                  kind: "edit",
                  draft: draftFromEntry(entry, "edit", written),
                  back: "manage",
                }),
              onDuplicate: (entry) =>
                show({ kind: "edit", draft: draftFromEntry(entry, "duplicate"), back: "manage" }),
              onDelete: setDeleting,
              onToggleHidden: toggleHidden,
            }}
          />
        )}
      </Sheet>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? null : setDeleting(null))}
        title={confirmDeleteMessages.title(M.entity, deleting?.template.name ?? "")}
        body={M.deleteBody}
        confirmLabel={M.delete}
        pending={pending}
        onConfirm={() => deleting && remove(deleting)}
      />
      {conflict ? (
        <ConflictDialog
          open
          onOpenChange={(open) => (open ? null : setConflict(null))}
          recovery={conflict}
        />
      ) : null}
    </>
  );
}
