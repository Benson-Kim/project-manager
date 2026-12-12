import { toCsv } from "@/lib/csv";
import { flattenSearchParams, parseListParams } from "@/lib/list-params";
import { listForView } from "@/lib/list-print";
import { takeUserSlot } from "@/lib/rate-limit";
import { isRowUnavailable } from "@/lib/row-access";
import { todoCsvRows } from "./export";
import { listTodoItems, type TodoListFilters } from "./repository/todo-items";
import { TODO_ITEM_SORT } from "./schemas/todo-item";

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: code, headers: { "Cache-Control": "no-store", ...headers } });
}

/**
 * The to-do list as CSV: the rows the list's URL would show (search, order, filters), every page
 * of them up to the print limit (2,000). The list proc applies the to-do access rule. Shares the
 * per-person export window (429).
 */
export async function todoCsvResponse({
  userId,
  url,
  projectId,
  filters,
  fileName,
}: {
  userId: number;
  url: URL;
  projectId: number | null;
  filters: Omit<TodoListFilters, "status" | "priority" | "projectOrActivity">;
  fileName: string;
}): Promise<Response> {
  const slot = takeUserSlot("exports", userId);
  if (!slot.allowed) return status(429, { "Retry-After": String(slot.retryAfterSeconds) });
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
    return new Response(toCsv(todoCsvRows(rows)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (isRowUnavailable(err)) return status(404);
    throw err;
  }
}
