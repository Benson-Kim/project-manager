import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { viewerToday } from "@/lib/viewer-day";
import { CapacityReport } from "@/modules/assignments/components/capacity-report";
import {
  ApprovalsLessonsView,
  PortfolioHealthView,
  ReportFeed,
  ReportTabsNav,
  StageHealthView,
  WorkloadView,
} from "@/modules/governance/components/portfolio-reports-hub";
import { parseReportTab } from "@/modules/governance/components/report-tabs";
import { listPortfolioLessons } from "@/modules/governance/repository/lessons";
import { getPortfolioSummary } from "@/modules/governance/repository/portfolio-health";
import {
  listPortfolioReports,
  listPortfolioStageHealth,
} from "@/modules/governance/repository/reports";

const H = messages.governance.portfolioHub;

export const metadata: Metadata = { title: `${messages.nav.reports} — ${messages.app.name}` };

function Unavailable() {
  return (
    <p className="text-sm text-ink-muted" role="status">
      {messages.governance.portfolio.unavailable}
    </p>
  );
}

/** Each view loads only what it shows; a failed load says so instead of showing zeros. */
async function settle<T>(area: string, load: Promise<T>): Promise<T | null> {
  try {
    return await load;
  } catch (err) {
    console.error(`[reports.${area}] failed:`, safeErrorMeta(err));
    return null;
  }
}

async function tabBody(tab: ReturnType<typeof parseReportTab>, userId: number) {
  if (tab === "reports") {
    const reports = await settle("reports", listPortfolioReports(userId));
    if (reports === null) return <Unavailable />;
    return <ReportFeed rows={reports} emptyText={H.noReports} testId="report-feed" />;
  }

  if (tab === "stages") {
    const health = await settle("stage-health", listPortfolioStageHealth(userId));
    if (health === null) return <Unavailable />;
    return <StageHealthView rows={health} />;
  }

  if (tab === "approvals") {
    const [reports, lessons, health] = await Promise.all([
      settle("reports", listPortfolioReports(userId)),
      settle("lessons", listPortfolioLessons(userId)),
      settle("stage-health", listPortfolioStageHealth(userId)),
    ]);
    if (reports === null || lessons === null || health === null) return <Unavailable />;
    return (
      <ApprovalsLessonsView
        pending={reports.filter((row) => row.pendingForMe)}
        lessons={lessons}
        projects={health}
      />
    );
  }

  const [rows, today] = await Promise.all([
    settle("portfolio-health", getPortfolioSummary(userId)),
    viewerToday(),
  ]);
  if (rows === null) return <Unavailable />;
  if (tab === "capacity") {
    return (
      <div className="flex flex-col gap-4">
        <CapacityReport actorUserId={userId} today={today} weeks={8} testId="capacity-heatmap" />
        <WorkloadView rows={rows} />
      </div>
    );
  }
  return <PortfolioHealthView rows={rows} today={today} />;
}

/**
 * The portfolio reports hub, across every project the person may read: health, governance
 * reports, open work and capacity, stage health, and the reports waiting on their approval with
 * the lessons library. Every proc behind it filters on what the actor can reach, so a project
 * they are not on contributes nothing, its name included. The view is in the address (?tab=).
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, raw] = await Promise.all([auth.requireSession(), searchParams]);
  const tab = parseReportTab(raw.tab);

  return (
    <div className="flex flex-col gap-5">
      <h1 className="sr-only">{H.title}</h1>
      <ReportTabsNav active={tab} />
      <div data-testid={`reports-view-${tab}`}>{await tabBody(tab, session.userId)}</div>
    </div>
  );
}
