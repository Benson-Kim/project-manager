import { cache } from "react";
import { z } from "zod";
import { execProc } from "../db";

const rowSchema = z.object({
  TodoItemId: z.number().int(),
  TodoItem: z.string().nullable(),
  DueDate: z.coerce.date().nullish(),
  AlertDay: z.coerce.date().nullish(),
  AlertType: z.string(),
});

export interface UpcomingAlert {
  id: number;
  title: string | null;
  dueDate: Date | null;
  alertDay: Date | null;
  alertType: string;
}

/**
 * What the header bell lists for one user, via usp_Todo_GetUpcomingAlerts: the
 * alerts they have set and not yet dealt with — wherever they were set from —
 * and their own to-dos that are overdue or due soon. The proc returns one row
 * per alert, so keep the first (earliest) row of each to-do item.
 */
const loadUpcomingAlertsCached = cache(
  async (actorUserId: number, localNowMs: number | null): Promise<UpcomingAlert[]> => {
    const rows = await execProc("usp_Todo_GetUpcomingAlerts", {
      ActorUserId: actorUserId,
      ...(localNowMs !== null ? { LocalNow: new Date(localNowMs) } : {}),
    });
    const seen = new Set<number>();
    const alerts: UpcomingAlert[] = [];
    for (const raw of rows) {
      const row = rowSchema.parse(raw);
      if (seen.has(row.TodoItemId)) continue;
      seen.add(row.TodoItemId);
      alerts.push({
        id: row.TodoItemId,
        title: row.TodoItem,
        dueDate: row.DueDate ?? null,
        alertDay: row.AlertDay ?? null,
        alertType: row.AlertType,
      });
    }
    return alerts;
  },
);

export async function getUpcomingAlerts(
  actorUserId: number,
  localNow?: Date | null,
): Promise<UpcomingAlert[]> {
  return loadUpcomingAlertsCached(actorUserId, localNow ? localNow.getTime() : null);
}
