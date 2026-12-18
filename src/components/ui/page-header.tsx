/**
 * The ONE page anatomy header (STANDARDS §5.3): h1 + optional primary action.
 * Toolbar (search/filter/sort/view) renders below it via <Toolbar>.
 */
export function PageHeader({ title, action }: { title?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-1 print:py-4 print:pt-0">
      <h1 className="text-base font-medium text-ink">{title}</h1>
      {action ? <div className="max-w-full shrink-0 print:hidden">{action}</div> : null}
    </div>
  );
}
