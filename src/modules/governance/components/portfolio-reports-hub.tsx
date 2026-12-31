"use client";

import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input, Select } from "@/components/ui/form/inputs";
import { ProjectLink } from "@/components/ui/project-link";
import { notifySaved } from "@/lib/cross-window";
import { errors as errorsMessages } from "@/lib/messages/common";
import { governance as governanceMessages } from "@/lib/messages/governance";

import { createLessonAction } from "../actions";
import type { PortfolioLesson } from "../schemas/lesson";
import type { PortfolioProjectRow } from "../schemas/portfolio";
import type { PortfolioReport, PortfolioStageHealth } from "../schemas/report";
import {
  PORTFOLIO_SORTS,
  isOpenProject,
  listedProjects,
  matchesProject,
  sortPortfolio,
  type PortfolioSort,
} from "./portfolio-health";
import { PortfolioKpiTiles, PortfolioTable } from "./portfolio-health-strip";
import { governanceReportDownloadHref, governanceReportHref } from "./report-links";
import { REPORT_TABS, reportTabHref, type ReportTab } from "./report-tabs";

const H = governanceMessages.portfolioHub;
const P = governanceMessages.portfolio;
const R = governanceMessages.reports;
const RP = R.portfolio;
const L = governanceMessages.lessons;

const show = (value: string | null | undefined) =>
  value === null || value === undefined || value === "" ? "—" : value;

