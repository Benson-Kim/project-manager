import { AddDeliverableRight } from "@/components/ui/form/add-rights";
import { withRichViews } from "@/components/ui/rich-text/rich-views";
import type { Metadata } from "next";
import { auth } from "@/lib/auth/provider";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { uploadsEnabled } from "@/lib/env";
import { withNonOutageFallback } from "@/lib/fallback";
import { flattenSearchParams, parseListParams, initialViewOf } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { messages } from "@/lib/messages";
import { getListPreference } from "@/lib/repositories/view-preference";
import { orNull } from "@/lib/row-access";
import { loadProjectColumns } from "@/lib/custom-columns/project-columns";
import { DailyActivitiesView } from "@/modules/daily-activities/components/daily-activities-view";
import { activityColumns } from "@/modules/daily-activities/repository/columns";
import { DailyActivitySheet } from "@/modules/daily-activities/components/daily-activity-sheet";
import {
  getDailyActivityById,
  listDailyActivities,
  type DailyActivityListFilters,
} from "@/modules/daily-activities/repository/daily-activities";
import { listAttachments } from "@/modules/file-storage/repository/attachments";
import { LookupListsScope } from "@/modules/lookup-lists/components/lookup-lists-scope";
import { loadLookupLists } from "@/modules/lookup-lists/queries/load-lookup-lists";
import {
  DAILY_ACTIVITY_LISTS,
  DAILY_ACTIVITY_SORT,
} from "@/modules/daily-activities/schemas/daily-activity";
import {
  canAddWith,
  filteredProjectId,
  filteredSpace,
  parseProjectFilter,
  projectPicker,
} from "@/modules/projects/project-options";
import { getProjectPermissions } from "@/modules/projects/repository/project-access";
import { listProjectOptions } from "@/modules/projects/repository/projects";

export const metadata: Metadata = {
  title: `${messages.dailyActivities.title} — ${messages.app.name}`,
};

/**
 * Global daily activities page (top-level nav, /daily-activities): cross-project
 * view of all activities for the current user. Daily activities may be
 * project-unscoped (ProjectId nullable via migration 014), so creation is
 * allowed here via ?id=new when the user has daily-activities:create permission.
 * Filter params (@ActivityStatusId, @TaskType) forwarded server-side per module
 * gap closure (#19); `?project=<id>|none` narrows to one project or to the
 * project-less ones, and the datasheet's Project column moves activities.
 */
export default async function GlobalDailyActivitiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const raw = await searchParams;
  const flat = flattenSearchParams(raw);
  const listParams = parseListParams(raw, DAILY_ACTIVITY_SORT);
  const effectiveParams = listParams;

  const isNew = flat.id === "new";
  const validSelectedId = flat.id && !isNew ? parsePositiveInt32(flat.id) : null;

  const hasProjectFilter = Boolean(flat.project?.trim());
  const baseFilters: DailyActivityListFilters = {
    activityStatusId: flat.statusId ? parsePositiveInt32(flat.statusId) : null,
    taskType: flat.taskType ?? null,
  };

  const [
    projectOptions,
    preference,
    lookup,
    projectless,
    selected,
    prefetchedAttachments,
    prefetchedRows,
    prefetchedColumns,
  ] = await Promise.all([
    listProjectOptions(session.userId),
    withNonOutageFallback(
      getListPreference(session.userId, "daily-activities"),
      "dailyActivities.listPref",
      null,
    ),
    loadLookupLists(DAILY_ACTIVITY_LISTS, session),
    // The new-entry row adds project-less activities (the shared space, ADR-0021).
    getProjectPermissions(null, session.userId),
    validSelectedId !== null ? orNull(getDailyActivityById(validSelectedId, session.userId)) : null,
    validSelectedId !== null
      ? orNull(listAttachments("daily-activity", validSelectedId, session.userId))
      : null,
    !hasProjectFilter
      ? listForView(effectiveParams, (p, size) =>
          listDailyActivities(p, session.userId, null, size, baseFilters),
        )
      : Promise.resolve(null),
    !hasProjectFilter
      ? loadProjectColumns(
          null,
          {
            columns: activityColumns,
            permissions: getProjectPermissions,
            rights: {
              create: "daily-activities:create",
              update: "daily-activities:update",
              delete: "daily-activities:delete",
            },
          },
          session.userId,
        )
      : Promise.resolve(null),
  ]);

  const projectFilter = parseProjectFilter(flat.project, projectOptions);
  const filters: DailyActivityListFilters = {
    ...baseFilters,
    withoutProject: projectFilter.kind === "none",
  };
  const targetProjectId = filteredProjectId(projectFilter);

  const [rows, columns, allows] = await Promise.all([
    prefetchedRows ??
      listForView(effectiveParams, (p, size) =>
        listDailyActivities(p, session.userId, targetProjectId, size, filters),
      ),
    prefetchedColumns ??
      loadProjectColumns(
        filteredSpace(projectFilter),
        {
          columns: activityColumns,
          permissions: getProjectPermissions,
          rights: {
            create: "daily-activities:create",
            update: "daily-activities:update",
            delete: "daily-activities:delete",
          },
        },
        session.userId,
      ),
    selected && selected.ProjectId !== null
      ? getProjectPermissions(selected.ProjectId, session.userId)
      : Promise.resolve(projectless),
  ]);
  const attachments = selected ? prefetchedAttachments : null;

  const totalCount = rows[0]?.TotalCount ?? 0;
  const canCreate = allows("daily-activities:create");
  const canEdit = allows("daily-activities:update");
  const canDelete = allows("daily-activities:delete");
  const filtersActive = Boolean(
    effectiveParams.q || flat.statusId || flat.taskType || projectFilter.kind !== "all",
  );
  const projects = projectPicker(
    projectOptions,
    "daily-activities:create",
    projectless("daily-activities:create"),
    filteredProjectId(projectFilter),
  );

  return (
    <>
      {/* The top bar shows the title; the page still needs its heading for assistive tech. */}
      <h1 className="sr-only">{messages.dailyActivities.title}</h1>
      <LookupListsScope {...lookup}>
        <div className="mt-3 flex flex-col flex-1">
          <DailyActivitiesView
            rows={withRichViews(rows, ["Comments"])}
            totalCount={totalCount}
            page={effectiveParams.page}
            initialView={initialViewOf(effectiveParams.view, preference?.viewMode)}
            layout={preference?.layout}
            filtersActive={filtersActive}
            projects={projects}
            projectFilterOptions={projectOptions}
            canCreate={canAddWith(projects)}
            {...(columns ?? {})}
          />
        </div>
        {/* Sheet: create (project-unscoped, projectId=null) or edit/view */}
        <AddDeliverableRight
          projectId={selected?.ProjectId ?? null}
          allowed={allows("key-deliverables:create")}
        >
          <DailyActivitySheet
            activity={selected}
            attachments={attachments}
            uploadsEnabled={uploadsEnabled()}
            isNew={isNew && canCreate}
            projectId={selected?.ProjectId ?? null}
            canEdit={isNew ? canCreate : canEdit}
            canDelete={canDelete}
            canCreateTodo={allows("todo-items:create")}
          />
        </AddDeliverableRight>
      </LookupListsScope>
    </>
  );
}
