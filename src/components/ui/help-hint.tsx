/**
 * A small "?" that explains the figure or title beside it. The explanation is the button's name, so
 * a screen reader says it, and its `data-help`, so `AppHintLayer` shows it on hover, focus or press.
 */
export function HelpHint({ label, className }: { label: string; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      data-help={label}
      data-help-press=""
      className={`relative inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-ink-faint text-[0.625rem] font-semibold text-ink-muted normal-case after:absolute after:-inset-1.5 hover:bg-hover hover:text-ink focus-visible:outline-offset-1! print:hidden ${className ?? ""}`}
    >
      <span aria-hidden="true">?</span>
    </button>
  );
}
