import { execProc } from "@/lib/db";
import {
  permissionTemplateRowSchema,
  toPermissionTemplate,
  type PermissionTemplate,
} from "../schemas/permission-template";

/** Lists built-in and custom PMO role presets ordered by SortOrder, Name. */
export async function listPermissionTemplates(actorUserId: number): Promise<PermissionTemplate[]> {
  const rows = await execProc("usp_PermissionTemplate_List", {
    ActorUserId: actorUserId,
  });
  return rows.map((row) => toPermissionTemplate(permissionTemplateRowSchema.parse(row)));
}
