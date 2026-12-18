/**
 * SectionHeading — lightweight visual divider used inside Sheets and Panels to
 * separate logically distinct groups of fields. Renders as an <h3> with a
 * bottom border; `action` puts a control at the right end of the same bar.
 */
export function SectionHeading({
  id,
  action,
  inset = false,
  children,
}: {
  id?: string;
  action?: React.ReactNode;
  /** The top bar of a Panel, in from its border; on its own it lines up with the fields below. */
  inset?: boolean;
  children: React.ReactNode;
}) {
  const label = "text-xs font-semibold uppercase tracking-wide text-ink-muted";
  if (!action) {
    return (
      <h3
        id={id}
        className={`mb-2 mt-4 border-b border-line py-2 first:mt-0 ${inset ? "px-pad" : ""} ${label}`}
      >
        {children}
      </h3>
    );
  }
  return (
    <div
      className={`mb-2 mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-line py-1 first:mt-0 ${inset ? "pl-pad pr-2" : ""}`}
    >
      <h3 id={id} className={`py-1 ${label}`}>
        {children}
      </h3>
      {action}
    </div>
  );
}
