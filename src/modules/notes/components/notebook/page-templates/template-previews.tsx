import { RichTextView } from "@/components/ui/rich-text/rich-text-view";
import { fillTemplate, type PagePlaceholderContext } from "../../../notebook/placeholders";
import {
  libraryEntries,
  type TemplateGroup,
  type TemplatePreviews,
} from "../../../notebook/template-library";

/**
 * A small picture of each template as it would land on this page, rendered on the server: the
 * sanitiser is server-only, so the browser is handed finished nodes, never template HTML to
 * render.
 */
export function templatePreviews(
  library: readonly TemplateGroup[],
  context: PagePlaceholderContext,
): TemplatePreviews {
  const previews: TemplatePreviews = {};
  for (const { key, template } of libraryEntries(library)) {
    previews[key] = <RichTextView html={fillTemplate(template, context).html} />;
  }
  return previews;
}
