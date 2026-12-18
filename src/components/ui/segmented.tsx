/**
 * The joined switch of every bar (the to-do views' List / Grid / Board / Calendar look): a sunken
 * tray as tall as the controls beside it, the choice in use raised in it. The classes are shared
 * with the switches that are tabs or links rather than pressed buttons. A press anywhere in the
 * tray's height counts, so the target is the full control height.
 */
export const segmentTrayClass =
  "inline-flex h-control shrink-0 items-center rounded-lg border border-line bg-surface-sunken p-0.5";

export const segmentClass = (active: boolean) =>
  `relative inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-(--duration-fast) before:absolute before:inset-x-0 before:-inset-y-[3px] ${
    active ? "bg-surface text-accent shadow-sm" : "text-ink-muted hover:text-ink"
  }`;

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** With an icon the label gives way where the row is tight, still named for a screen reader. */
  icon?: React.ReactNode;
  /** The key that picks it, when the caller listens for one. */
  shortcut?: string;
}

/** One choice out of a few, as pressed buttons in a joined group. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  testId,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  className?: string;
  testId: string;
}) {
  return (
    <div role="group" aria-label={label} className={`${segmentTrayClass} ${className ?? ""}`}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          aria-keyshortcuts={option.shortcut}
          title={option.icon ? option.label : undefined}
          data-testid={`${testId}-${option.value}`}
          onClick={() => onChange(option.value)}
          className={segmentClass(value === option.value)}
        >
          {option.icon}
          {option.icon ? (
            <span className="sr-only sm:not-sr-only lg:sr-only xl:not-sr-only">{option.label}</span>
          ) : (
            option.label
          )}
        </button>
      ))}
    </div>
  );
}

/** A 14 px line icon in a switch. */
export function SegmentIcon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ListIcon() {
  return (
    <SegmentIcon>
      <path d="M5 4h9M5 8h9M5 12h9M2 4h.01M2 8h.01M2 12h.01" strokeLinecap="round" />
    </SegmentIcon>
  );
}

export function GridIcon() {
  return (
    <SegmentIcon>
      <rect x="1.5" y="1.5" width="5" height="5" rx="1" />
      <rect x="9.5" y="1.5" width="5" height="5" rx="1" />
      <rect x="1.5" y="9.5" width="5" height="5" rx="1" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    </SegmentIcon>
  );
}
