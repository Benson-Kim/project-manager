import { app as appMessages } from "@/lib/messages/common";

/**
 * The one bar over every list (the to-do views' look): search and filters first, then the view
 * switch and ⋮ at the right end. One row where it fits, more where it does not, so no control is
 * drawn over another. Sticks under the app header, or at the top while a full-screen view hides
 * that header (app-shell.tsx).
 */
export function Toolbar({ testId, children }: { testId?: string; children: React.ReactNode }) {
  return (
    <div
      role="toolbar"
      aria-label={appMessages.filterAndSearch}
      data-testid={testId}
      className="sticky top-shell z-(--z-nav) -mx-pad flex flex-wrap items-center gap-2 rounded-t-xl border-b border-line bg-surface px-pad py-2 print:hidden [:root:fullscreen_&]:top-0 [:root[data-canvas-fullscreen]_&]:top-0"
    >
      {children}
    </div>
  );
}