/** The view switcher: real links, so each view can be bookmarked and opened in a new tab. */
export function ReportTabsNav({ active }: { active: ReportTab }) {
  return (
    <nav aria-label={H.tabsLabel} className="border-b border-line">
      <ul className="-mb-px flex flex-wrap gap-1">
        {REPORT_TABS.map((tab) => (
          <li key={tab.key}>
            <Link
              href={reportTabHref(tab.key)}
              aria-current={tab.key === active ? "page" : undefined}
              data-testid={`reports-tab-${tab.key}`}
              className="inline-flex min-h-control items-center border-b-2 border-transparent px-3 text-sm text-ink-muted hover:text-ink aria-[current=page]:border-accent aria-[current=page]:font-medium aria-[current=page]:text-ink"
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Every readable project's health, searchable and sortable in the browser. */
export function PortfolioHealthView({
  rows,
  today,
}: {
  rows: readonly PortfolioProjectRow[];
  today: string;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<PortfolioSort>("health");
  const [withFinished, setWithFinished] = useState(false);
  const listed = useMemo(() => listedProjects(rows, withFinished), [rows, withFinished]);
  const shown = useMemo(
    () =>
      sortPortfolio(
        listed.filter((row) => matchesProject(row, query)),
        sort,
      ),
    [listed, query, sort],
  );
  const anyFinished = rows.some((row) => !isOpenProject(row));

  if (rows.length === 0) return <p className="text-sm text-ink-muted">{P.empty}</p>;

  return (
    <div className="flex flex-col gap-5">
      <PortfolioKpiTiles rows={rows} today={today} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-72">
          <Field label={H.searchProjects} name="q">
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </Field>
        </div>
        <div className="w-full sm:w-60">
          <Field label={H.sortBy} name="sort">
            <Select value={sort} onChange={(e) => setSort(e.target.value as PortfolioSort)}>
              {PORTFOLIO_SORTS.map((key) => (
                <option key={key} value={key}>
                  {H.sortOptions[key]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {anyFinished ? (
          <label className="flex min-h-control cursor-pointer items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={withFinished}
              onChange={(e) => setWithFinished(e.target.checked)}
              data-testid="show-finished"
              className="size-4 accent-accent"
            />
            {H.showFinished}
          </label>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {listed.length === 0 && !query.trim()
            ? P.noOpen
            : anyFinished && !withFinished
              ? P.emptySearchOpen
              : P.emptySearch}
        </p>
      ) : (
        <PortfolioTable rows={shown} caption={H.tabs.portfolioHealth} testId="portfolio-table" />
      )}
    </div>
  );
}

function matchesReport(row: PortfolioReport, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (q === "") return true;
  return [row.title, row.projectName, row.documentNumber].some((text) =>
    text.toLocaleLowerCase().includes(q),
  );
}

/** Governance reports across projects, newest first, each with its project and downloads. */
export function ReportFeed({
  rows,
  emptyText,
  testId,
  searchable = true,
}: {
  rows: readonly PortfolioReport[];
  emptyText: string;
  testId: string;
  searchable?: boolean;
}) {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const [projectId, setProjectId] = useState("");
  const projects = useMemo(() => {
    const names = new Map<number, string>();
    for (const row of rows) names.set(row.projectId, row.projectName);
    return [...names].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);
  const shown = rows.filter(
    (row) => matchesReport(row, query) && (projectId === "" || String(row.projectId) === projectId),
  );

  if (rows.length === 0) return <p className="text-sm text-ink-muted">{emptyText}</p>;

  return (
    <div className="flex flex-col gap-4">
      {searchable ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-72">
            <Field label={H.searchPacks} name={`q-${searchId}`}>
              <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
            </Field>
          </div>
          <div className="w-full sm:w-60">
            <Field label={P.project} name={`project-${searchId}`}>
              <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{H.allProjects}</option>
                {projects.map(([id, name]) => (
                  <option key={id} value={String(id)}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-sm text-ink-muted">{H.noReportsFiltered}</p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-line rounded-md border border-line"
          data-testid={testId}
        >
          {shown.map((row) => (
            <li
              key={row.reportId}
              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link
                  href={governanceReportHref(row.projectId, row.reportId)}
                  className="font-medium text-accent wrap-anywhere"
                >
                  {row.title}
                </Link>
                <p className="flex flex-wrap gap-x-2 text-xs text-ink-muted">
                  <ProjectLink projectId={row.projectId} className="text-accent">
                    {row.projectName}
                  </ProjectLink>
                  <span>{R.types[row.reportType]}</span>
                  <span className="tabular-nums">{row.documentNumber}</span>
                  <span className="tabular-nums">{show(row.reportDate)}</span>
                  <span>
                    {R.author}: {row.authorName}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {row.pendingForMe ? (
                  <span className="text-xs font-medium text-ink">{RP.awaitingYou}</span>
                ) : null}
                <span className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-muted">
                  {row.releaseState === "Final" ? R.final : R.draft} {row.versionLabel}
                </span>
                <a
                  href={governanceReportDownloadHref(row.projectId, row.reportId, "docx")}
                  className="text-sm text-accent"
                >
                  {R.downloadWord}
                </a>
                <a
                  href={governanceReportDownloadHref(row.projectId, row.reportId, "pdf")}
                  className="text-sm text-accent"
                >
                  {R.downloadPdf}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Open work per project, worst first, under the team capacity heatmap. */
export function WorkloadView({ rows }: { rows: readonly PortfolioProjectRow[] }) {
  const sorted = sortPortfolio(rows, "overdue");
  return (
    <section className="flex flex-col gap-3" aria-labelledby="workload-heading">
      <h2 id="workload-heading" className="text-base font-semibold text-ink">
        {H.workloadHeading}
      </h2>
      {sorted.length === 0 ? (
        <p className="text-sm text-ink-muted">{P.empty}</p>
      ) : (
        <div
          className="relative overflow-x-auto rounded-md border border-line"
          tabIndex={0}
          role="region"
          aria-label={H.workloadHeading}
        >
          <table className="min-w-full border-collapse text-sm" data-testid="workload-table">
            <thead>
              <tr className="border-b border-line bg-surface-raised text-left">
                <th scope="col" className="px-3 py-2 font-medium">
                  {P.project}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {P.openActions}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {P.overdue}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {P.risks}
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => (
                <tr key={row.ProjectId} className="border-b border-line last:border-b-0">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <ProjectLink projectId={row.ProjectId} className="text-accent">
                      {row.ProjectName}
                    </ProjectLink>
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.OpenActionsCount ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.OverdueDeliverablesCount ?? "—"}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.OpenHighRisksCount ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Each PRINCE2 project's current stage, its tolerances and the board's last reading. */
export function StageHealthView({ rows }: { rows: readonly PortfolioStageHealth[] }) {
  return (
    <section className="flex flex-col gap-3" aria-labelledby="stages-heading">
      <h2 id="stages-heading" className="text-base font-semibold text-ink">
        {H.stageHeading}
      </h2>
      {rows.length === 0 ? (
        <p className="text-sm text-ink-muted">{RP.noProjects}</p>
      ) : (
        <ul className="flex flex-col gap-3" data-testid="stage-health">
          {rows.map((row) => (
            <li key={row.projectId} className="rounded-lg border border-line p-pad">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link
                  className="text-base font-semibold text-accent"
                  href={`/projects/${row.projectId}/governance/stages`}
                >
                  {row.projectName}
                </Link>
                <span className="text-sm text-ink-muted">
                  {RP.stageCount}: {row.stageCount} · {RP.openExceptions}: {row.openExceptions}
                </span>
              </div>
              <p className="mt-1 text-sm text-ink-muted">
                {RP.currentStage}: {row.stageName ?? RP.noStage}
                {row.stageStatus === null ? "" : ` (${row.stageStatus})`}
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                {RP.timeAllowance}:{" "}
                {row.timePlusDays === null ? "—" : `${row.timePlusDays} ${RP.days}`} ·{" "}
                {RP.costAllowance}: {row.costPlusPct === null ? "—" : `${row.costPlusPct}%`} ·{" "}
                {RP.boardReading}: {show(row.manualStatus)}
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                {RP.lastReport}:{" "}
                {row.lastReportType === null
                  ? "—"
                  : `${R.types[row.lastReportType as keyof typeof R.types] ?? row.lastReportType} · ${show(row.lastReportDate)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The reports waiting on this person's decision, then every lesson they may read. */
export function ApprovalsLessonsView({
  pending,
  lessons,
  projects,
}: {
  pending: readonly PortfolioReport[];
  lessons: readonly PortfolioLesson[];
  projects: readonly { projectId: number; projectName: string }[];
}) {
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [target, setTarget] = useState("");
  const [busy, start] = useTransition();

  function copyLesson(lesson: PortfolioLesson) {
    if (target === "") return;
    const projectId = Number(target);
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
        notifySaved({ projectId });
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-3" aria-labelledby="approvals-heading">
        <h2 id="approvals-heading" className="text-base font-semibold text-ink">
          {H.pendingApprovals}
        </h2>
        <ReportFeed
          rows={pending}
          emptyText={H.noPendingApprovals}
          testId="pending-approvals"
          searchable={false}
        />
      </section>
      <section className="flex flex-col gap-3" aria-labelledby="lessons-heading">
        <h2 id="lessons-heading" className="text-base font-semibold text-ink">
          {H.lessonsHeading}
        </h2>
        <ErrorSummary message={error} />
        {lessons.length === 0 ? (
          <p className="text-sm text-ink-muted">{RP.noLessons}</p>
        ) : (
          <>
            {projects.length > 0 ? (
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span>{RP.copyInto}</span>
                <Select
                  className="w-auto"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  <option value="">{RP.project}</option>
                  {projects.map((row) => (
                    <option key={row.projectId} value={row.projectId}>
                      {row.projectName}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <ul className="flex flex-col gap-3" data-testid="lessons-library">
              {lessons.map((lesson) => (
                <li key={lesson.lessonId} className="rounded-lg border border-line p-pad">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold">{lesson.eventText}</h3>
                    <span className="text-sm text-ink-muted">
                      {lesson.projectName} · {L.polarities[lesson.polarity]} ·{" "}
                      {L.audiences[lesson.audience]}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-line text-sm">{lesson.recommendations}</p>
                  {projects.length > 0 ? (
                    <div className="mt-2 flex items-center gap-2 text-sm">
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy || target === ""}
                        onClick={() => copyLesson(lesson)}
                      >
                        {RP.copy}
                      </Button>
                      {copiedId === lesson.lessonId ? (
                        <span className="text-ink-muted">{RP.copied}</span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
