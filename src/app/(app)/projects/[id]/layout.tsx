import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProjectSectionNav } from "@/components/shell/project-section-nav";
import { allowedModulesMap } from "@/components/shell/project-sections";
import { AddDeliverableRight } from "@/components/ui/form/add-rights";
import { auth } from "@/lib/auth/provider";
import { messages } from "@/lib/messages";
import { orNotFound } from "@/lib/row-access";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { getProjectCached } from "./get-project";
import { parseProjectId } from "./project-id";

export const metadata: Metadata = {
  title: `${messages.projects.title} — ${messages.app.name}`,
};

/**
 * Project workspace nested layout : validates the id, fetches the
 * project ONCE (React cache shared with section pages), renders the project
 * switcher and ProjectSectionNav above every section.
 */
export default async function ProjectWorkspaceLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  // An absent project, or one the actor is not on, is a 404 (ADR-0021).
  const [project, allows] = await Promise.all([
    orNotFound(getProjectCached(projectId, session.userId)),
    getProjectPermissions(projectId, session.userId),
  ]);

  return (
    <div className="flex flex-col flex-1">
      <div className="px-4 pt-4 sm:px-6 sm:pt-6 print:hidden">
        <ProjectSectionNav
          projectId={projectId}
          governanceMode={project.GovernanceMode}
          allowedSections={allowedModulesMap(allows)}
        />
      </div>
      <div data-print-bare className="flex flex-col flex-1 py-6 sm:py-8">
        <AddDeliverableRight projectId={projectId} allowed={allows("key-deliverables:create")}>
          {children}
        </AddDeliverableRight>
      </div>
    </div>
  );
}
