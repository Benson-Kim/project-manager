"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import { DragHandle, DRAG_SOURCE } from "@/components/ui/drag/drag-look";
import { moveBefore } from "@/components/ui/drag/pointer-drag";
import { usePointerDrag } from "@/components/ui/drag/use-pointer-drag";
import { Input, Select, Switch } from "@/components/ui/form/inputs";
import { SaveDot } from "@/components/ui/save-dot";
import {
  actions as actionsMessages,
  conflictRecovery as conflictRecoveryMessages,
} from "@/lib/messages/common";
import { minutesPrint as minutesPrintMessages } from "@/lib/messages/meetings";
import type { MeetingWorkspace } from "../schemas/meeting";
import {
  ACTION_ITEM_LAYOUTS,
  isFieldShown,
  LAYOUT_ALIGNMENTS,
  LAYOUT_FIELD_KEYS,
  LAYOUT_FOOTER_MAX,
  LAYOUT_HEADING_COLORS,
  LAYOUT_HEADING_MAX,
  LAYOUT_LINE_SPACINGS,
  LAYOUT_SECTION_KEYS,
  LAYOUT_TEXT_SIZES,
  LAYOUT_TITLE_MAX,
  LAYOUT_TYPEFACES,
  moveSection,
  PAGE_MARGINS,
  PAGE_ORIENTATIONS,
  PAGE_SIZES,
  setField,
  setSection,
  setStyle,
  styleOf,
  type LayoutSectionKey,
  type LayoutSource,
  type LayoutStyle,
  type MinutesLayout,
  type ResolvedStyle,
} from "../schemas/print-layout";
import type { PrintTemplateRow } from "../schemas/print-template";
import { defaultSectionHeading, MinutesDocument, type RichRenderer } from "./minutes-document";
import { paperClasses } from "./minutes-look";
import { MinutesPrintTemplates } from "./minutes-print-templates";
import {
  useMinutesLayout,
  type LayoutSaveStatus,
  type MinutesLayoutState,
} from "./use-minutes-layout";

const P = minutesPrintMessages;

const STATUS_TEXT: Record<LayoutSaveStatus, string> = {
  saved: P.saved,
  unsaved: P.unsaved,
  saving: P.saving,
  failed: P.saveFailed,
  conflict: conflictRecoveryMessages.status,
};

const sectionId = (key: LayoutSectionKey) => LAYOUT_SECTION_KEYS.indexOf(key);

/** The sheet of paper the minutes are shown on: the printed page's width and margins. */
export function MinutesPaper({ layout, children }: { layout: MinutesLayout; children: ReactNode }) {
  return (
    <div className={paperClasses(layout)} data-testid="print-layout-paper">
      {children}
    </div>
  );
}

/** The page's arrangement: sections in order (drag or arrows), shown or hidden, printed headings. */
function SectionsEditor({
  layout,
  workspace,
  disabled,
  onChange,
}: {
  layout: MinutesLayout;
  workspace: MeetingWorkspace;
  disabled: boolean;
  onChange: (next: MinutesLayout, moved?: LayoutSectionKey) => void;
}) {
  const sections = layout.sections;
  const drag = usePointerDrag({
    enabled: !disabled,
    onDrop: ({ itemId, beforeId }) => {
      const order = moveBefore(sections, (s) => sectionId(s.key), itemId, beforeId);
      const moved = sections.find((s) => sectionId(s.key) === itemId);
      if (moved) onChange({ ...layout, sections: order }, moved.key);
    },
  });
  const shown = drag.over
    ? moveBefore(sections, (s) => sectionId(s.key), drag.over.itemId, drag.over.beforeId)
    : sections;

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="text-sm font-medium text-ink">{P.sections}</legend>
      <p className="text-xs text-ink-muted">{P.sectionsHint}</p>
      <ol data-drag-container data-drag-lane="sections" className="flex flex-col gap-1">
        {shown.map((section, index) => {
          const name = P.sectionNames[section.key];
          const id = sectionId(section.key);
          return (
            <li
              key={section.key}
              data-drag-item={id}
              data-testid="layout-section"
              data-section={section.key}
              {...drag.bind(id)}
              className={`flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 ${
                drag.dragging === id ? DRAG_SOURCE : "border-line bg-surface"
              }`}
            >
              <DragHandle label={P.drag(name)} className="size-8 rounded-md" />
              <Switch
                label={name}
                aria-label={P.show(name)}
                checked={section.visible}
                onChange={(event) =>
                  onChange(setSection(layout, section.key, { visible: event.target.checked }))
                }
                className="min-w-48 grow"
              />
              <Input
                aria-label={P.printHeading(name)}
                placeholder={defaultSectionHeading(section.key, workspace.sections) ?? ""}
                value={section.heading ?? ""}
                maxLength={LAYOUT_HEADING_MAX}
                onChange={(event) =>
                  onChange(
                    setSection(layout, section.key, {
                      heading: event.target.value === "" ? null : event.target.value,
                    }),
                  )
                }
                className="w-48 grow"
              />
              <Button
                type="button"
                size="compact"
                variant="secondary"
                aria-label={P.moveUp(name)}
                disabled={index === 0}
                data-testid="layout-section-up"
                onClick={() => {
                  const next = moveSection(layout, section.key, -1);
                  if (next) onChange(next, section.key);
                }}
              >
                ↑
              </Button>
              <Button
                type="button"
                size="compact"
                variant="secondary"
                aria-label={P.moveDown(name)}
                disabled={index === shown.length - 1}
                data-testid="layout-section-down"
                onClick={() => {
                  const next = moveSection(layout, section.key, 1);
                  if (next) onChange(next, section.key);
                }}
              >
                ↓
              </Button>
            </li>
          );
        })}
      </ol>
    </fieldset>
  );
}

