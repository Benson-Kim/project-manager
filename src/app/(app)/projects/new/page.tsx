import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { withNonOutageFallback } from "@/lib/fallback";
import { messages } from "@/lib/messages";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import { ProjectForm } from "@/modules/projects/components/project-form";
import { listFieldLabels } from "@/modules/projects/repository/field-labels";
import { hasRoomForProject } from "@/modules/projects/repository/projects";
import { ACTIVE_PROJECT_LIMIT } from "@/modules/projects/schemas/project";
import { PROJECT_LISTS } from "@/modules/projects/schemas/project-form";

export const metadata: Metadata = {
  title: `${messages.projects.newProject} — ${messages.app.name}`,
};

/** Create project — full route  exception decided for this module). */
export default async function NewProjectPage() {
  const session = await auth.requireSession();
  if (!can(session.role, "projects:create")) redirect("/projects");
  if (!(await hasRoomForProject(session.userId))) {
    return (
      <div className="mx-auto w-full max-w-3xl pt-2">
        <PageHeader title={messages.projects.newProject} />
        <ErrorSummary
          title={messages.projects.limitTitle}
          message={messages.projects.limitReached(ACTIVE_PROJECT_LIMIT)}
        />
      </div>
    );
  }
  const [lists, fieldNames] = await Promise.all([
    loadLookupLists(PROJECT_LISTS, session),
    withNonOutageFallback(listFieldLabels(session.userId), "project.fieldNames", []),
  ]);

  return (
    <div className="mx-auto w-full max-w-3xl pt-2">
      <PageHeader title={messages.projects.newProject} />
      <LookupListsScope {...lists}>
        <ProjectForm canEdit canDelete={false} fieldNames={fieldNames} canRename={lists.canEdit} />
      </LookupListsScope>
    </div>
  );
}
