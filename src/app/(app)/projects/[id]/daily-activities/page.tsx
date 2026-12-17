import { withRichViews } from "@/components/ui/rich-text/rich-views";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { auth } from "@/lib/auth/provider";
import { uploadsEnabled } from "@/lib/env";
import { withNonOutageFallback } from "@/lib/fallback";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNotFound, orNull } from "@/lib/row-access";
import { projectPicker } from "@/modules/projects/project-options";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listProjectOptions } from "@/modules/projects/repository/projects";
import { DailyActivitySheet } from "@/modules/daily-activities/components/daily-activity-sheet";
import { DailyActivitiesView } from "@/modules/daily-activities/components/daily-activities-view";
import { activityColumns } from "@/modules/daily-activities/repository/columns";
import {
  getDailyActivityById,
  listDailyActivities,
  listDailyActivityLinkOptions,
  type DailyActivityListFilters,
} from "@/modules/daily-activities/repository/daily-activities";
import { listAttachments } from "@/modules/file-storage/repository/attachments";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import {
  DAILY_ACTIVITY_LISTS,
  DAILY_ACTIVITY_SORT,
} from "@/modules/daily-activities/schemas/daily-activity";
import { buildNewEntityHref, guardProjectScope } from "@/lib/project-page-helpers";
import { parseProjectId } from "../project-id";

export const metadata: Metadata = {
  title: `${messages.dailyActivities.title} — ${messages.app.name}`,
};

/**
 * Daily Activities list (project-scoped section under
 * /projects/[id]/daily-activities, ADR-0018); DataView + search + status/type
 * filters; detail/edit in the URL-synced Sheet (?id=<n> | ?id=new, ADR-0010).
 * Default sort: RequestDate desc (most recent first).
 */
export default async function DailyActivitiesPage({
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
  const listParams = parseListParams(raw, DAILY_ACTIVITY_SORT);
  const effectiveParams = listParams;

  const isNew = flat.id === "new";
  const parsedSelected = !isNew && flat.id ? Number(flat.id) : null;
  const validSelectedId =
    parsedSelected !== null && Number.isInteger(parsedSelected) && parsedSelected > 0
      ? parsedSelected
      : null;

  const filters: DailyActivityListFilters = {
    activityStatusId: flat.statusId ? Number(flat.statusId) : null,
    taskType: flat.taskType ?? null,
  };

  const [
    rows,
    preference,
    lookup,
    selectedRaw,
    allows,
    projectOptions,
    projectless,
    labels,
    addedColumns,
    prefetchedAttachments,
    linkOptions,
  ] = await Promise.all([
    orNotFound(
      listForView(effectiveParams, (p, size) =>
        listDailyActivities(p, session.userId, projectId, size, filters),
      ),
    ),
    withNonOutageFallback(
      getListPreference(session.userId, "daily-activities"),
      "projectDailyActivities.listPref",
      null,
    ),
    loadLookupLists(DAILY_ACTIVITY_LISTS, session),
    validSelectedId ? orNull(getDailyActivityById(validSelectedId, session.userId)) : null,
    getProjectPermissions(projectId, session.userId),
    // The Project column: where an activity can move or be added (shared with the layout).
    listProjectOptions(session.userId),
    getProjectPermissions(null, session.userId),
    orNotFound(activityColumns.listLabels(projectId, session.userId)),
    orNotFound(activityColumns.listColumns(projectId, session.userId)),
    validSelectedId
      ? orNull(listAttachments("daily-activity", validSelectedId, session.userId))
      : null,
    // Only an open sheet needs them; without them the sheet keeps each saved link as it is.
    validSelectedId || isNew
      ? withNonOutageFallback(
          listDailyActivityLinkOptions(projectId, session.userId),
          "projectDailyActivities.linkOptions",
          null,
        )
      : null,
  ]);
  if (!allows("daily-activities:read")) notFound();

  // A deep link to an activity from another project is treated as not found.
  const selected = guardProjectScope(selectedRaw, projectId);
  const attachments = selected ? prefetchedAttachments : null;

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("daily-activities:create");
  const canEdit = allows("daily-activities:update");
  const canDelete = allows("daily-activities:delete");
  const canCreateTodo = allows("todo-items:create");
  const filtersActive = Boolean(effectiveParams.q || flat.statusId || flat.taskType);

  const newActivityLink = (
    <Link
      href={buildNewEntityHref(`/projects/${projectId}/daily-activities`, flat)}
      data-testid="new-daily-activity"
      className="inline-flex min-h-10 items-center rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-raised"
    >
      {messages.dailyActivities.newActivity}
    </Link>
  );

  return (
    <>
      <PageHeader
        title={messages.dailyActivities.title}
        action={canCreate ? newActivityLink : undefined}
      />
      <LookupListsScope {...lookup}>
        <div className="mt-3 flex flex-col flex-1">
          <DailyActivitiesView
            rows={withRichViews(rows, ["Comments"])}
            totalCount={totalCount}
            page={effectiveParams.page}
            initialView={initialViewOf(effectiveParams.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            projects={projectPicker(
              projectOptions,
              "daily-activities:create",
              projectless("daily-activities:create"),
              projectId,
            )}
            canCreate={canCreate}
            columnSpace={{ projectId }}
            labels={labels}
            addedColumns={addedColumns}
            canManageColumns={{ create: canCreate, update: canEdit, delete: canDelete }}
            newActivityAction={canCreate ? newActivityLink : undefined}
          />
        </div>
        <DailyActivitySheet
          activity={selected}
          attachments={attachments}
          uploadsEnabled={uploadsEnabled()}
          isNew={isNew && canCreate}
          projectId={projectId}
          canEdit={isNew ? canCreate : canEdit}
          canDelete={canDelete}
          canCreateTodo={canCreateTodo}
          inProject
          linkOptions={linkOptions ?? undefined}
        />
      </LookupListsScope>
    </>
  );
}
