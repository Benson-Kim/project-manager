"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { ProjectFilter } from "@/components/ui/data-view/project-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Toolbar } from "@/components/ui/toolbar";
import { list } from "@/lib/messages/common";
import { dailyActivities } from "@/lib/messages/projects";

/**
 * Daily Activities toolbar: search + project filter (cross-project page only)
 * + status filter + task-type filter + view toggle (passed as children by
 * DataView's renderToolbar). The filters offer the managed lists (ADR-0022);
 * the status filter carries the option id. On a project page the route scopes it.
 */
export function DailyActivitiesToolbar({
  projectFilterOptions,
  sortNote,
  children,
}: {
  /** The projects of the cross-project page's filter; omitted on a project page. */
  projectFilterOptions?: readonly { id: number; name: string }[];
  /** How the list is ordered now, so a new entry is easy to find. */
  sortNote?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <Toolbar>
      <SearchInput testId="daily-activities-search" placeholder={list.search} />
      {projectFilterOptions ? <ProjectFilter options={projectFilterOptions} /> : null}
      <ListFilter
        list="daily-activity.status"
        param="statusId"
        label={dailyActivities.activityStatus}
        allLabel={dailyActivities.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="daily-activity.task-type"
        param="taskType"
        label={dailyActivities.taskType}
        allLabel={dailyActivities.allTaskTypes}
        testId="filter-task-type"
      />
      {sortNote ? (
        <p className="text-xs text-ink-muted" data-testid="daily-activities-sort-note">
          {sortNote}
        </p>
      ) : null}
      {/* View toggle — injected by DataView via renderToolbar */}
      {children}
    </Toolbar>
  );
}