/** Paper, header, footer and the fields each section prints. */
function PageEditor({
  layout,
  disabled,
  onChange,
}: {
  layout: MinutesLayout;
  disabled: boolean;
  onChange: (next: MinutesLayout) => void;
}) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <legend className="text-sm font-medium text-ink">{P.page}</legend>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-ink" htmlFor={`${id}-size`}>
          {P.pageSize}
          <Select
            id={`${id}-size`}
            value={layout.page.size}
            onChange={(event) => {
              const size = PAGE_SIZES.find((each) => each === event.target.value);
              if (size) onChange({ ...layout, page: { ...layout.page, size } });
            }}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {P.pageSizes[size]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-ink" htmlFor={`${id}-turn`}>
          {P.orientation}
          <Select
            id={`${id}-turn`}
            value={layout.page.orientation}
            data-testid="layout-orientation"
            onChange={(event) => {
              const turn = PAGE_ORIENTATIONS.find((each) => each === event.target.value);
              if (turn) {
                onChange({
                  ...layout,
                  page: { ...layout.page, orientation: turn },
                });
              }
            }}
          >
            {PAGE_ORIENTATIONS.map((turn) => (
              <option key={turn} value={turn}>
                {P.orientations[turn]}
              </option>
            ))}
          </Select>
        </label>
        <Switch
          label={P.pageNumbers}
          checked={layout.footer.showPageNumbers}
          onChange={(event) =>
            onChange({
              ...layout,
              footer: { ...layout.footer, showPageNumbers: event.target.checked },
            })
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-sm text-ink" htmlFor={`${id}-title`}>
          {P.headerTitle}
        </label>
        <Input
          id={`${id}-title`}
          value={layout.header.title}
          maxLength={LAYOUT_TITLE_MAX}
          aria-describedby={`${id}-tokens`}
          onChange={(event) =>
            onChange({ ...layout, header: { ...layout.header, title: event.target.value } })
          }
        />
        <p id={`${id}-tokens`} className="text-xs text-ink-muted">
          {P.tokensHint}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Switch
          label={P.showLogo}
          checked={layout.header.showLogo}
          onChange={(event) =>
            onChange({ ...layout, header: { ...layout.header, showLogo: event.target.checked } })
          }
        />
        <Switch
          label={P.showMeta}
          checked={layout.header.showMeta}
          onChange={(event) =>
            onChange({ ...layout, header: { ...layout.header, showMeta: event.target.checked } })
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-sm text-ink" htmlFor={`${id}-footer`}>
          {P.footerText}
        </label>
        <Input
          id={`${id}-footer`}
          value={layout.footer.text}
          maxLength={LAYOUT_FOOTER_MAX}
          aria-describedby={`${id}-tokens`}
          onChange={(event) =>
            onChange({ ...layout, footer: { ...layout.footer, text: event.target.value } })
          }
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium text-ink">{P.fields}</legend>
        <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          {LAYOUT_FIELD_KEYS.map((field) => (
            <Switch
              key={field}
              label={P.fieldNames[field]}
              checked={isFieldShown(layout, field)}
              onChange={(event) => onChange(setField(layout, field, event.target.checked))}
            />
          ))}
        </div>
      </fieldset>
    </fieldset>
  );
}

type ChoiceKey = {
  [K in keyof ResolvedStyle]: ResolvedStyle[K] extends string ? K : never;
}[keyof ResolvedStyle];

/** One closed choice of the look; only an option it lists can be picked. */
function StyleChoice<K extends ChoiceKey>({
  layout,
  choice,
  label,
  options,
  names,
  onChange,
}: {
  layout: MinutesLayout;
  choice: K;
  label: string;
  options: readonly ResolvedStyle[K][];
  names: Record<ResolvedStyle[K], string>;
  onChange: (next: MinutesLayout) => void;
}) {
  const id = useId();
  return (
    <label className="flex flex-col gap-1 text-sm text-ink" htmlFor={id}>
      {label}
      <Select
        id={id}
        value={styleOf(layout)[choice]}
        data-testid={`layout-style-${choice}`}
        onChange={(event) => {
          const picked = options.find((option) => option === event.target.value);
          if (picked) onChange(setStyle(layout, { [choice]: picked } as LayoutStyle));
        }}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {names[option]}
          </option>
        ))}
      </Select>
    </label>
  );
}

