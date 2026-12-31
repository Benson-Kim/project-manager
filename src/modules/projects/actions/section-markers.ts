"use server";

import { action } from "@/lib/action";
import { setShowSectionMarkers } from "@/lib/repositories/user-preference";
import { sectionMarkersSettingInput } from "@/lib/schemas/section-markers";

/**
 * The signed-in user's own switch for the project menu markers. Like the other user preferences it
 * writes only their row and is not audited.
 */
export const setSectionMarkersAction = action({
  name: "projects.setSectionMarkers",
  schema: sectionMarkersSettingInput,
  permission: "projects:read",
  licence: "read",
  handler: async (input, ctx) => {
    await setShowSectionMarkers(ctx.session.userId, input.show);
    return { show: input.show };
  },
});
