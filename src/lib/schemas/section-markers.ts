import { z } from "zod";

export const sectionContentSchema = z.object({
  key: z.string(),
  hasContent: z.boolean(),
  stamp: z.number().int().nonnegative(),
});

export const sectionContentListSchema = z.array(sectionContentSchema);

export type SectionContent = z.infer<typeof sectionContentSchema>;

export const sectionMarkersSettingInput = z.object({ show: z.boolean() });
