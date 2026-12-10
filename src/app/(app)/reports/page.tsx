import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { PortfolioReportsHub } from "@/modules/governance/components/portfolio-reports-hub";
import { listPortfolioLessons } from "@/modules/governance/repository/lessons";
import {
  listPortfolioReports,
  listPortfolioStageHealth,
} from "@/modules/governance/repository/reports";

export const metadata: Metadata = { title: messages.nav.reports };

/**
 * The global reports hub. Every proc behind it takes no project and filters on what the actor can
 * reach, so a project they are not on contributes nothing to any of the three tabs — including
 * its name.
 */
export default async function Page() {
  const session = await auth.requireSession();

  const [health, reports, lessons] = await Promise.all([
    listPortfolioStageHealth(session.userId),
    listPortfolioReports(session.userId),
    listPortfolioLessons(session.userId),
  ]);

  return (
    <>
      <PageHeader title={messages.governance.reports.portfolio.title} />
      <div className="mt-3">
        <PortfolioReportsHub health={health} reports={reports} lessons={lessons} canCopyLessons />
      </div>
    </>
  );
}
