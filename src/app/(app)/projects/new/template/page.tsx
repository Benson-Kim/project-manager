import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { messages } from "@/lib/messages";
import { viewerToday } from "@/lib/viewer-day";
import { NewFromTemplateForm } from "@/modules/projects/components/new-from-template-form";
import { listCloneSources } from "@/modules/projects/repository/project-templates";

export const metadata: Metadata = {
  title: `${messages.projectTemplates.newFromTemplate} — ${messages.app.name}`,
};

/** A new project started from a template, or from any project the user can open. */
export default async function NewFromTemplatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  if (!can(session.role, "projects:create")) redirect("/projects");
  const [sources, today, query] = await Promise.all([
    listCloneSources(session.userId),
    viewerToday(),
    searchParams,
  ]);
  const wanted = Number(query.from);
  const initialSourceId = sources.some((s) => s.id === wanted) ? wanted : null;

  return (
    <div className="mx-auto w-full max-w-3xl pt-2">
      <PageHeader title={messages.projectTemplates.newFromTemplate} />
      <NewFromTemplateForm sources={sources} initialSourceId={initialSourceId} today={today} />
    </div>
  );
}
