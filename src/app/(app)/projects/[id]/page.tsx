import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { withNonOutageFallback } from "@/lib/fallback";
import { listParamsSchema } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { viewerToday } from "@/lib/viewer-day";
import { CapacityReport } from "@/modules/assignments/components/capacity-report";
import { PageHeader } from "@/components/ui/page-header";
import { ProjectAuditDrawer } from "@/modules/audit/components/project-audit-drawer";
import { RecordAttachments } from "@/modules/file-storage/components/record-attachments";
import { EscalationRulesPanel } from "@/modules/escalations/components/escalation-rules-panel";
import { listEscalationRules } from "@/modules/escalations/repository/escalations";
import { FinancialDriftCard } from "@/modules/financials/components/financial-drift-card";
import { getReconciliation } from "@/modules/financials/repository/financials";
import { ProjectHealthBanner } from "@/modules/governance/components/project-health-banner";
import { getProjectHealthSummary } from "@/modules/governance/repository/portfolio-health";
import { ProjectMilestones } from "@/modules/key-deliverables/components/project-milestones";
import { getWbs } from "@/modules/key-deliverables/repository/key-deliverables";
import { buildWbs } from "@/modules/key-deliverables/schemas/wbs";
import { milestoneStrip } from "@/modules/key-deliverables/schemas/wbs-milestones";
import { AssigneesEditor } from "@/modules/projects/components/assignees-editor";
import { ProjectForm } from "@/modules/projects/components/project-form";
import { ProjectTemplatePanel } from "@/modules/projects/components/project-template-panel";
import { PROJECT_LISTS } from "@/modules/projects/schemas/project-form";
import { listFieldLabels } from "@/modules/projects/repository/field-labels";
import { listAssigneeOptions } from "@/modules/projects/repository/assignee-options";
import { listPermissionTemplates } from "@/modules/projects/repository/permission-templates";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listProjectAssignees } from "@/modules/projects/repository/project-assignees";
import { listProjectPermissions } from "@/modules/projects/repository/project-permissions";
import { RecycleBinDrawer } from "@/modules/recycle-bin/components/recycle-bin-drawer";
import { GovernanceModeCard } from "@/modules/governance/components/governance-mode-card";
import { PidReadinessCard } from "@/modules/governance/components/pid-readiness-card";
import { ProjectBoardCard } from "@/modules/governance/components/project-board-card";
import { listFinancials } from "@/modules/financials/repository/financials";
import { listObjectives } from "@/modules/objectives/repository/objectives";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import { listUserOptions } from "@/modules/projects/repository/user-options";
import { listPeople } from "@/modules/people/repository/people";
import { getProjectCached } from "./get-project";
import { parseProjectId } from "./project-id";

/**
 * Charter workspace — full route  exception): sections Charter,
 * Schedule/phase/progress, Details, Financing (ONE form) + the project team (req 0.3, ADR-0021).
 * Deep-linkable so several projects can be open side by side (req 0.1). The
 * project header and section nav come from the nested layout ; the project
 * fetch is shared with the layout via React cache (no double fetch).
 */
