"use client";

import { usePathname } from "next/navigation";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { MenuButton, MenuLink } from "@/components/ui/menu";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { PROJECT_OR_ACTIVITY } from "../schemas/todo-item";

/**
 * The to-do list's and board's ⋯ items (TodoViewBar): what a to-do comes from (Project / Daily
 * Activity / none), a filter used less often than status and priority, and the CSV export.
 */
export function TodoTypeMenuItems() {
  const { searchParams, update } = useListUrlState();
  const current = searchParams.get("projectOrActivity") ?? "";
  const pick = (value: string) => update({ projectOrActivity: value || null, page: null });
  return (
    <>
      <MenuButton checked={current === ""} testId="filter-type-all" onClick={() => pick("")}>
        {todoItemsMessages.views.linkAny}
      </MenuButton>
      {PROJECT_OR_ACTIVITY.map((type) => (
        <MenuButton
          key={type}
          checked={current === type}
          testId={`filter-type-${type}`}
          onClick={() => pick(type)}
        >
          {todoItemsMessages.views.linkOption(type)}
        </MenuButton>
      ))}
    </>
  );
}

/** The list as CSV: the same search, filters and order as the page shows. */
export function TodoExportMenuItem() {
  const pathname = usePathname();
  const { searchParams } = useListUrlState();
  const query = new URLSearchParams(searchParams.toString());
  for (const key of ["id", "page", "view", "print", "month", "days"]) query.delete(key);
  const qs = query.toString();
  return (
    <MenuLink href={`${pathname}/export${qs ? `?${qs}` : ""}`} download testId="todo-export-csv">
      {todoItemsMessages.exportCsv}
    </MenuLink>
  );
}
