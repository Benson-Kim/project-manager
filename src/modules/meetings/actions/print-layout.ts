"use server";

import { action } from "@/lib/action";
import {
  createPrintTemplate,
  deletePrintTemplate,
  setDefaultPrintTemplate,
  setMeetingPrintLayout,
  updatePrintTemplate,
} from "../repository/print-templates";
import {
  createPrintTemplateSchema,
  printTemplateRefSchema,
  setPrintLayoutSchema,
  updatePrintTemplateSchema,
} from "../schemas/print-template";

/**
 * How the minutes print: a meeting's own layout and the saved templates. Each input is parsed
 * against the layout schema before any proc runs, and each action needs the same permission as
 * editing the minutes. The procs check the project level and who owns a template.
 */

export const setMeetingPrintLayoutAction = action({
  name: "meetings.set-print-layout",
  schema: setPrintLayoutSchema,
  permission: "meetings:update",
  handler: (input, ctx) => setMeetingPrintLayout(input, ctx.session.userId),
});

export const createPrintTemplateAction = action({
  name: "meetings.create-print-template",
  schema: createPrintTemplateSchema,
  permission: "meetings:update",
  handler: (input, ctx) => createPrintTemplate(input, ctx.session.userId),
});

export const updatePrintTemplateAction = action({
  name: "meetings.update-print-template",
  schema: updatePrintTemplateSchema,
  permission: "meetings:update",
  handler: (input, ctx) => updatePrintTemplate(input, ctx.session.userId),
});

export const deletePrintTemplateAction = action({
  name: "meetings.delete-print-template",
  schema: printTemplateRefSchema,
  permission: "meetings:update",
  handler: async (input, ctx) => {
    await deletePrintTemplate(input, ctx.session.userId);
    return { deleted: true as const };
  },
});

export const setDefaultPrintTemplateAction = action({
  name: "meetings.set-default-print-template",
  schema: printTemplateRefSchema,
  permission: "meetings:update",
  handler: async (input, ctx) => {
    await setDefaultPrintTemplate(input, ctx.session.userId);
    return { saved: true as const };
  },
});
