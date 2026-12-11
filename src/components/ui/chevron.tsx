const POINTS = {
  down: "2,4 6,8 10,4",
  up: "2,8 6,4 10,8",
  left: "8,2 4,6 8,10",
  right: "4,2 8,6 4,10",
} as const;

/**
 * The app's one chevron: the down arrow of dropdowns (nav groups, comboboxes), which rotates when
 * open, and the left / right arrows of a stepper (the calendar's ‹ Today ›).
 */
export function Chevron({
  open = false,
  direction = "down",
  size = 12,
}: {
  open?: boolean;
  direction?: keyof typeof POINTS;
  /** Pixels; 12 beside text, 16 as a button's only content. */
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`transition-transform duration-(--duration-fast) ${open ? "rotate-180" : ""}`}
    >
      <polyline points={POINTS[direction]} />
    </svg>
  );
}
