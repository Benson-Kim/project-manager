"use client";

import { ListFilter } from "@/components/ui/data-view/list-filter";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Toolbar } from "@/components/ui/toolbar";
import { keyDeliverables as keyDeliverablesMessages } from "@/lib/messages/wbs";
import { PackageRequirementsButton } from "@/components/boards/package-requirements";

/**
 * Deliverables toolbar: search over the requirement text plus status and
 * priority filters, forwarded 1:1 to usp_KeyDeliverable_List .
 * Search uses the shared SearchInput which debounces on change and flushes
 * immediately on blur — covering both "type and wait" and "type then submit".
 */
export function DeliverablesToolbar({
  projectId,
  canPackage,
  children,
}: {
  projectId: number;
  canPackage: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Toolbar>
      <SearchInput testId="deliverables-search" />
      <ListFilter
        list="key-deliverable.status"
        param="status"
        label={keyDeliverablesMessages.status}
        allLabel={keyDeliverablesMessages.allStatuses}
        testId="filter-status"
      />
      <ListFilter
        list="key-deliverable.priority"
        param="priority"
        label={keyDeliverablesMessages.priority}
        allLabel={keyDeliverablesMessages.allPriorities}
        testId="filter-priority"
      />
      {canPackage ? <PackageRequirementsButton projectId={projectId} /> : null}
      {children}
    </Toolbar>
  );
}
