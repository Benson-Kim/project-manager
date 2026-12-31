import { FullscreenLaserButton } from "@/components/shell/laser-pointer";
import { app as appMessages } from "@/lib/messages/common";

/**
 * The one bar over every list and workspace (the to-do views' look): what picks and filters first,
 * then the view tools at the right end (<ToolbarEnd>), lined up with the page title. One row where it fits, more where it does not, so no control is
 * drawn over another. Sticks under the app header, or at the top while a full-screen view hides
 * that header (app-shell.tsx).
 */
export function Toolbar({
  testId,
  label = appMessages.filterAndSearch,
  framed = false,
  children,
}: {
  testId?: string;
  label?: string;
  /** In a full-page frame with no padding of its own, so there is none to reach over. */
  framed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label={label}
      data-testid={testId}
      className={`sticky top-shell z-(--z-nav) flex flex-wrap items-center gap-2 rounded-t-xl border-b border-line bg-surface px-pad py-2 print:hidden [:root:fullscreen_&]:top-0 [:root[data-canvas-fullscreen]_&]:top-0 ${framed ? "" : "-mx-pad"}`}
    >
      {children}
      <FullscreenLaserButton />
    </div>
  );
}

/**
 * The tools at the right end of the bar. `fit` keeps them on one line, for tools in a <RowActions>
 * that go into its ⋮ where the line is short, rather than wrapping into ragged rows.
 */
export function ToolbarEnd({
  fit = false,
  children,
}: {
  fit?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`ml-auto flex min-w-0 items-center gap-2 ${fit ? "" : "flex-wrap"}`}>
      {children}
    </div>
  );
}
