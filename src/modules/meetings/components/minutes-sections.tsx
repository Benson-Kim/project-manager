"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { RichTextEditor } from "@/components/ui/rich-text/rich-text-editor";
import { actions as actionsMessages } from "@/lib/messages/common";
import { meetings as meetingsMessages } from "@/lib/messages/meetings";
import { useEditRowVer } from "@/lib/use-edit-row-version";
import { saveMinutesSectionAction } from "../actions";
import { MINUTES_SECTION_TITLE_MAX, type MinutesSectionKey } from "../minutes-sections";
import type { WorkspaceSection } from "../schemas/meeting";
import { saveMinutesSectionSchema } from "../schemas/meeting-form";
import { useMinutes } from "./minutes-context";
import { MinutesForm } from "./minutes-forms";

const M = meetingsMessages;

const textButton =
  "inline-flex min-h-6 items-center rounded-md px-2 py-1 text-xs text-ink-muted hover:bg-surface-sunken hover:text-ink print:hidden";

/** Renames a built-in section, or adds or edits a box a user added. */
function SectionForm({
  row,
  sectionKey,
  title,
  withBody,
  onDone,
}: {
  row: WorkspaceSection | null;
  sectionKey: MinutesSectionKey | null;
  title: string;
  withBody: boolean;
  onDone: () => void;
}) {
  const { meetingId, answer } = useMinutes();
  const [startedId] = useState(row?.MeetingMinutesSectionId ?? "");
  const rowVer = useEditRowVer(row?.RowVer ?? "", {
    title: row?.Title,
    body: withBody ? row?.Body : undefined,
  });
  return (
    <MinutesForm
      part={`section-${row?.MeetingMinutesSectionId ?? sectionKey ?? "new"}`}
      schema={saveMinutesSectionSchema}
      label={
        row || sectionKey
          ? withBody
            ? M.editItem(title)
            : M.changeSectionTitle(title)
          : M.addSection
      }
      testId="section-form"
      submit={saveMinutesSectionAction}
      closeOnEscape={!withBody}
      onSaved={(workspace) => {
        answer(workspace, withBody);
        onDone();
      }}
      onClose={onDone}
    >
      {(errors) => (
        <>
          <input type="hidden" name="meetingId" value={meetingId} />
          <input type="hidden" name="meetingMinutesSectionId" value={startedId} />
          <input type="hidden" name="sectionKey" value={sectionKey ?? ""} />
          <input type="hidden" name="rowVer" value={rowVer} />
          <Field label={M.sectionTitle} name="title" errors={errors.title}>
            <Input
              name="title"
              defaultValue={row?.Title ?? title}
              maxLength={MINUTES_SECTION_TITLE_MAX}
            />
          </Field>
          {withBody ? (
            <Field label={M.sectionBody} name="body" errors={errors.body}>
              <RichTextEditor name="body" defaultValue={row?.Body} />
            </Field>
          ) : (
            <input type="hidden" name="body" value={row?.Body ?? ""} />
          )}
        </>
      )}
    </MinutesForm>
  );
}

/**
 * A title that opens its own edit form: a double-click on it, or Enter, Space
 * or F2 once it has focus. Minutes are written while the meeting runs, so a
 * title is changed where it is read instead of through a button beside it.
 */
function TitleTrigger({
  title,
  testId,
  focusKey,
  describedBy,
  onEdit,
}: {
  title: string;
  testId?: string;
  focusKey: string;
  describedBy: string;
  onEdit: () => void;
}) {
  return (
    <span
      role="button"
      tabIndex={0}
      data-testid={testId}
      data-focus-key={focusKey}
      aria-describedby={describedBy}
      onClick={(event) => {
        if (
          event.detail === 0 ||
          (typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches)
        ) {
          onEdit();
        }
      }}
      onDoubleClick={onEdit}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " " && event.key !== "F2") return;
        event.preventDefault();
        onEdit();
      }}
      className="-mx-1 cursor-text rounded-sm px-1 hover:bg-surface-sunken focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus print:mx-0 print:px-0"
    >
      {title}
    </span>
  );
}

