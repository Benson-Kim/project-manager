import { z } from "zod";
import { execProc, execProcSets } from "@/lib/db";
import { sanitizeRichText } from "@/lib/rich-text/sanitize";
import {
  pageTemplateRowSchema,
  savedPageTemplateSchema,
  withoutPictures,
  type CreatePageTemplateValues,
  type PageTemplateLibraryData,
  type PageTemplateRef,
  type SavedPageTemplate,
  type SetStarterHiddenValues,
  type UpdatePageTemplateValues,
} from "../schemas/page-template";

/**
 * Page templates (ADR-0093): stored procedures only, every parameter named here, every row parsed.
 * The procs decide who may read or write which template. The body is sanitised again here, right
 * before it is written, whatever the caller already did: nothing reaches the table unsanitised.
 */

const hiddenStarterRowSchema = z.object({ StarterKey: z.string() });

/** The body as it is stored: through the server's sanitiser, without pictures. */
function storedHtml(html: string): string {
  return withoutPictures(sanitizeRichText(html));
}

/** The actor's personal templates, the shared ones of `projectId`, and the starters they hid. */
export async function listPageTemplates(
  actorUserId: number,
  projectId: number | null,
): Promise<PageTemplateLibraryData> {
  const [rows = [], hidden = []] = await execProcSets("usp_NotePageTemplate_List", {
    ActorUserId: actorUserId,
    ProjectId: projectId,
  });
  return {
    templates: z.array(pageTemplateRowSchema).parse(rows),
    hiddenStarters: hidden.map((row) => hiddenStarterRowSchema.parse(row).StarterKey),
  };
}

export async function createPageTemplate(
  input: CreatePageTemplateValues,
  actorUserId: number,
): Promise<SavedPageTemplate> {
  const rows = await execProc("usp_NotePageTemplate_Create", {
    ActorUserId: actorUserId,
    Name: input.name,
    Description: input.description,
    Title: input.title,
    FontFamily: input.fontFamily,
    FontSize: input.fontSize,
    Html: storedHtml(input.html),
    ProjectId: input.projectId,
  });
  return savedPageTemplateSchema.parse(rows[0]);
}

export async function updatePageTemplate(
  input: UpdatePageTemplateValues,
  actorUserId: number,
): Promise<SavedPageTemplate> {
  const rows = await execProc("usp_NotePageTemplate_Update", {
    ActorUserId: actorUserId,
    NotePageTemplateId: input.notePageTemplateId,
    Name: input.name,
    Description: input.description,
    Title: input.title,
    FontFamily: input.fontFamily,
    FontSize: input.fontSize,
    Html: storedHtml(input.html),
    RowVer: input.rowVer,
  });
  return savedPageTemplateSchema.parse(rows[0] ?? { NotePageTemplateId: input.notePageTemplateId });
}

export async function deletePageTemplate(
  input: PageTemplateRef,
  actorUserId: number,
): Promise<void> {
  await execProc("usp_NotePageTemplate_Delete", {
    ActorUserId: actorUserId,
    NotePageTemplateId: input.notePageTemplateId,
    RowVer: input.rowVer,
  });
}

/** Hides a starter from the actor's own menu, or shows it again; answers the keys now hidden. */
export async function setStarterHidden(
  input: SetStarterHiddenValues,
  actorUserId: number,
): Promise<string[]> {
  const rows = await execProc("usp_NotePageTemplate_SetStarterHidden", {
    ActorUserId: actorUserId,
    StarterKey: input.starterKey,
    Hidden: input.hidden,
  });
  return rows.map((row) => hiddenStarterRowSchema.parse(row).StarterKey);
}
