"use server";

import { action } from "@/lib/action";
import { saveLookupListInput } from "@/lib/lookup-lists";
import { saveLookupList } from "../repository/lookup-lists";

/**
 * Save one dropdown list from the datasheet's "Edit dropdown list" dialog
 * (ADR-0022/0023). The lists are shared by every project, so dbo.usp_LookupList_Set
 * lets through only Admins and Managers of a live project (dbo.ufn_LookupList_CanEdit).
 * No revalidate targets: the dialog updates the open page's options from the
 * returned list at once and refreshes the route so renamed record values show.
 */
export const saveLookupListAction = action({
  name: "lookup-lists.save",
  schema: saveLookupListInput,
  permission: "lookup-lists:update",
  handler: (input, ctx) => saveLookupList(input, ctx.session.userId),
});
