import type { DocumentBlock } from "../exports/report-document";

/**
 * The document on screen. It walks the same block list the Word and PDF writers walk, so what a
 * reader sees in the print view is what they get in the file — there is no second description of
 * a report anywhere.
 */
export function ReportBlocksView({ blocks }: { blocks: readonly DocumentBlock[] }) {
  return (
    <article className="flex flex-col gap-3 text-sm">
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </article>
  );
}

function Block({ block }: { block: DocumentBlock }) {
  switch (block.kind) {
    case "title":
      return <h1 className="text-2xl font-semibold">{block.text}</h1>;
    case "heading": {
      if (block.level === 1) {
        return (
          <h2 id={block.anchor} className="mt-4 border-b border-line pb-1 text-lg font-semibold">
            {block.text}
          </h2>
        );
      }
      if (block.level === 2) {
        return (
          <h3 id={block.anchor} className="mt-3 text-base font-semibold">
            {block.text}
          </h3>
        );
      }
      return <h4 className="mt-2 text-sm font-semibold">{block.text}</h4>;
    }
    case "contents":
      return (
        <nav aria-label={block.heading} className="flex flex-col gap-1">
          <h2 className="mt-4 border-b border-line pb-1 text-lg font-semibold">{block.heading}</h2>
          <ol className="flex flex-col gap-1">
            {block.entries.map((entry) => (
              <li key={entry.anchor} className={entry.level === 2 ? "pl-4" : undefined}>
                <a className="hover:underline" href={`#${entry.anchor}`}>
                  {entry.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      );
    case "paragraph":
      return (
        <p className={block.muted ? "whitespace-pre-line text-ink-muted" : "whitespace-pre-line"}>
          {block.text}
        </p>
      );
    case "fields":
      return (
        <dl className="grid grid-cols-1 gap-x-8 gap-y-1 sm:grid-cols-2 print:grid-cols-2">
          {block.entries.map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="text-ink-muted">{label}</dt>
              <dd className="wrap-anywhere whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
      );
    case "table":
      return (
        <table className="w-full table-fixed border-collapse text-xs">
          <thead>
            <tr>
              {block.head.map((header) => (
                <th
                  key={header}
                  scope="col"
                  className="border border-line bg-surface-muted p-1 text-left font-semibold"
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
                  <td key={cellIndex} className="wrap-anywhere border border-line p-1 align-top">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "pageBreak":
      return <div className="break-after-page" aria-hidden="true" />;
  }
}
