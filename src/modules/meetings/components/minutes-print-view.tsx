"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { PrintOrientation } from "@/components/ui/print-orientation";
import { messages } from "@/lib/messages";
import type { MeetingWorkspace } from "../schemas/meeting";
import { printPageName } from "../schemas/print-layout";
import type { PrintTemplateRow } from "../schemas/print-template";
import { MinutesDocument } from "./minutes-document";
import { MinutesLayoutControls, MinutesLayoutStatus, MinutesPaper } from "./minutes-print-layout";
import { MinutesPrintTemplates } from "./minutes-print-templates";
import { richFromViews, type MinutesRichViews } from "./minutes-rich";
import { PrintMinutesButton } from "./print-minutes-button";
import { useMinutesLayout } from "./use-minutes-layout";

const M = messages.meetings;
const P = messages.minutesPrint;

/**
 * The print page of a meeting's minutes. The page direction can be turned here, and the Format
 * panel arranges and formats the page beside a live preview. The page takes its named @page rule
 * from what is shown, so the browser's print dialog and the desktop app print the paper, turn and
 * margins the reader sees. A reader who may change the meeting keeps the result in the meeting; a
 * reader who may not has the direction remembered for them and can save the rest as a template.
 */
export function MinutesPrintView({
  workspace,
  projectId,
  projectName,
  userId,
  today,
  templates,
  canEdit,
  canShare,
  views,
  backHref,
}: {
  workspace: MeetingWorkspace;
  projectId: number;
  projectName: string;
  userId: number;
  /** "YYYY-MM-DD", for what is overdue in the carried-over list. */
  today: string;
  /** The reader's personal templates and this project's shared ones. */
  templates: readonly PrintTemplateRow[];
  canEdit: boolean;
  canShare: boolean;
  views: MinutesRichViews;
  backHref: string;
}) {
  const state = useMinutesLayout({
    workspace,
    templates,
    projectId,
    userId,
    canEdit,
    formatsLocally: true,
  });
  const { layout } = state;
  const rich = useMemo(() => richFromViews(views), [views]);
  const [formatting, setFormatting] = useState(false);
  const panelId = useId();

  return (
    <main
      data-print-page="minutes"
      data-page-size={layout.page.size}
      data-orientation={layout.page.orientation}
      style={{ page: printPageName(layout) }}
      className="mx-auto flex w-full flex-col gap-4 px-4 py-6 text-ink sm:px-6 print:block print:max-w-none print:p-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href={backHref}
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent"
        >
          {M.backToMeeting}
        </Link>
        <div className="flex flex-wrap items-center gap-2" data-testid="print-toolbar">
          <PrintOrientation
            value={layout.page.orientation}
            onChange={state.chooseDirection}
            label={P.orientation}
            testId="print-direction"
          />
          {state.canKeepDirection ? (
            <Button
              type="button"
              variant="secondary"
              pending={state.status === "saving"}
              data-testid="print-direction-keep"
              onClick={() => void state.keepDirection()}
            >
              {P.keepDirection}
            </Button>
          ) : null}
          <Button
            type="button"
            variant={formatting ? "primary" : "secondary"}
            aria-expanded={formatting}
            aria-controls={formatting ? panelId : undefined}
            data-testid="print-format"
            onClick={() => setFormatting((open) => !open)}
          >
            {P.format}
          </Button>
          <PrintMinutesButton />
        </div>
      </div>
      {state.directionRemembered ? (
        <p className="text-sm text-ink-muted print:hidden" data-testid="print-direction-remembered">
          {P.directionRemembered}
        </p>
      ) : null}
      {canEdit && !formatting && state.status !== "saved" ? (
        <div className="print:hidden">
          <MinutesLayoutStatus state={state} templates={templates} canEdit={canEdit} />
        </div>
      ) : null}

      <div className="flex flex-col items-start gap-6 xl:flex-row print:block">
        <div className="w-full min-w-0 flex-1 overflow-x-auto print:overflow-visible">
          <MinutesPaper layout={layout}>
            <MinutesDocument
              workspace={workspace}
              layout={layout}
              projectName={projectName}
              today={today}
              rich={rich}
            />
          </MinutesPaper>
        </div>
        {formatting ? (
          <aside
            id={panelId}
            aria-labelledby={`${panelId}-title`}
            data-testid="print-format-panel"
            className="flex w-full shrink-0 flex-col gap-4 rounded-md border border-line bg-surface-raised p-3 xl:w-[30rem] print:hidden"
          >
            <h2 id={`${panelId}-title`} className="text-base font-semibold">
              {P.formatTitle}
            </h2>
            {canEdit ? (
              <MinutesLayoutStatus state={state} templates={templates} canEdit={canEdit} />
            ) : (
              <p className="text-sm text-ink-muted">{P.thisPrintOnly}</p>
            )}
            <MinutesPrintTemplates
              templates={templates}
              layout={layout}
              projectId={projectId}
              canApply
              canWrite
              canShare={canShare}
              onApply={(applied) => state.change(applied)}
            />
            <MinutesLayoutControls
              layout={layout}
              workspace={workspace}
              disabled={canEdit && state.status === "conflict"}
              onChange={state.change}
              stacked
            />
          </aside>
        ) : null}
      </div>
    </main>
  );
}
