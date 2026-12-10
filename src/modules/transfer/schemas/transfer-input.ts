import { z } from "zod";
import { MAX_FILE_BYTES } from "../envelope";

/**
 * What the save and bring-in actions take, in one place so every module asks for the same thing.
 * A file crosses as text, which is what a saved copy already is, so nothing has to agree on a
 * binary encoding.
 */
const projectId = z.coerce.number().int().positive();

export const transferExportInput = z.object({ projectId });

export const transferImportInput = z.object({
  projectId,
  contents: z.string().max(MAX_FILE_BYTES),
});

export type TransferImportInput = z.output<typeof transferImportInput>;
