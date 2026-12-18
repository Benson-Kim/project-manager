import { z } from "zod";
import { execProc } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { fetchAllOptionPages } from "@/lib/paginated-options";
import { stakeholderOption } from "../names";

const optionRowSchema = z.object({
  StakeholderId: z.number().int(),
  FirstName: z.string(),
  LastName: z.string().nullable(),
  TotalCount: z.number().int().optional(),
});

type OptionRow = z.infer<typeof optionRowSchema>;

/** usp_Stakeholder_List returns at most 100 rows a page. */
const PAGE_SIZE = 100;
const MAX_PAGES = 50;

export interface StakeholderOption {
  stakeholderId: number;
  name: string;
}

/**
 * The stakeholder picker's source (ADR-0001: other modules may use it): the
 * project's stakeholders by name via usp_Stakeholder_List, which checks the
 * actor's access to the project, read page by page so none is left out.
 * Key deliverables' Assigned-to uses it.
 */
export async function listStakeholderOptions(
  projectId: number,
  actorUserId: number,
): Promise<StakeholderOption[]> {
  const rows = await fetchAllOptionPages<OptionRow>({
    pageSize: PAGE_SIZE,
    maxPages: MAX_PAGES,
    getTotalCount: (batch) => batch[0]?.TotalCount,
    fetchPage: async (page) => {
      const raw = await execProc("usp_Stakeholder_List", {
        ActorUserId: actorUserId,
        ProjectId: projectId,
        Search: null,
        SortBy: "LastName",
        SortDir: "asc",
        Page: page,
        PageSize: PAGE_SIZE,
      });
      return raw.map((r) => optionRowSchema.parse(r));
    },
  });
  return rows.map(stakeholderOption);
}

/**
 * The stakeholder picker on another section's page (decisions, checklists,
 * deliverables, governance). When Stakeholders is hidden from the actor the
 * list proc refuses with FORBIDDEN_ROW; the picker is then empty rather than
 * failing the whole page. A project the actor cannot open still fails the
 * page's own list, which shows not-found.
 */
export async function listStakeholderPickerOptions(
  projectId: number,
  actorUserId: number,
): Promise<StakeholderOption[]> {
  try {
    return await listStakeholderOptions(projectId, actorUserId);
  } catch (err) {
    if (err instanceof AppError && err.code === "FORBIDDEN_ROW") return [];
    throw err;
  }
}
