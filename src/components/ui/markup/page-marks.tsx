import { drawingSvg, drawingWords } from "@/lib/markup/drawing";
import { PAGE_COLUMN, PAGE_SURFACE } from "@/lib/markup/page-marks";
import type { MarkupShape } from "@/lib/markup/schema";
import { markup as T } from "@/lib/messages/diagrams";
import { SvgTree } from "./svg-tree";

/**
 * A page's shapes and pictures where they sit among its words (ADR-0095), for a reader and on
 * paper. It goes in the box that holds the writing, which must be positioned.
 */
export function PageMarks({ marks }: { marks: readonly MarkupShape[] }) {
  if (marks.length === 0) return null;
  return (
    <div
      data-testid="page-marks"
      className="pointer-events-none absolute top-0 left-0 z-10 [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
      style={{ width: `${(PAGE_SURFACE.width / PAGE_COLUMN) * 100}%` }}
    >
      <SvgTree
        node={drawingSvg(marks, PAGE_SURFACE, T.drawing.label(drawingWords(marks)), "visible")}
      />
    </div>
  );
}
