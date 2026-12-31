import Link from "next/link";

import { ProgressBar } from "@/components/ui/progress-bar";
import { ProjectLink } from "@/components/ui/project-link";
import { formatDate } from "@/lib/format";
import { financialControl } from "@/lib/messages/financials";
import { governance } from "@/lib/messages/governance";
import { projectOverviewHref } from "@/lib/project-links";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import type { ProjectWork } from "@/modules/assignments/my-work";

import type { PortfolioProjectRow } from "../schemas/portfolio";
import { HealthCauses } from "./health-causes";
import { formatAmountIn, formatPct, projectRag } from "./portfolio-health";
import { RagPill } from "./rag-pill";
import { governanceReportHref } from "./report-links";

const M = governance.projectPanel;
const P = governance.portfolio;

/** A figure this person may not read: a dash, as in the watchlist, never a zero. */
function Hidden() {
  return (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{M.notAvailable}</span>
    </>
  );
}

const PART = "flex min-w-0 flex-col rounded-md border border-line";

const partClass = (large: boolean) =>
  `${PART} ${large ? "gap-2 p-4 text-[1.25rem]" : "min-h-16 gap-1 p-2"}`;
const titleClass = (large: boolean) =>
  `font-medium text-ink-muted ${large ? "text-base" : "text-xs"}`;

/** One part of the project. With an address, the whole box is the way into that module. */
function Part({
  name,
  title,
  help,
  href,
  large,
  figure = false,
  children,
}: {
  name: string;
  title: string;
  help?: string;
  href?: string | null;
  large: boolean;
  /** A bare count, which may be drawn bigger than a phrase. */
  figure?: boolean;
  children: React.ReactNode;
}) {
  const body = (
    <>
      <span data-help={help} className={titleClass(large)}>
        {title}
      </span>
      <span
        className={`min-w-0 text-ink wrap-anywhere ${large ? "lg:my-auto" : ""} ${large && figure ? "text-[2rem]" : ""}`}
      >
        {children}
      </span>
    </>
  );
  return href ? (
    <Link
      href={href}
      data-testid={`panel-part-${name}`}
      className={`${partClass(large)} hover:bg-hover`}
    >
      {body}
    </Link>
  ) : (
    <div data-testid={`panel-part-${name}`} className={partClass(large)}>
      {body}
    </div>
  );
}

function Budget({ row }: { row: PortfolioProjectRow }) {
  if (row.MixedCurrency === null) return <Hidden />;
  if (row.MixedCurrency) return financialControl.mixedCurrencies;
  if (row.AuthorisedBudget === null) return M.noBudget;
  const budget = formatAmountIn(row.AuthorisedBudget, row.CurrencyCode);
  if (row.BurnPct === null) return budget;
  const spent = formatAmountIn(row.ActualSpent ?? 0, row.CurrencyCode);
  return `${P.burnOf(spent, budget)} (${formatPct(row.BurnPct)})`;
}

