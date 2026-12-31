/**
 * primary = the main action, filled with the brand blue; secondary and ghost = neutral actions;
 * danger = a delete or remove action, red outline that fills on hover; ghost-danger = the same
 * inside a list row, red only on hover; destructive = the solid red that confirms one (in the
 * confirm dialog).
 */
export type ButtonVariant =
  "primary" | "secondary" | "danger" | "destructive" | "ghost" | "ghost-danger";
/**
 * default = every ordinary button, as tall as the fields and filters beside it; mini = a list
 * row's actions. Both heights are named sizes from globals.css (ADR-0096).
 */
export type ButtonSize = "default" | "mini";

const base =
  "inline-flex items-center justify-center gap-2 rounded-md font-medium cursor-pointer print:hidden " +
  "transition-colors duration-(--duration-fast) disabled:pointer-events-none disabled:opacity-50 " +
  "aria-disabled:pointer-events-none aria-disabled:opacity-50";

const sizes: Record<ButtonSize, string> = {
  default: "min-h-control px-3 text-sm sm:whitespace-nowrap",
  mini: "min-h-mini px-2.5 text-xs whitespace-nowrap",
};

const variants: Record<ButtonVariant, string> = {
  primary:
    "bg-primary text-on-primary shadow-sm shadow-primary/25 hover:bg-primary-hover active:bg-primary-active",
  secondary: "border border-line bg-surface text-ink shadow-xs hover:bg-hover active:bg-hover",
  danger:
    "border border-danger/40 bg-surface text-danger hover:border-danger hover:bg-danger-soft active:bg-danger-soft",
  destructive: "bg-danger text-on-danger shadow-sm hover:bg-danger-hover active:bg-danger-hover",
  ghost: "text-ink hover:bg-hover active:bg-hover",
  "ghost-danger":
    "text-ink-muted hover:bg-danger-soft hover:text-danger active:bg-danger-soft active:text-danger",
};

/** A button's classes, also for links that act as buttons (server or client). */
export function buttonClass(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "default",
): string {
  return `${base} ${sizes[size]} ${variants[variant]}`;
}
