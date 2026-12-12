import { previewText, type RichCellView } from "@/components/ui/data-view/datasheet";
import type { RichRenderer } from "./minutes-document";

/** The minutes' stored rich text, each piece already rendered through the sanitiser on the server. */
export interface MinutesRichViews {
  points: Record<number, RichCellView>;
  sections: Record<number, RichCellView>;
  meeting: Partial<Record<"Objective" | "Description" | "Conclusion", RichCellView>>;
}

/**
 * The renderer MinutesDocument uses in the browser: the server's rendering of a piece while it is
 * still the stored text, else the piece as plain text, so nothing is ever rendered as markup here.
 */
export function richFromViews(views: MinutesRichViews): RichRenderer {
  return function renderRich(ref, html, className) {
    const view =
      ref.kind === "point"
        ? views.points[ref.id]
        : ref.kind === "section"
          ? views.sections[ref.id]
          : views.meeting[ref.field];
    const node = view && view.html === html ? view.node : <p>{previewText(html)}</p>;
    return className ? <div className={className}>{node}</div> : node;
  };
}
