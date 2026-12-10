"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Select } from "@/components/ui/form/inputs";
import { messages } from "@/lib/messages";
import { createLessonAction } from "../actions";
import type { PortfolioLesson } from "../schemas/lesson";
import type { PortfolioReport, PortfolioStageHealth } from "../schemas/report";

const R = messages.governance.reports;
const P = R.portfolio;
const L = messages.governance.lessons;

type Tab = "health" | "reports" | "lessons";

const show = (value: string | null | undefined) =>
  value === null || value === undefined || value === "" ? "—" : value;

/**
 * The global reports hub. Three readings of the same question — where are my projects, what is
 * waiting on me, and what has already been learned — each scoped by what the actor can reach,
 * because every proc behind it filters on that rather than taking a project from the page.
 */
export function PortfolioReportsHub({
  health,
  reports,
  lessons,
  canCopyLessons,
}: {
  health: PortfolioStageHealth[];
  reports: PortfolioReport[];
  lessons: PortfolioLesson[];
  canCopyLessons: boolean;
}) {
  const [tab, setTab] = useState<Tab>("health");
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [target, setTarget] = useState<string>("");
  const [pending, start] = useTransition();

  function copyLesson(lesson: PortfolioLesson) {
    const projectId = target === "" ? null : Number(target);
    if (projectId === null) return;
    setError(null);
    start(async () => {
      try {
        const result = await createLessonAction({
          projectId,
          dateLogged: new Date(),
          loggedBy: lesson.loggedBy,
          stageId: null,
          audience: lesson.audience,
          polarity: lesson.polarity,
          eventText: lesson.eventText,
          effectText: lesson.effectText,
          causesTrigger: lesson.causesTrigger,
          earlyWarnings: lesson.earlyWarnings,
          identifiedAsRisk: false,
          riskIssueId: null,
          recommendations: lesson.recommendations,
          actionOwner: lesson.actionOwner,
          actionStatus: "Open",
        });
        if (!result.ok) return setError(result.error.message);
        setCopiedId(lesson.lessonId);
      } catch {
        setError(messages.errors.INTERNAL);
      }
    });
  }

  return (
    <div data-testid="portfolio-reports" className="flex flex-col gap-4">
      <p className="text-sm text-ink-muted">{P.intro}</p>
      <ErrorSummary message={error} />

      <div role="tablist" className="flex flex-wrap gap-2">
        {(
          [
            ["health", P.healthTab],
            ["reports", P.reportsTab],
            ["lessons", P.lessonsTab],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            variant={tab === key ? "primary" : "secondary"}
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
      </div>

      {tab === "health" ? (
        health.length === 0 ? (
          <p className="text-sm text-ink-muted">{P.noProjects}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {health.map((row) => (
              <li key={row.projectId} className="rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link
                    className="text-base font-semibold text-accent"
                    href={`/projects/${row.projectId}`}
                  >
                    {row.projectName}
                  </Link>
                  <span className="text-sm text-ink-muted">
                    {P.stageCount}: {row.stageCount} · {P.openExceptions}: {row.openExceptions}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink-muted">
                  {P.currentStage}: {row.stageName ?? P.noStage}
                  {row.stageStatus === null ? "" : ` (${row.stageStatus})`}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {P.timeAllowance}:{" "}
                  {row.timePlusDays === null ? "—" : `${row.timePlusDays} ${P.days}`} ·{" "}
                  {P.costAllowance}: {row.costPlusPct === null ? "—" : `${row.costPlusPct}%`} ·{" "}
                  {P.boardReading}: {show(row.manualStatus)}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {P.lastReport}:{" "}
                  {row.lastReportType === null
                    ? "—"
                    : `${R.types[row.lastReportType as keyof typeof R.types] ?? row.lastReportType} · ${show(row.lastReportDate)}`}
                </p>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {tab === "reports" ? (
        reports.length === 0 ? (
          <p className="text-sm text-ink-muted">{P.noReports}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {reports.map((row) => (
              <li key={row.reportId} className="rounded-lg border border-line p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link
                    className="text-base font-semibold text-accent"
                    href={`/projects/${row.projectId}/governance/reports/${row.reportId}`}
                  >
                    {row.title}
                  </Link>
                  <span className="text-sm text-ink-muted">
                    {row.pendingForMe ? P.awaitingYou : row.authoredByMe ? P.authored : ""}
                  </span>
                </div>
                <p className="mt-1 text-sm text-ink-muted">
                  {row.projectName} · {R.types[row.reportType]} · {row.documentNumber} ·{" "}
                  {row.releaseState === "Draft" ? R.draft : R.final} {row.versionLabel}
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  {R.reportDate}: {show(row.reportDate)} · {R.author}: {row.authorName}
                </p>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {tab === "lessons" ? (
        lessons.length === 0 ? (
          <p className="text-sm text-ink-muted">{P.noLessons}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {canCopyLessons && health.length > 0 ? (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span>{P.copyInto}</span>
                <Select
                  className="w-auto"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">{P.project}</option>
                  {health.map((row) => (
                    <option key={row.projectId} value={row.projectId}>
                      {row.projectName}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <ul className="flex flex-col gap-3">
              {lessons.map((lesson) => (
                <li key={lesson.lessonId} className="rounded-lg border border-line p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold">{lesson.eventText}</h3>
                    <span className="text-sm text-ink-muted">
                      {lesson.projectName} · {L.polarities[lesson.polarity]} ·{" "}
                      {L.audiences[lesson.audience]}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm">{lesson.recommendations}</p>
                  {canCopyLessons ? (
                    <div className="mt-2 flex items-center gap-2 text-sm">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending || target === ""}
                        onClick={() => copyLesson(lesson)}
                      >
                        {P.copy}
                      </Button>
                      {copiedId === lesson.lessonId ? (
                        <span className="text-ink-muted">{P.copied}</span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}
    </div>
  );
}
