"use client";

import { SearchInput } from "@/components/ui/data-view/search-input";
import { ListFilter } from "@/components/ui/data-view/list-filter";
import { Toolbar } from "@/components/ui/toolbar";
import { stakeholders as stakeholdersMessages } from "@/lib/messages/projects";

/**
 * Stakeholders toolbar: debounced search and engagement-level filter, then the view switch and ⋮
 * (passed as children by DataView's renderToolbar). Project scope comes from the route.
 */
export function StakeholdersToolbar({ children }: { children?: React.ReactNode }) {
  return (
    <Toolbar>
      <SearchInput testId="stakeholders-search" />
      <ListFilter
        list="stakeholder.engagement-level"
        param="engagement"
        label={stakeholdersMessages.engagementLevel}
        allLabel={stakeholdersMessages.allEngagementLevels}
        testId="filter-engagement"
      />
      {children}
    </Toolbar>
  );
}
