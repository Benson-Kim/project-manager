import type { ReactNode } from "react";
import { RichTextView } from "@/components/ui/rich-text/rich-text-view";
import type { NoteTabRow } from "../../schemas/note";
import { parsePageLayout } from "../../schemas/page-layout";

/**
 * Every saved block's words, rendered on the server (ADR-0025, ADR-0084): the sanitiser is
 * server-only, so a page a person may read but not edit — and the print preview — is handed
 * ready-made nodes rather than HTML to render in the browser. Keyed by page, then by block, since
 * a block id is only unique within its own page.
 */
export type BlockViews = Record<string, ReactNode>;
export type PageBlockViews = Record<number, BlockViews>;

export function blockViews(pages: readonly NoteTabRow[]): PageBlockViews {
  const byPage: PageBlockViews = {};
  for (const page of pages) {
    const views: BlockViews = {};
    for (const block of parsePageLayout(page.LayoutJson, page.Content).blocks) {
      if (block.type === "flow") views[block.id] = <RichTextView html={block.html} />;
    }
    byPage[page.NoteTabId] = views;
  }
  return byPage;
}
