"use server";

import { action } from "@/lib/action";
import {
  createPageTemplate,
  deletePageTemplate,
  setStarterHidden,
  updatePageTemplate,
} from "../repository/page-templates";
import {
  createPageTemplateSchema,
  pageTemplateRefSchema,
  setStarterHiddenSchema,
  updatePageTemplateSchema,
} from "../schemas/page-template";

/**
 * Page templates (ADR-0093). Each input is parsed and its body sanitised before any proc runs, and
 * each action needs the same permission as editing a page. The procs check the project level and
 * who owns a template.
 */

export const createPageTemplateAction = action({
  name: "notes.create-page-template",
  schema: createPageTemplateSchema,
  permission: "notes:update",
  handler: (input, ctx) => createPageTemplate(input, ctx.session.userId),
});

export const updatePageTemplateAction = action({
  name: "notes.update-page-template",
  schema: updatePageTemplateSchema,
  permission: "notes:update",
  handler: (input, ctx) => updatePageTemplate(input, ctx.session.userId),
});

export const deletePageTemplateAction = action({
  name: "notes.delete-page-template",
  schema: pageTemplateRefSchema,
  permission: "notes:update",
  handler: async (input, ctx) => {
    await deletePageTemplate(input, ctx.session.userId);
    return { deleted: true as const };
  },
});

export const setStarterHiddenAction = action({
  name: "notes.set-starter-hidden",
  schema: setStarterHiddenSchema,
  permission: "notes:update",
  handler: async (input, ctx) => ({
    hiddenStarters: await setStarterHidden(input, ctx.session.userId),
  }),
});
