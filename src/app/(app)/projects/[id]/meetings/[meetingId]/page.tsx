import { RecordAttachments } from "@/modules/file-storage/components/record-attachments";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Breadcrumbs } from "@/components/ui/breadcrumbs";
import { UnsavedChangesScope } from "@/components/ui/form/unsaved-scope";
import { PageHeader } from "@/components/ui/page-header";
import { PrintLink } from "@/components/ui/print-link";
import { PANEL_BODY, PANEL_SHELL } from "@/components/ui/panel-styles";
import { MentionOverview } from "@/components/ui/rich-text/mention-overview";
import { MentionPeopleScope } from "@/components/ui/rich-text/mention-people";
import { RichTextView } from "@/components/ui/rich-text/rich-text-view";
import { SharedEditorToolbar, SharedToolbarScope } from "@/components/ui/rich-text/shared-toolbar";
import { auth } from "@/lib/auth/provider";
import { allowsWithOverrides } from "@/lib/auth/rbac";
import { messages } from "@/lib/messages";
import { guardProjectScope } from "@/lib/project-page-helpers";
import { orNotFound } from "@/lib/row-access";
import {
  MeetingConclusionForm,
  MeetingFormScope,
  MeetingHeaderForm,
  MeetingSummaryForm,
} from "@/modules/meetings/components/meeting-header-form";
import { MinutesEditor } from "@/modules/meetings/components/minutes-editor";
import { GOVERNANCE_LOG_KINDS, governanceLogPermission } from "@/modules/meetings/governance-logs";
import { listDeliverableOptions } from "@/modules/key-deliverables/repository/key-deliverables";
import { ParticipantsPanel } from "@/modules/meetings/components/participants-panel";
import { getMeetingRoster, getMeetingWorkspace } from "@/modules/meetings/repository/meetings";
import { mentionPeople, todayIso } from "@/modules/meetings/schemas/minutes";
import { listPrintTemplates } from "@/modules/meetings/repository/print-templates";
import { templatesFor } from "@/modules/meetings/schemas/print-layout";
import { EditSessionScope } from "@/modules/edit-sessions/components/edit-presence";
import { EDIT_SESSION_ENTITIES } from "@/modules/edit-sessions/schemas/edit-session";
import { getProjectAccessInfo } from "@/modules/projects/repository/project-access";
import { getProjectById } from "@/modules/projects/repository/projects";
import { parseProjectId } from "../../project-id";

export const metadata: Metadata = {
  title: `${messages.meetings.title} — ${messages.app.name}`,
};

const M = messages.meetings;

/**
 * Meeting workspace — /projects/[id]/meetings/[meetingId], the ADR-0010
 * full-route exception: one column — the header form, then who was present and
 * who sent apologies directly under its Location field, then the agenda and
 * minutes. The page holds many rich-text boxes and one formatting strip above
 * them all, which follows the box being written in. Every form on the page
 * shares one unsaved-changes guard. A meeting
 * of another project, or one the actor can't open, is not found.
 */