/** The reader's own open work in this project; `work` is null when it could not be counted. */
function YourWork({ work, large }: { work: ProjectWork | null | undefined; large: boolean }) {
  return (
    <div data-testid="panel-part-work" className={partClass(large)}>
      <span className={titleClass(large)}>{M.yourWork}</span>
      {work === null ? (
        <span className="text-ink">
          <Hidden />
        </span>
      ) : work === undefined ? (
        <span className="text-ink">{M.noWork}</span>
      ) : (
        <>
          <span className="text-ink">{M.work(work.open, work.overdue)}</span>
          <ul className="flex flex-col">
            {work.next.map((item) => (
              <li key={item.id}>
                <Link href={item.href} className="flex min-h-control items-center text-accent">
                  <span
                    title={item.title}
                    className={`wrap-anywhere ${large ? "line-clamp-2" : "line-clamp-1"}`}
                  >
                    {item.title}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * One project's key parts on one screen. The same parts show for every project, so the box keeps
 * its height as projects go by. Stored names are drawn as text, never as markup.
 */
export function ProjectPanelCard({
  row,
  work,
  large = false,
}: {
  row: PortfolioProjectRow;
  work: ProjectWork | null | undefined;
  large?: boolean;
}) {
  const home = projectOverviewHref(row.ProjectId);
  const readsPlan = row.OverdueDeliverablesCount !== null;
  const facts = [
    row.ProjectStatus,
    row.ProjectPhase,
    row.ProjectPriority,
    row.ProjectManager,
    row.StartDate || row.EndDate
      ? [formatDate(row.StartDate), formatDate(row.EndDate)].filter(Boolean).join(" – ")
      : null,
  ].filter(Boolean);
  return (
    <div className={`flex flex-col gap-2 ${large ? "text-lg lg:grow" : "text-sm"}`}>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h4
          title={row.ProjectName}
          className={`min-w-0 font-semibold wrap-anywhere ${large ? "text-[1.75rem]" : "text-base"}`}
        >
          <span className="line-clamp-2">
            <ProjectLink projectId={row.ProjectId} className="text-accent">
              {row.ProjectName}
            </ProjectLink>
          </span>
        </h4>
        <HealthCauses
          key={row.ProjectId}
          projectId={row.ProjectId}
          projectName={row.ProjectName}
          rag={projectRag(row)}
        />
      </div>
      <p className="min-h-5 text-ink-muted wrap-anywhere">{facts.join(" · ")}</p>
      <div
        data-testid="panel-parts"
        className={`grid grid-cols-2 gap-2 xl:grid-cols-4 ${large ? "lg:grow lg:auto-rows-fr" : ""}`}
      >
        <Part
          name="progress"
          large={large}
          title={P.progress}
          help={P.help.progress}
          href={readsPlan ? `${home}/deliverables` : null}
        >
          {row.WeightedProgressPct !== null ? (
            <ProgressBar
              value={row.WeightedProgressPct}
              label={P.progress}
              className="w-full"
              valueClassName={large ? "text-[1.75rem] text-ink" : undefined}
            />
          ) : readsPlan ? (
            M.noItems
          ) : (
            <Hidden />
          )}
        </Part>
        <Part
          name="overdue"
          large={large}
          title={P.overdue}
          help={P.help.overdue}
          href={readsPlan ? `${home}/deliverables` : null}
        >
          {readsPlan ? (
            M.overdue(row.OverdueDeliverablesCount ?? 0, row.OverdueMilestonesCount ?? 0)
          ) : (
            <Hidden />
          )}
        </Part>
        <Part
          name="milestone"
          large={large}
          title={P.nextMilestone}
          help={P.help.nextMilestone}
          href={readsPlan ? `${home}/deliverables` : null}
        >
          {row.NextMilestoneName ? (
            <>
              <span title={richTextToPlain(row.NextMilestoneName)} className="line-clamp-2">
                {richTextToPlain(row.NextMilestoneName)}
              </span>
              <span className="block text-ink-muted tabular-nums">
                {formatDate(row.NextMilestoneDate)}
              </span>
            </>
          ) : readsPlan ? (
            M.noMilestone
          ) : (
            <Hidden />
          )}
        </Part>
        <Part
          name="risks"
          large={large}
          figure
          title={P.risks}
          help={P.help.highRisks}
          href={row.OpenHighRisksCount === null ? null : `${home}/risks-issues`}
        >
          {row.OpenHighRisksCount ?? <Hidden />}
        </Part>
        <Part
          name="actions"
          large={large}
          figure
          title={M.actions}
          href={row.OpenActionsCount === null ? null : `${home}/meetings`}
        >
          {row.OpenActionsCount ?? <Hidden />}
        </Part>
        <Part
          name="budget"
          large={large}
          title={M.budget}
          help={P.help.burn}
          href={row.MixedCurrency === null ? null : `${home}/financials`}
        >
          <Budget row={row} />
        </Part>
        <Part
          name="report"
          large={large}
          title={M.report}
          href={row.LatestReportId ? governanceReportHref(row.ProjectId, row.LatestReportId) : null}
        >
          {row.LatestReportId && row.LatestReportType ? (
            <span className="flex flex-wrap items-center gap-2">
              <RagPill rag={row.LatestReportRag} />
              <span>{governance.reports.types[row.LatestReportType]}</span>
              <span className="text-ink-muted tabular-nums">
                {formatDate(row.LatestReportDate)}
              </span>
            </span>
          ) : (
            <>
              <span aria-hidden="true">— </span>
              {M.noReport}
            </>
          )}
        </Part>
        <YourWork work={work} large={large} />
      </div>
    </div>
  );
}
