import { toCsv } from "@/lib/csv";
import { failedDownload, refuseBusyDownload } from "@/lib/download-refusal";
import { flattenSearchParams, parseListParams } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { fileReply } from "@/lib/http-replies";
import { takeUserSlot } from "@/lib/rate-limit";
import { todoCsvRows } from "./export";
import { listTodoItems, type TodoListFilters } from "./repository/todo-items";
import { TODO_ITEM_SORT } from "./schemas/todo-item";

/**
 * The to-do list as CSV: the rows the list's URL would show (search, order, filters), every page
 * of them up to the print limit (2,000). The list proc applies the to-do access rule. Shares the
 * per-person export window (429).
 */
export async function todoCsvResponse({
  userId,
  request,
  projectId,
  filters,
  fileName,
}: {
  userId: number;
  request: Request;
  projectId: number | null;
  filters: Omit<TodoListFilters, "status" | "priority" | "projectOrActivity">;
  fileName: string;
}): Promise<Response> {
  const slot = takeUserSlot("exports", userId);
  if (!slot.allowed) return refuseBusyDownload(request, slot);
  const url = new URL(request.url);
  const raw = Object.fromEntries(url.searchParams);
  const flat = flattenSearchParams(raw);
  const params = parseListParams({ ...raw, view: undefined }, TODO_ITEM_SORT);
  try {
    const rows = await listForView({ ...params, page: 1, print: "all" }, (p, size) =>
      listTodoItems(p, userId, projectId, size, {
        ...filters,
        status: flat.status ?? null,
        priority: flat.priority ?? null,
        projectOrActivity: flat.projectOrActivity ?? null,
      }),
    );
    const total = rows[0]?.TotalCount ?? rows.length;
    return fileReply(toCsv(todoCsvRows(rows)), {
      contentType: "text/csv; charset=utf-8",
      disposition: `attachment; filename="${fileName}"`,
      headers:
        total > rows.length
          ? { "X-Export-Truncated": "true", "X-Export-Total-Count": String(total) }
          : undefined,
    });
  } catch (err) {
    return failedDownload(request, "todos.csv", err);
  }
}
