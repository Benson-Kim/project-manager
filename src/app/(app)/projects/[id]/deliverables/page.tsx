import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { permissionCheck } from "@/lib/auth/rbac";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { withNonOutageFallback } from "@/lib/fallback";
import { getListPreference } from "@/lib/repositories/view-preference";
import { guardProjectScope } from "@/lib/project-page-helpers";
import { orNotFound, orNull } from "@/lib/row-access";
import { getProjectAccessInfo } from "@/modules/projects/repository/project-access";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import { DeliverablesView } from "@/modules/key-deliverables/components/deliverables-view";
import { CanvasLink } from "@/modules/requirements/components/canvas/canvas-link";
import { TransferControls } from "@/modules/transfer/components/transfer-controls";
import {
  importDeliverablesAction,
  previewDeliverablesImportAction,
} from "@/modules/key-deliverables/actions/transfer";
import {
  getKeyDeliverableById,
  listKeyDeliverables,
} from "@/modules/key-deliverables/repository/key-deliverables";
import { listStakeholderOptions } from "@/modules/stakeholders/repository/stakeholder-options";
import {
  KEY_DELIVERABLE_LISTS,
  KEY_DELIVERABLE_SORT,
  keyDeliverableFiltersSchema,
} from "@/modules/key-deliverables/schemas/key-deliverable";
import { parseProjectId } from "../project-id";

export const metadata: Metadata = {
  title: `${messages.keyDeliverables.title} — ${messages.app.name}`,
};

/**
 * Deliverables list (module #9, ADR-0018 project section): DataView scoped by
 * @ProjectId, status/priority filters, default sort in WBS order, URL-synced
 * Sheet (?d=new | ?d=<id>).
 */
export default async function DeliverablesPage({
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
  const listParams = parseListParams(raw, KEY_DELIVERABLE_SORT);
  const filtersParsed = keyDeliverableFiltersSchema.safeParse(flattenSearchParams(raw));
  const filters = filtersParsed.success ? filtersParsed.data : {};
  const dParam = flattenSearchParams(raw).d;
  const openId = dParam && /^\d+$/.test(dParam) ? Number(dParam) : null;

  const [rows, preference, assigneeOptions, openRaw, access, lookup] = await Promise.all([
    orNotFound(
      listForView(listParams, (p, size) =>
        listKeyDeliverables(projectId, p, session.userId, filters, size),
      ),
    ),
    withNonOutageFallback(
      getListPreference(session.userId, "key-deliverables"),
      "deliverables.listPref",
      null,
    ),
    listStakeholderOptions(projectId, session.userId),
    openId ? orNull(getKeyDeliverableById(openId, session.userId)) : null,
    getProjectAccessInfo(projectId, session.userId),
    loadLookupLists(KEY_DELIVERABLE_LISTS, session),
  ]);
  const allows = permissionCheck(access);
  if (!allows("key-deliverables:read")) notFound();
  // A deep link to a deliverable from another project is treated as not found.
  const openDeliverable = guardProjectScope(openRaw, projectId) ?? undefined;

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("key-deliverables:create");
  const canEdit = allows("key-deliverables:update");
  const canDelete = allows("key-deliverables:delete");
  const filtersActive = Boolean(listParams.q || filters.status || filters.priority);
  const sheetOpen = dParam === "new" ? canCreate : Boolean(openDeliverable);

  const newDeliverableLink = (
    <Link
      href={`/projects/${projectId}/deliverables?d=new`}
      data-testid="new-deliverable"
      className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
    >
      {messages.keyDeliverables.newDeliverable}
    </Link>
  );
  const ganttLink = (
    <Link
      href={`/projects/${projectId}/deliverables/gantt`}
      data-testid="gantt-link"
      className="inline-flex min-h-10 items-center rounded-md border border-line px-6 text-sm font-medium text-ink"
    >
      {messages.keyDeliverables.ganttLink}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={messages.keyDeliverables.title}
        action={
          <div className="flex flex-wrap gap-2">
            {ganttLink}
            <CanvasLink projectId={projectId} />
            <TransferControls
              projectId={projectId}
              module="key-deliverables"
              canImport={canCreate}
              preview={previewDeliverablesImportAction}
              apply={importDeliverablesAction}
            />
            {canCreate ? newDeliverableLink : null}
          </div>
        }
      />
      <div className="mt-3 flex flex-col flex-1">
        <LookupListsScope {...lookup}>
          <DeliverablesView
            projectId={projectId}
            rows={rows}
            totalCount={totalCount}
            page={listParams.page}
            initialView={initialViewOf(listParams.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            openDeliverable={openDeliverable}
            sheetOpen={sheetOpen}
            assigneeOptions={assigneeOptions}
            canAddStakeholder={allows("stakeholders:create")}
            canEdit={dParam === "new" ? canCreate : canEdit}
            canCreate={canCreate}
            canDelete={canDelete}
            isExternal={access.isExternal}
            canPackage={allows("boards:create")}
            newAction={canCreate ? newDeliverableLink : undefined}
          />
        </LookupListsScope>
      </div>
    </>
  );
}
