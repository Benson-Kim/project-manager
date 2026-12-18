import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { viewerToday } from "@/lib/viewer-day";
import { MyWorkPanel } from "@/modules/assignments/components/my-work-panel";
import { PortfolioHealthStrip } from "@/modules/governance/components/portfolio-health-strip";
import { getPortfolioSummary } from "@/modules/governance/repository/portfolio-health";
import type { PortfolioProjectRow } from "@/modules/governance/schemas/portfolio";
import { MentionedMePanel } from "@/modules/meetings/components/mentioned-me-panel";
import { TodoScreen } from "./todo/todo-screen";

export const metadata: Metadata = {
  title: `${messages.home.title} — ${messages.app.name}`,
};

/** The strip is a summary over every project; when it cannot load, the rest of the page still does. */
async function loadPortfolio(userId: number): Promise<PortfolioProjectRow[] | null> {
  try {
    return await getPortfolioSummary(userId);
  } catch (err) {
    console.error("[home.portfolio-health] failed:", safeErrorMeta(err));
    return null;
  }
}

/**
 * The dashboard: the health of every project this person can read, the work assigned to them by
 * when it is due, where they have been named and are needed, then their to-do calendar across
 * projects, and a new to-do from any day.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [session, raw] = await Promise.all([auth.requireSession(), searchParams]);
  const [portfolio, today] = await Promise.all([loadPortfolio(session.userId), viewerToday()]);
  return (
    <div className="flex flex-col gap-4 pt-3">
      <PortfolioHealthStrip rows={portfolio} today={today} />
      <MyWorkPanel userId={session.userId} today={today} />
      <MentionedMePanel userId={session.userId} />
      <TodoScreen raw={raw} calendarOnly />
    </div>
  );
}
