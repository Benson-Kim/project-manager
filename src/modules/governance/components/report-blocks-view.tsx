import type { ReportPages } from "../exports/pdf-report";
import type { ContentsEntry, DocumentBlock } from "../exports/report-document";

/**
 * The document on screen. It walks the same block list the Word and PDF writers walk, so what a
 * reader sees in the print view is what they get in the file — there is no second description of
 * a report anywhere.
 *
 * Given the PDF's layout it also prints like the PDF: the contents list carries the PDF's page
 * numbers, every block the PDF starts a page with starts one here, and the printed type is set
 * in the PDF's sizes, a little tighter, so a printed page never holds less than the PDF's and the
 * numbers hold on paper too.
 */
export function ReportBlocksView({
  blocks,
  pages,
}: {
  blocks: readonly DocumentBlock[];
  pages?: ReportPages;
}) {
  const starts = new Set(pages?.pageStarts ?? []);
  return (
    <article
      data-paper=""
      data-print-page="report"
      className="flex flex-col gap-3 text-sm print:gap-[4pt] print:font-[Arial,Helvetica,sans-serif] print:text-[9.5pt] print:leading-[1.25]"
    >
      {blocks.map((block, index) => (
        <div key={index} className={starts.has(index) ? "print:break-before-page" : undefined}>
          <Block block={block} pageOf={pages?.pageOf} />
        </div>
      ))}
    </article>
  );
}

const ENTRY_INDENT: Record<ContentsEntry["level"], string> = {
  1: "",
  2: "pl-5 print:pl-[14pt]",
  3: "pl-10 print:pl-[28pt]",
};

function ContentsList({
  block,
  pageOf,
}: {
  block: Extract<DocumentBlock, { kind: "contents" }>;
  pageOf?: Record<string, number>;
}) {
  return (
    <nav aria-label={block.heading}>
      <h2 className="mt-6 mb-3 border-b border-line pb-1.5 text-lg font-semibold print:mt-[14pt] print:mb-[6pt] print:text-[14pt]">
        {block.heading}
      </h2>
      <ol className="flex flex-col">
        {block.entries.map((entry) => {
          const page = pageOf?.[entry.anchor];
          return (
            <li
              key={entry.anchor}
              className={`${ENTRY_INDENT[entry.level]} ${entry.level === 1 ? "mt-2 font-semibold first:mt-0 print:mt-[4pt]" : ""}`}
            >
              <a
                href={`#${entry.anchor}`}
                className="group flex items-baseline gap-2 rounded-sm py-0.5 text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-focus print:py-0 print:text-[10pt]"
              >
                <span className="min-w-0 group-hover:underline">{entry.text}</span>
                <span
                  aria-hidden="true"
                  className="min-w-6 flex-1 translate-y-[-0.2em] border-b-2 border-dotted border-ink-muted/50"
                />
                <span className="w-8 shrink-0 text-right font-normal tabular-nums text-ink-muted print:text-ink">
                  {page ?? ""}
                </span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Block({ block, pageOf }: { block: DocumentBlock; pageOf?: Record<string, number> }) {
  switch (block.kind) {
    case "title":
      return (
        <h1 className="mb-1 text-2xl font-semibold tracking-tight print:mb-0 print:text-[18pt]">
          {block.text}
        </h1>
      );
    case "heading": {
      if (block.level === 1) {
        return (
          <h2
            id={block.anchor}
            className="mt-6 scroll-mt-20 border-b border-line pb-1.5 text-lg font-semibold print:mt-[14pt] print:text-[14pt]"
          >
            {block.text}
          </h2>
        );
      }
      if (block.level === 2) {
        return (
          <h3
            id={block.anchor}
            className="mt-4 scroll-mt-20 text-base font-semibold print:mt-[10pt] print:text-[11.5pt]"
          >
            {block.text}
          </h3>
        );
      }
      return (
        <h4
          id={block.anchor}
          className="mt-2 scroll-mt-20 text-sm font-semibold print:mt-[8pt] print:text-[10pt]"
        >
          {block.text}
        </h4>
      );
    }
    case "contents":
      return <ContentsList block={block} pageOf={pageOf} />;
    case "paragraph":
      return (
        <p
          className={`whitespace-pre-line leading-relaxed print:leading-[1.25] ${block.muted ? "text-ink-muted italic" : ""}`}
        >
          {block.text}
        </p>
      );
    case "fields":
      return (
        <dl className="my-3 grid grid-cols-1 gap-x-10 gap-y-5 rounded-lg border border-line px-5 py-5 sm:grid-cols-2 print:my-0 print:grid-cols-2 print:gap-y-[2pt] print:rounded-none print:border-0 print:p-0">
          {block.entries.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col gap-1 print:gap-0">
              <dt className="text-xs font-medium text-ink-muted print:text-[9.5pt]">{label}</dt>
              <dd className="wrap-anywhere whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
      );
    case "table":
      return (
        <table className="w-full table-fixed border-collapse text-xs print:text-[8pt] print:leading-[1.2]">
          <thead>
            <tr>
              {block.head.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="border border-line bg-surface-muted px-2 py-1.5 text-left font-semibold print:p-[3pt]"
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    className="wrap-anywhere border border-line px-2 py-1.5 align-top print:p-[3pt]"
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "pageBreak":
      return (
        <div
          className="my-4 border-t border-dashed border-line print:my-0 print:break-after-page print:border-0"
          aria-hidden="true"
        />
      );
  }
}