export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const [project, assignees, allows, combinedLists, health, today, escalationRules, fieldNames] =
    await Promise.all([
      orNotFound(getProjectCached(projectId, session.userId)),
      orNotFound(listProjectAssignees(projectId, session.userId)),
      getProjectPermissions(projectId, session.userId),
      // Team titles (migration 021, ADR-0024) and charter lookup lists share one round-trip.
      loadLookupLists(["project-assignee.title", ...PROJECT_LISTS], session),
      // The banner is a summary over other sections; without it the charter still works.
      withNonOutageFallback(
        getProjectHealthSummary(projectId, session.userId),
        "project.healthSummary",
        null,
      ),
      viewerToday(),
      // Escalation settings are a side panel; without them the charter still works.
      withNonOutageFallback(
        listEscalationRules(projectId, session.userId),
        "project.escalationRules",
        null,
      ),
      withNonOutageFallback(listFieldLabels(session.userId), "project.fieldNames", []),
    ]);

  const canEdit = allows("projects:update");
  const canAudit = allows("projects:audit");
  const canDelete = allows("projects:delete");
  const isPrince2 = project.GovernanceMode === "PRINCE2";

  const [
    wbs,
    reconciliation,
    objectives,
    financials,
    users,
    stakeholders,
    overrides,
    templates,
    directory,
  ] = await Promise.all([
    allows("key-deliverables:read") ? getWbs(projectId, session.userId) : Promise.resolve(null),
    allows("financials:read")
      ? withNonOutageFallback(
          getReconciliation(projectId, session.userId),
          "project.reconciliation",
          null,
        )
      : Promise.resolve(null),
    isPrince2 && allows("objectives:read")
      ? listObjectives(listParamsSchema.parse({}), session.userId, projectId, 1)
      : Promise.resolve([]),
    isPrince2 && allows("financials:read")
      ? listFinancials(listParamsSchema.parse({}), session.userId, projectId, 1)
      : Promise.resolve([]),
    canEdit ? listUserOptions(session.userId) : Promise.resolve([]),
    canEdit
      ? withNonOutageFallback(
          listAssigneeOptions(projectId, session.userId),
          "project.assigneeOptions",
          [],
        )
      : Promise.resolve([]),
    canEdit ? listProjectPermissions(projectId, session.userId) : Promise.resolve({}),
    canEdit
      ? withNonOutageFallback(
          listPermissionTemplates(session.userId),
          "project.permissionTemplates",
          [],
        )
      : Promise.resolve([]),
    canEdit
      ? withNonOutageFallback(listPeople({}, session.userId), "project.peopleDirectory", [])
      : Promise.resolve([]),
  ]);
  const milestones = wbs ? milestoneStrip(buildWbs(wbs.items), new Date()) : null;

  return (
    <div className="mx-auto w-full max-w-7xl">
      {/* Like every other project section, the page names itself (ADR-0019). */}
      <PageHeader
        title={messages.projects.charterSection}
        action={
          canAudit || canDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              {canAudit ? <ProjectAuditDrawer projectId={projectId} /> : null}
              {canDelete ? <RecycleBinDrawer projectId={projectId} /> : null}
            </div>
          ) : undefined
        }
      />
      {health ? (
        <div className="mt-2">
          <ProjectHealthBanner
            projectId={projectId}
            summary={health}
            canReadReports={allows("governance:read")}
            canCreateReport={allows("governance:create")}
          />
        </div>
      ) : null}
      {reconciliation && reconciliation.financials.length > 0 ? (
        <div className="mb-6">
          <FinancialDriftCard
            reconciliation={reconciliation}
            canSync={allows("financials:update")}
            canSetCharter={canEdit}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_30rem]">
        <div className="min-w-0">
          {isPrince2 ? (
            <div className="mb-6 flex flex-col gap-4">
              <ProjectBoardCard assignees={assignees} />
              <PidReadinessCard
                project={project}
                totals={{
                  objectives: objectives[0]?.TotalCount ?? 0,
                  deliverables: wbs?.items.length ?? 0,
                  financials: financials[0]?.TotalCount ?? 0,
                }}
              />
            </div>
          ) : null}
          <LookupListsScope {...combinedLists}>
            <ProjectForm
              project={project}
              canEdit={canEdit}
              canDelete={canDelete}
              fieldNames={fieldNames}
              canRename={combinedLists.canEdit}
              milestones={
                milestones ? <ProjectMilestones projectId={projectId} chips={milestones} /> : null
              }
            />
          </LookupListsScope>
        </div>

        <aside className="min-w-0 xl:sticky xl:top-6 xl:self-start">
          {canEdit ? (
            <div className="mb-4">
              <GovernanceModeCard
                projectId={projectId}
                mode={project.GovernanceMode}
                projectCode={project.ProjectCode ?? null}
                tailoringNotes={project.TailoringNotes ?? null}
                rowVer={project.RowVer}
              />
            </div>
          ) : null}
          <LookupListsScope {...combinedLists}>
            <AssigneesEditor
              projectId={projectId}
              initial={assignees}
              users={users}
              stakeholders={stakeholders}
              canEdit={canEdit}
              overrides={overrides}
              templates={templates}
              actorUserId={session.userId}
              isAdmin={session.role === "Admin"}
              canAddStakeholder={allows("stakeholders:create")}
              directory={directory
                .filter((person) => person.userId === null && person.isActive)
                .map((person) => ({ personId: person.personId, displayName: person.displayName }))}
            />
          </LookupListsScope>
          <div className="mt-6">
            <CapacityReport
              actorUserId={session.userId}
              today={today}
              weeks={4}
              projectId={projectId}
              heading={messages.capacity.teamHeading}
              testId="team-workload"
            />
          </div>
          {/* projects:update is Manager-only and never overridden, and an Admin holds Manager. */}
          {canEdit ? (
            <div className="mt-6">
              <ProjectTemplatePanel
                projectId={projectId}
                isTemplate={project.IsTemplate === true}
                rowVer={project.RowVer}
              />
            </div>
          ) : null}
          <div className="mt-6">
            <RecordAttachments
              owner="project"
              ownerId={projectId}
              actorUserId={session.userId}
              canEdit={canEdit}
            />
          </div>
          {escalationRules ? (
            <div className="mt-6">
              <EscalationRulesPanel rules={escalationRules} canEdit={canEdit} prince2={isPrince2} />
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
