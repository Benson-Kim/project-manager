/**
 * The app's compact card, the alerts card's look (alert-triage.tsx): a rounded, bordered box
 * whose title bar holds a small semibold heading and, at its right, the card's own actions.
 *
 * `flush` drops the body's padding for a list whose rows draw their own (`divide-y`, `px-4
 * py-2`), so rows run edge to edge the way alert rows do.
 */
export function Card({
  id,
  title,
  action,
  className,
  testId,
  flush = false,
  children,
}: {
  id: string;
  title: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  testId?: string;
  flush?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className={`min-w-0 rounded-xl border border-line bg-surface ${className ?? ""}`}
    >
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 id={id} className="text-sm font-semibold text-ink">
          {title}
        </h2>
        {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      </div>
      {flush ? children : <div className="px-4 py-3">{children}</div>}
    </section>
  );
}
