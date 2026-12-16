import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { withNonOutageFallback } from "@/lib/fallback";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNotFound, orNull } from "@/lib/row-access";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { StakeholderSheet } from "@/modules/stakeholders/components/stakeholder-sheet";
import { StakeholdersView } from "@/modules/stakeholders/components/stakeholders-view";
import {
  getStakeholderById,
  listStakeholders,
} from "@/modules/stakeholders/repository/stakeholders";
import {
  STAKEHOLDER_LISTS,
  STAKEHOLDER_SORT,
  stakeholderFiltersSchema,
} from "@/modules/stakeholders/schemas/stakeholder";
import { buildNewEntityHref, guardProjectScope } from "@/lib/project-page-helpers";
import { parseProjectId } from "../project-id";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";

export const metadata: Metadata = {
  title: `${messages.stakeholders.title} — ${messages.app.name}`,
};

/**
 * Stakeholders list (module #6): project-scoped section under
 * /projects/[id]/stakeholders ; DataView + search + engagement
 * filter, detail/edit in the URL-synced Sheet (?id=<n> | ?id=new, ADR-0010).
 */
export default async function StakeholdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();

  const raw = await searchParams;
  const flat = flattenSearchParams(raw);
  const listParams = parseListParams(raw, STAKEHOLDER_SORT);

  const isNew = flat.id === "new";
  const selectedId = !isNew && flat.id ? Number(flat.id) : null;

  // The engagement filter is a managed-list label (ADR-0022); the proc matches it exactly.
  const engagementParsed = stakeholderFiltersSchema.shape.engagement.safeParse(flat.engagement);
  const engagement = engagementParsed.success ? engagementParsed.data : undefined;

  const filters = {
    project: projectId,
    engagement,
  };

  const [rows, preference, selectedRaw, allows, lookup] = await Promise.all([
    orNotFound(
      listForView(listParams, (p, size) => listStakeholders(p, session.userId, filters, size)),
    ),
    withNonOutageFallback(
      getListPreference(session.userId, "stakeholders"),
      "stakeholders.listPref",
      null,
    ),
    selectedId && Number.isInteger(selectedId) && selectedId > 0
      ? orNull(getStakeholderById(selectedId, session.userId))
      : null,
    getProjectPermissions(projectId, session.userId),
    loadLookupLists(STAKEHOLDER_LISTS, session),
  ]);
  if (!allows("stakeholders:read")) notFound();

  // A deep link to a stakeholder from another project is treated as not found.
  const selected = guardProjectScope(selectedRaw, projectId);

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("stakeholders:create");
  const canEdit = allows("stakeholders:update");
  const canDelete = allows("stakeholders:delete");
  const filtersActive = Boolean(listParams.q || flat.engagement);

  const newStakeholderLink = (
    <Link
      href={buildNewEntityHref(`/projects/${projectId}/stakeholders`, flat)}
      data-testid="new-stakeholder"
      className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
    >
      {messages.stakeholders.newStakeholder}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={messages.stakeholders.title}
        action={
          <div className="flex gap-2">
            <Link
              href={`/projects/${projectId}/stakeholders/matrix`}
              data-testid="matrix-link"
              className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
            >
              {messages.stakeholders.matrix.link}
            </Link>
            {canCreate ? newStakeholderLink : null}
          </div>
        }
      />
      <LookupListsScope {...lookup}>
        <div className="mt-3 flex flex-col flex-1">
          <StakeholdersView
            projectId={projectId}
            canCreate={canCreate}
            rows={rows}
            totalCount={totalCount}
            page={listParams.page}
            initialView={initialViewOf(listParams.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            newStakeholderAction={canCreate ? newStakeholderLink : undefined}
          />
        </div>
        <StakeholderSheet
          stakeholder={selected}
          isNew={isNew && canCreate}
          projectId={projectId}
          canEdit={isNew ? canCreate : canEdit}
          canDelete={canDelete}
        />
      </LookupListsScope>
    </>
  );
}
