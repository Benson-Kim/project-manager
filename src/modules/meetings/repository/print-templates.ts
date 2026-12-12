import { z } from "zod";
import { execProc } from "@/lib/db";
import { layoutJson } from "../schemas/print-layout";
import {
  printTemplateRowSchema,
  savedPrintLayoutSchema,
  savedPrintTemplateSchema,
  type CreatePrintTemplateValues,
  type PrintTemplateRef,
  type PrintTemplateRow,
  type SavedPrintLayout,
  type SavedPrintTemplate,
  type SetPrintLayoutValues,
  type UpdatePrintTemplateValues,
} from "../schemas/print-template";

/**
 * Minutes print templates and a meeting's own layout: stored procedures only, every parameter
 * named here, every row parsed. The procs check who may read or write which template; the layout
 * JSON is validated again on its way in, so nothing the schema refuses reaches them.
 */

/** The actor's personal templates and the shared ones of one project it can read. */
export async function listPrintTemplates(
  actorUserId: number,
  projectId: number,
): Promise<PrintTemplateRow[]> {
  const rows = await execProc("usp_MinutesPrintTemplate_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return z.array(printTemplateRowSchema).parse(rows);
}

export async function createPrintTemplate(
  input: CreatePrintTemplateValues,
  actorUserId: number,
): Promise<SavedPrintTemplate> {
  const rows = await execProc("usp_MinutesPrintTemplate_Create", {
    ActorUserId: actorUserId,
    Name: input.name,
    ProjectId: input.projectId,
    LayoutJson: layoutJson(input.layout),
  });
  return savedPrintTemplateSchema.parse(rows[0]);
}

export async function updatePrintTemplate(
  input: UpdatePrintTemplateValues,
  actorUserId: number,
): Promise<SavedPrintTemplate> {
  const rows = await execProc("usp_MinutesPrintTemplate_Update", {
    ActorUserId: actorUserId,
    MinutesPrintTemplateId: input.minutesPrintTemplateId,
    Name: input.name,
    LayoutJson: layoutJson(input.layout),
    RowVer: input.rowVer,
  });
  return savedPrintTemplateSchema.parse(
    rows[0] ?? { MinutesPrintTemplateId: input.minutesPrintTemplateId },
  );
}

export async function deletePrintTemplate(
  input: PrintTemplateRef,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_MinutesPrintTemplate_Delete", {
    ActorUserId: actorUserId,
    MinutesPrintTemplateId: input.minutesPrintTemplateId,
    RowVer: input.rowVer,
  });
}

export async function setDefaultPrintTemplate(
  input: PrintTemplateRef,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_MinutesPrintTemplate_SetDefault", {
    ActorUserId: actorUserId,
    MinutesPrintTemplateId: input.minutesPrintTemplateId,
    RowVer: input.rowVer,
  });
}

export async function setMeetingPrintLayout(
  input: SetPrintLayoutValues,
  actorUserId: number,
): Promise<SavedPrintLayout> {
  const rows = await execProc("usp_Meeting_SetPrintLayout", {
    ActorUserId: actorUserId,
    MeetingId: input.meetingId,
    LayoutJson: input.layout ? layoutJson(input.layout) : null,
    RowVer: input.rowVer,
  });
  return savedPrintLayoutSchema.parse(rows[0] ?? {});
}
