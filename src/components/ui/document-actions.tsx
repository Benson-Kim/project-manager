import { downloads as downloadsMessages } from "@/lib/messages/common";
import type { RowAction } from "./row-actions";

const M = downloadsMessages;

/**
 * The forms a document comes in, as actions on its row: a Word file, a PDF and a page to print
 * (ADR-0097). The forms it lacks are left out.
 */
export function documentActions({
  title,
  word,
  pdf,
  print,
  testId,
}: {
  /** The document's title, for a screen reader and the pointer's hint. */
  title: string;
  /** Where the Word file is served from. */
  word?: string;
  pdf?: string;
  /** The printable page. */
  print?: string;
  testId: string;
}): RowAction[] {
  return [
    {
      id: "word",
      label: M.word,
      name: M.wordOf(title),
      href: word,
      download: true,
      hidden: !word,
      testId: `${testId}-word`,
    },
    {
      id: "pdf",
      label: M.pdf,
      name: M.pdfOf(title),
      href: pdf,
      download: true,
      hidden: !pdf,
      testId: `${testId}-pdf`,
    },
    {
      id: "print",
      label: M.print,
      name: M.printOf(title),
      href: print,
      hidden: !print,
      testId: `${testId}-print`,
    },
  ];
}