export default async function MeetingPage({
  params,
}: {
  params: Promise<{ id: string; meetingId: string }>;
}) {
  const session = await auth.requireSession();
  const { id, meetingId: rawMeetingId } = await params;
  const projectId = parseProjectId(id);
  const meetingId = parseProjectId(rawMeetingId);
  if (projectId === null || meetingId === null) notFound();

  const [workspace, roster, access] = await Promise.all([
    orNotFound(getMeetingWorkspace(meetingId, session.userId)),
    orNotFound(getMeetingRoster(meetingId, session.userId)),
    getProjectAccessInfo(projectId, session.userId),
  ]);
  const allows = (permission: Parameters<typeof allowsWithOverrides>[2]) =>
    allowsWithOverrides(access.level, access.overrides, permission);
  if (!allows("meetings:read")) notFound();
  const meeting = guardProjectScope(workspace.meeting, projectId);
  if (!meeting) notFound();
  const [taskOptions, project, templates] = await Promise.all([
    allows("meetings:update") && allows("key-deliverables:read")
      ? listDeliverableOptions(projectId, session.userId)
      : [],
    getProjectById(projectId, session.userId),
    listPrintTemplates(session.userId, projectId),
  ]);
  const meetingViews = Object.fromEntries(
    (["Objective", "Description", "Conclusion"] as const).flatMap((field) => {
      const html = meeting[field];
      return html ? [[field, { html, node: <RichTextView html={html} /> }]] : [];
    }),
  );

  const listHref = `/projects/${projectId}/meetings`;
  const title = meeting.Subject ?? messages.app.untitled;
  const pointViews = Object.fromEntries(
    workspace.discussionPoints.map((point) => [
      point.MeetingDiscussionPointId,
      { html: point.DiscussionPoint, node: <RichTextView html={point.DiscussionPoint} /> },
    ]),
  );
  const sectionViews = Object.fromEntries(
    workspace.sections
      .filter((section) => section.SectionKey === null)
      .map((section) => [
        section.MeetingMinutesSectionId,
        { html: section.Body, node: <RichTextView html={section.Body} /> },
      ]),
  );

  return (
    <div className="mx-auto w-full max-w-7xl">
      <Breadcrumbs items={[{ label: M.title, href: listHref }]} />
      <PageHeader title={title} />
      <UnsavedChangesScope>
        <EditSessionScope
          entity={EDIT_SESSION_ENTITIES.meetingMinutes.name}
          entityId={meeting.MeetingId}
          canEdit={allows("meetings:update")}
        >
          <MeetingFormScope
            meeting={meeting}
            canEdit={allows("meetings:update")}
            isExternal={access.isExternal}
          >
            <MentionPeopleScope people={mentionPeople(roster.entries)}>
              <SharedToolbarScope>
                <SharedEditorToolbar />
                <MentionOverview />
                <div className="flex flex-col gap-8">
                  <div className="flex min-w-0 flex-col gap-8">
                    <MeetingHeaderForm listHref={listHref} canDelete={allows("meetings:delete")} />
                    {/*
              Present and apologies, directly under the header form's last
              field, Location. It was a right-hand
              column before; it stays a form of its own, with its own stamped
              save, so it cannot move inside the header form.
            */}
                    <section aria-labelledby="meeting-participants-heading" className="min-w-0">
                      <ParticipantsPanel
                        meetingId={meeting.MeetingId}
                        projectId={projectId}
                        roster={roster}
                        canEdit={allows("meetings:update")}
                        canAddStakeholder={allows("stakeholders:create")}
                        headingId="meeting-participants-heading"
                      />
                    </section>
                    <section aria-labelledby="meeting-minutes-heading" className={PANEL_SHELL}>
                      <div className="flex items-center justify-between border-b border-line px-4 py-3">
                        <h2
                          id="meeting-minutes-heading"
                          className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
                        >
                          {M.minutes}
                        </h2>
                        <PrintLink
                          href={`${listHref}/${meeting.MeetingId}/print`}
                          testId="minutes-print-link"
                          label={M.printView}
                        />
                      </div>
                      <div className={PANEL_BODY}>
                        <MinutesEditor
                          workspace={workspace}
                          pointViews={pointViews}
                          sectionViews={sectionViews}
                          roster={roster.entries}
                          today={todayIso()}
                          meetingsHref={listHref}
                          canCreate={allows("meetings:create")}
                          canEdit={allows("meetings:update")}
                          canDelete={allows("meetings:delete")}
                          canLogDecision={allows("meetings:update") && allows("decisions:create")}
                          decisionsHref={`/projects/${projectId}/decisions`}
                          canLogAssumption={
                            allows("meetings:update") && allows("assumptions-constraints:create")
                          }
                          assumptionsHref={`/projects/${projectId}/assumptions-constraints`}
                          projectId={projectId}
                          canAddStakeholder={allows("stakeholders:create")}
                          logKinds={
                            allows("meetings:update")
                              ? GOVERNANCE_LOG_KINDS.filter(
                                  (kind) =>
                                    allows(governanceLogPermission(kind, "create")) &&
                                    allows(governanceLogPermission(kind, "update")),
                                )
                              : []
                          }
                          notes={<MeetingSummaryForm />}
                          conclusion={<MeetingConclusionForm />}
                          taskOptions={taskOptions}
                          print={{
                            projectName: project.ProjectName,
                            userId: session.userId,
                            templates: templatesFor(templates, projectId, session.userId),
                            canShare: access.level === "Manager",
                            meetingViews,
                          }}
                        />
                      </div>
                    </section>
                  </div>
                </div>
                <div className="mt-6">
                  <RecordAttachments
                    owner="meeting"
                    ownerId={meetingId}
                    actorUserId={session.userId}
                    canEdit={allows("meetings:update")}
                  />
                </div>
              </SharedToolbarScope>
            </MentionPeopleScope>
          </MeetingFormScope>
        </EditSessionScope>
      </UnsavedChangesScope>
    </div>
  );
}