/** How the minutes look on paper: typeface, text, heading colour, title, margins and actions. */
function StyleEditor({
  layout,
  disabled,
  onChange,
}: {
  layout: MinutesLayout;
  disabled: boolean;
  onChange: (next: MinutesLayout) => void;
}) {
  const style = styleOf(layout);
  const shared = { layout, onChange };
  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled} data-testid="layout-style">
      <legend className="text-sm font-medium text-ink">{P.look}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StyleChoice
          {...shared}
          choice="typeface"
          label={P.typeface}
          options={LAYOUT_TYPEFACES}
          names={P.typefaces}
        />
        <StyleChoice
          {...shared}
          choice="textSize"
          label={P.textSize}
          options={LAYOUT_TEXT_SIZES}
          names={P.textSizes}
        />
        <StyleChoice
          {...shared}
          choice="lineSpacing"
          label={P.lineSpacing}
          options={LAYOUT_LINE_SPACINGS}
          names={P.lineSpacings}
        />
        <StyleChoice
          {...shared}
          choice="headingColor"
          label={P.headingColor}
          options={LAYOUT_HEADING_COLORS}
          names={P.headingColors}
        />
        <StyleChoice
          {...shared}
          choice="headerAlign"
          label={P.headerAlign}
          options={LAYOUT_ALIGNMENTS}
          names={P.alignments}
        />
        <StyleChoice
          {...shared}
          choice="margins"
          label={P.margins}
          options={PAGE_MARGINS}
          names={P.marginSizes}
        />
        <StyleChoice
          {...shared}
          choice="actionItems"
          label={P.actionItemsAs}
          options={ACTION_ITEM_LAYOUTS}
          names={P.actionItemLayouts}
        />
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Switch
          label={P.numberedHeadings}
          checked={style.numberedHeadings}
          onChange={(event) =>
            onChange(setStyle(layout, { numberedHeadings: event.target.checked }))
          }
        />
        <Switch
          label={P.sectionDividers}
          checked={style.sectionDividers}
          onChange={(event) =>
            onChange(setStyle(layout, { sectionDividers: event.target.checked }))
          }
        />
      </div>
    </fieldset>
  );
}

/**
 * Every control that arranges and formats the printed page, the same in the editor's print layout
 * and the print page's Format panel.
 */
export function MinutesLayoutControls({
  layout,
  workspace,
  disabled,
  onChange,
  stacked = false,
}: {
  layout: MinutesLayout;
  workspace: MeetingWorkspace;
  disabled: boolean;
  onChange: (next: MinutesLayout, moved?: LayoutSectionKey) => void;
  /** One column, for a side panel. */
  stacked?: boolean;
}) {
  return (
    <div className={`grid grid-cols-1 gap-6 ${stacked ? "" : "lg:grid-cols-2"}`}>
      <SectionsEditor
        layout={layout}
        workspace={workspace}
        disabled={disabled}
        onChange={onChange}
      />
      <div className="flex flex-col gap-6">
        <PageEditor layout={layout} disabled={disabled} onChange={onChange} />
        <StyleEditor layout={layout} disabled={disabled} onChange={onChange} />
      </div>
    </div>
  );
}

/** Where the layout comes from and whether it is saved, with the way out of a conflict. */
export function MinutesLayoutStatus({
  state,
  templates,
  canEdit,
}: {
  state: MinutesLayoutState;
  templates: readonly PrintTemplateRow[];
  canEdit: boolean;
}) {
  const { source, status } = state;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-ink-muted" data-testid="print-layout-source">
        {sourceText(source, templates)}
      </span>
      {canEdit ? (
        <SaveDot
          pending={status !== "saved"}
          label={STATUS_TEXT[status]}
          testId="print-layout-status"
          status={status}
        />
      ) : null}
      {status === "failed" ? (
        <span role="alert" className="text-danger">
          {P.saveFailed}
        </span>
      ) : null}
      <ConflictRecoveryButton
        conflict={status === "conflict"}
        recovery={state.recovery}
        size="compact"
        testId="print-layout-conflict"
      />
      {canEdit && source.kind === "meeting" ? (
        <Button
          type="button"
          size="compact"
          variant="secondary"
          data-testid="print-layout-use-default"
          onClick={() => void state.restoreDefault()}
        >
          {P.useDefault}
        </Button>
      ) : null}
    </div>
  );
}

