import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { richTextToPlain } from "@/lib/rich-text/plain-text";
import { orNotFound } from "@/lib/row-access";
import { viewerToday } from "@/lib/viewer-day";
import { LessonsLogView } from "@/modules/governance/components/lessons-log-view";
import { listLessons } from "@/modules/governance/repository/lessons";
import { listProjectStages } from "@/modules/governance/repository/stages-tolerances";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listRiskIssues } from "@/modules/risks-issues/repository/risk-issues";
import { getProjectCached } from "../../get-project";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.governance.lessons.title} — ${messages.app.name}`,
};

/** A register big enough for a project's whole set of risks and issues. */
const OPTION_PAGE_SIZE = 100;

/**
 * Governance -> Lessons log. Like the other PRINCE2 registers it exists only while the project
 * runs under PRINCE2: a Standard project keeps no lessons log, so the route is a 404 there
 * rather than an empty page the menu never offers.
 */
export default async function GovernanceLessonsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const project = await orNotFound(getProjectCached(projectId, session.userId));
  if (project.GovernanceMode !== "PRINCE2") notFound();

  const [lessons, stages, issues, allows, today] = await Promise.all([
    listLessons(projectId, session.userId),
    listProjectStages(projectId, session.userId),
    listRiskIssues(
      { q: undefined, dir: "asc", page: 1 },
      session.userId,
      projectId,
      {},
      OPTION_PAGE_SIZE,
    ),
    getProjectPermissions(projectId, session.userId),
    viewerToday(),
  ]);

  return (
    <>
      <PageHeader title={messages.governance.lessons.title} />
      <div className="mt-3">
        <LessonsLogView
          projectId={projectId}
          lessons={lessons}
          stages={stages.map((stage) => ({ id: stage.stageId, label: stage.name }))}
          issues={issues.map((issue) => ({
            id: issue.RiskIssueId,
            label: richTextToPlain(issue.Description) || String(issue.RiskIssueId),
          }))}
          canCreate={allows("governance:create")}
          canEdit={allows("governance:update")}
          canDelete={allows("governance:delete")}
          today={today}
        />
      </div>
    </>
  );
}