/** A built-in section's heading, under the title the meeting gave it. */
export function SectionHeading({
  sectionKey,
  fallback,
  heading,
}: {
  sectionKey: MinutesSectionKey;
  fallback: string;
  heading: (title: React.ReactNode) => React.ReactNode;
}) {
  const { canEdit, canDelete, askDelete, sections, focusSoon } = useMinutes();
  const [editing, setEditing] = useState(false);
  const hintId = useId();
  const focusKey = `section-title-${sectionKey}`;
  const row = sections.find((section) => section.SectionKey === sectionKey) ?? null;
  const title = row?.Title ?? fallback;

  if (editing) {
    return (
      <SectionForm
        row={row}
        sectionKey={sectionKey}
        title={title}
        withBody={false}
        onDone={() => {
          setEditing(false);
          focusSoon(focusKey);
        }}
      />
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {heading(
        canEdit ? (
          <TitleTrigger
            title={title}
            testId={`rename-${sectionKey}`}
            focusKey={focusKey}
            describedBy={hintId}
            onEdit={() => setEditing(true)}
          />
        ) : (
          title
        ),
      )}
      {canEdit ? (
        <span id={hintId} className="sr-only">
          {M.editTitleHint}
        </span>
      ) : null}
      {row && canDelete ? (
        <button
          type="button"
          className={textButton}
          onClick={() =>
            askDelete({
              kind: "section",
              id: row.MeetingMinutesSectionId,
              rowVer: row.RowVer,
              name: title,
            })
          }
        >
          {M.resetSectionTitle}
        </button>
      ) : null}
    </div>
  );
}

/** The boxes users added to the minutes, each with a title and formatted text, under the button that adds one. */
export function CustomSections({ sections }: { sections: WorkspaceSection[] }) {
  const { canEdit, canDelete, askDelete, sectionView, focusSoon } = useMinutes();
  const [adding, setAdding] = useState(false);
  const hintId = useId();
  const [editingId, setEditingId] = useState<number | null>(null);
  const boxes = sections.filter((section) => section.SectionKey === null);

  return (
    <div className="flex flex-col gap-4" data-testid="custom-sections">
      {canEdit ? (
        <span id={hintId} className="sr-only">
          {M.editTitleHint}
        </span>
      ) : null}
      {canEdit ? (
        adding ? (
          <SectionForm
            row={null}
            sectionKey={null}
            title=""
            withBody
            onDone={() => setAdding(false)}
          />
        ) : (
          <Button
            type="button"
            variant="secondary"
            className="self-start print:hidden"
            data-testid="add-section"
            onClick={() => setAdding(true)}
          >
            {M.addSection}
          </Button>
        )
      ) : null}
      {boxes.map((box) => {
        const id = box.MeetingMinutesSectionId;
        if (editingId === id) {
          return (
            <SectionForm
              key={id}
              row={box}
              sectionKey={null}
              title={box.Title}
              withBody
              onDone={() => {
                setEditingId(null);
                focusSoon(`section-title-${id}`);
              }}
            />
          );
        }
        return (
          <section
            key={id}
            aria-labelledby={`section-${id}-heading`}
            data-testid="custom-section"
            className="flex flex-col gap-2 rounded-md border border-line p-pad"
          >
            <div className="flex flex-wrap items-center gap-1">
              <h3
                id={`section-${id}-heading`}
                className="text-heading font-medium text-ink wrap-anywhere"
              >
                {canEdit ? (
                  <TitleTrigger
                    title={box.Title}
                    testId="edit-custom-section"
                    focusKey={`section-title-${id}`}
                    describedBy={hintId}
                    onEdit={() => setEditingId(id)}
                  />
                ) : (
                  box.Title
                )}
              </h3>
              {canDelete ? (
                <button
                  type="button"
                  className={textButton}
                  aria-label={M.deleteSection(box.Title)}
                  onClick={() =>
                    askDelete({ kind: "section", id, rowVer: box.RowVer, name: box.Title })
                  }
                >
                  {actionsMessages.delete}
                </button>
              ) : null}
            </div>
            {box.Body ? (
              <div className="text-sm text-ink wrap-anywhere">{sectionView(box)}</div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