function sourceText(source: LayoutSource, templates: readonly PrintTemplateRow[]): string {
  if (source.kind === "meeting") return P.usesOwn;
  if (source.kind === "built-in") return P.usesBuiltIn;
  const name = templates.find((t) => t.MinutesPrintTemplateId === source.templateId)?.Name ?? "";
  return P.usesTemplate(name);
}

/**
 * The minutes laid out the way they print, editable where they stand: the same MinutesDocument as
 * the print page, each section opening the editor's own controls for it in place (the same data,
 * the same actions and version checks), and the arrangement and look of the page beside it. A
 * change to the arrangement is saved to the meeting a moment later, so the printout is always what
 * is shown.
 */
export function MinutesPrintLayout({
  workspace,
  projectId,
  projectName,
  userId,
  today,
  templates,
  canEdit,
  canShare,
  rich,
  blocks,
  leave,
}: {
  workspace: MeetingWorkspace;
  projectId: number;
  projectName: string;
  userId: number;
  today: string;
  templates: readonly PrintTemplateRow[];
  canEdit: boolean;
  canShare: boolean;
  rich: RichRenderer;
  /** The editor's own block for each section it edits, opened in place. */
  blocks: Partial<Record<LayoutSectionKey, ReactNode>>;
  /** Asks first when something on the page is unsaved, then runs `go`. */
  leave: (go: () => void) => void;
}) {
  const state = useMinutesLayout({
    workspace,
    templates,
    projectId,
    userId,
    canEdit,
    formatsLocally: false,
  });
  const { layout, change } = state;
  const [editing, setEditing] = useState<LayoutSectionKey | null>(null);
  const open = (key: LayoutSectionKey | null) => leave(() => setEditing(key));

  return (
    <div className="flex flex-col gap-4" data-testid="minutes-print-layout">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <MinutesLayoutStatus state={state} templates={templates} canEdit={canEdit} />
        {canEdit ? null : <span className="text-ink-muted">{P.readOnly}</span>}
      </div>

      <MinutesPrintTemplates
        templates={templates}
        layout={layout}
        projectId={projectId}
        canApply={canEdit}
        canWrite={canEdit}
        canShare={canShare}
        onApply={(applied) => change(applied)}
      />

      <details className="rounded-md border border-line bg-surface-raised p-3" open>
        <summary className="cursor-pointer text-sm font-medium text-ink">{P.arrange}</summary>
        <div className="mt-3">
          <MinutesLayoutControls
            layout={layout}
            workspace={workspace}
            disabled={!canEdit}
            onChange={change}
          />
        </div>
      </details>

      <div className="overflow-x-auto">
        <MinutesPaper layout={layout}>
          <MinutesDocument
            workspace={workspace}
            layout={layout}
            projectName={projectName}
            today={today}
            rich={rich}
            renderSection={(key, printed) => {
              const block = blocks[key];
              const name = P.sectionNames[key];
              if (editing === key && block) {
                return (
                  <div
                    className="flex flex-col gap-2 rounded-md border border-accent p-2"
                    data-testid="print-layout-editing"
                  >
                    {block}
                    <div>
                      <Button type="button" variant="secondary" onClick={() => open(null)}>
                        {P.doneEditing}
                      </Button>
                    </div>
                  </div>
                );
              }
              return (
                <div className="group relative" data-layout-section={key}>
                  {printed ?? <p className="text-sm text-ink-muted">{P.emptySection}</p>}
                  {canEdit && block ? (
                    <Button
                      type="button"
                      size="compact"
                      variant="secondary"
                      className="absolute top-0 right-0"
                      aria-label={P.editSection(name)}
                      data-testid="print-layout-edit"
                      onClick={() => open(key)}
                    >
                      {actionsMessages.edit}
                    </Button>
                  ) : null}
                </div>
              );
            }}
          />
          {layout.footer.showPageNumbers ? (
            <p className="mt-2 text-right text-xs text-ink-muted">{P.pageNumbersHere}</p>
          ) : null}
        </MinutesPaper>
      </div>
    </div>
  );
}
