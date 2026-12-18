import Link from "next/link";

import { Panel } from "@/components/ui/panel";
import { buttonClass } from "@/components/ui/button-styles";
import { ProgressBar } from "@/components/ui/progress-bar";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";

import type { ProjectHealthSummary } from "../schemas/portfolio";
import { formatAmountIn } from "./portfolio-health";
import { RagPill } from "./rag-pill";
import { governanceReportsHref, newGovernanceReportHref } from "./report-links";

const B = messages.governance.banner;
const T = messages.governance.reports.types;

const known = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

function Block({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <div data-testid={testId} className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-xs font-semibold tracking-wide text-ink-muted uppercase">{title}</h3>
      <div className="flex flex-col gap-1 text-sm text-ink">{children}</div>
    </div>
  );
}

function Amount({
  label,
  value,
  currency,
}: {
  label: string;
  value: number | null | undefined;
  currency: string | null;
}) {
  if (!known(value)) return null;
  return (
    <p className="flex justify-between gap-3">
      <span className="text-ink-muted">{label}</span>
      <span className="tabular-nums">{formatAmountIn(value, currency)}</span>
    </p>
  );
}

/**
 * The project's health at a glance, above the charter: schedule, money, risks and actions, and
 * the latest status pack. Each block shows only when the person may read its module; a hidden
 * module is left out, never shown as zero.
 */
export function ProjectHealthBanner({
  projectId,
  summary,
  canReadReports,
  canCreateReport,
}: {
  projectId: number;
  summary: ProjectHealthSummary;
  canReadReports: boolean;
  canCreateReport: boolean;
}) {
  const showSchedule = summary.CanReadDeliverables;
  const showFinancials = summary.CanReadFinancials;
  const showRisks = summary.CanReadRisks;
  const showActions = summary.CanReadMeetings;
  const showLatest = summary.CanReadGovernance && canReadReports;
  const reportsHref = governanceReportsHref(projectId);

  if (!showSchedule && !showFinancials && !showRisks && !showActions && !showLatest) return null;

  return (
    <Panel
      id="project-health"
      title={B.title}
      testId="project-health-banner"
      collapsible
      className="mb-6"
      action={
        canCreateReport ? (
          <Link
            href={newGovernanceReportHref(projectId, "PSR")}
            className={buttonClass("primary")}
            data-testid="new-governance-report"
          >
            {B.newStatusPack}
          </Link>
        ) : undefined
      }
    >
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {showSchedule ? (
          <Block title={B.schedule} testId="health-schedule">
            {known(summary.WeightedProgressPct) ? (
              <ProgressBar
                value={summary.WeightedProgressPct}
                label={B.progressPct(Math.round(summary.WeightedProgressPct))}
              />
            ) : null}
            {known(summary.OverdueDeliverablesCount) ? (
              <p
                className={summary.OverdueDeliverablesCount > 0 ? "text-danger" : "text-ink-muted"}
              >
                {B.overdueCount(summary.OverdueDeliverablesCount)}
              </p>
            ) : null}
            {summary.NextMilestoneName ? (
              <p className="flex flex-col">
                <span className="text-ink-muted">{B.nextMilestone}</span>
                <span className="wrap-anywhere">
                  {summary.NextMilestoneName}
                  {summary.NextMilestoneDate ? (
                    <span className="tabular-nums text-ink-muted">
                      {" "}
                      · {formatDate(summary.NextMilestoneDate)}
                    </span>
                  ) : null}
                </span>
              </p>
            ) : (
              <p className="text-ink-muted">{B.noMilestone}</p>
            )}
          </Block>
        ) : null}

        {showFinancials ? (
          <Block title={B.financials} testId="health-financials">
            {summary.MixedCurrency ? (
              <p className="text-ink-muted" data-testid="health-mixed-currency">
                {messages.financialControl.mixedCurrencies}
              </p>
            ) : null}
            <Amount
              label={B.authorised}
              value={summary.AuthorisedBudget}
              currency={summary.CurrencyCode}
            />
            <Amount
              label={B.committed}
              value={summary.CommittedAmount}
              currency={summary.CurrencyCode}
            />
            <Amount label={B.spent} value={summary.ActualSpent} currency={summary.CurrencyCode} />
            <p className={summary.HasBudgetDrift ? "font-medium text-danger" : "text-ink-muted"}>
              {summary.HasBudgetDrift ? B.budgetDrift : B.onBudget}
            </p>
          </Block>
        ) : null}

        {showRisks || showActions ? (
          <Block title={B.risksActions} testId="health-risks-actions">
            {showRisks && known(summary.OpenHighRisksCount) ? (
              <p className={summary.OpenHighRisksCount > 0 ? "text-danger" : "text-ink-muted"}>
                {B.highRisksCount(summary.OpenHighRisksCount)}
              </p>
            ) : null}
            {showActions && known(summary.OpenActionsCount) ? (
              <p className="text-ink-muted">{B.openActionsCount(summary.OpenActionsCount)}</p>
            ) : null}
          </Block>
        ) : null}

        {showLatest ? (
          <Block title={B.latestStatus} testId="health-latest-status">
            {summary.LatestReportType ? (
              <>
                <RagPill rag={summary.LatestReportRag} testId="health-latest-rag" />
                <p className="wrap-anywhere text-ink-muted">
                  {B.latestReport(T[summary.LatestReportType], summary.LatestReportNumber ?? "")}
                </p>
              </>
            ) : (
              <p className="text-ink-muted">{B.noReportYet}</p>
            )}
            <Link href={reportsHref} className="inline-flex min-h-control items-center text-accent">
              {B.viewAllPacks}
            </Link>
          </Block>
        ) : null}
      </div>
    </Panel>
  );
}
