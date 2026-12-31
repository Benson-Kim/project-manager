import { z } from "zod";
import { execProc } from "@/lib/db";
import type { SectionContent } from "@/lib/schemas/section-markers";

const rowSchema = z.object({
  SectionKey: z.string(),
  HasContent: z.coerce.boolean(),
  Stamp: z.coerce.number().int().nonnegative(),
});

/** One row per project section this person may read; hidden items count for nothing. */
export async function listSectionContent(
  projectId: number,
  actorUserId: number,
): Promise<SectionContent[]> {
  const rows = await execProc("usp_Project_SectionMarkers", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return z
    .array(rowSchema)
    .parse(rows)
    .map((row) => ({ key: row.SectionKey, hasContent: row.HasContent, stamp: row.Stamp }));
}
