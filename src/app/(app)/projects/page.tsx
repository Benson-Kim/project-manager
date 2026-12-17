import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button-styles";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { withNonOutageFallback } from "@/lib/fallback";
import { getListPreference } from "@/lib/repositories/view-preference";
import { HealthCauses } from "@/modules/governance/components/health-causes";
import { getPortfolioSummary } from "@/modules/governance/repository/portfolio-health";
import { ProjectsView } from "@/modules/projects/components/projects-view";
import { listProjects } from "@/modules/projects/repository/projects";
import { PROJECT_SORT, projectFiltersSchema } from "@/modules/projects/schemas/project";
import { PROJECT_LISTS } from "@/modules/projects/schemas/project-form";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";

export const metadata: Metadata = {
  title: `${messages.projects.title} — ${messages.app.name}`,
};

const newProjectLink = (
  <Link href="/projects/new" data-testid="new-project" className={`${buttonClass("primary")} px-6`}>
    {messages.projects.newProject}
  </Link>
);

const fromTemplateLink = (
  <Link
    href="/projects/new/template"
    data-testid="new-from-template"
    className={buttonClass("secondary")}
  >
    {messages.projectTemplates.newFromTemplate}
  </Link>
);

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const raw = await searchParams;
  const params = parseListParams(raw, PROJECT_SORT);

  const filtersParsed = projectFiltersSchema.safeParse(flattenSearchParams(raw));
  const filters = filtersParsed.success ? filtersParsed.data : {};

  const [rows, preference, lookup, portfolioHealth] = await Promise.all([
    listForView(params, (p, size) => listProjects(p, session.userId, filters, size)),
    withNonOutageFallback(getListPreference(session.userId, "projects"), "projects.listPref", null),
    loadLookupLists(PROJECT_LISTS, session),
    // The health toggle is extra; the list still works when the summary cannot load.
    getPortfolioSummary(session.userId).catch((err: unknown) => {
      console.error("[projects.portfolio-health] failed:", safeErrorMeta(err));
      return null;
    }),
  ]);

  // Made here, since the projects list and the health behind it are modules of their own.
  const listed = new Set(rows.map((row) => row.ProjectId));
  const healthPills = Object.fromEntries(
    (portfolioHealth ?? [])
      .filter((row) => listed.has(row.ProjectId))
      .map((row) => [
        row.ProjectId,
        <HealthCauses
          key={row.ProjectId}
          projectId={row.ProjectId}
          projectName={row.ProjectName}
          rag={row.ComputedHealthRag}
        />,
      ]),
  );

  const totalCount = rows[0]?.TotalCount ?? 0;

  const canCreate = can(session.role, "projects:create");

  const filtersActive = Boolean(params.q || filters.status || filters.priority);

  return (
    <>
      {/* The top bar shows the title; the page still needs its heading for assistive tech. */}
      <h1 className="sr-only">{messages.projects.title}</h1>
      <LookupListsScope {...lookup}>
        <div className="mt-3">
          <ProjectsView
            rows={rows}
            totalCount={totalCount}
            page={params.page}
            initialView={initialViewOf(params.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            canCreate={canCreate}
            newProjectAction={canCreate ? newProjectLink : undefined}
            fromTemplateAction={canCreate ? fromTemplateLink : undefined}
            portfolioHealth={portfolioHealth}
            healthPills={healthPills}
          />
        </div>
      </LookupListsScope>
    </>
  );
}
