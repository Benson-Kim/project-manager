"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AppHintLayer } from "@/components/ui/app-hint";
import { Sheet } from "@/components/ui/dialog";
import { app } from "@/lib/messages/common";
import { DueAlarmsHost } from "@/components/ui/alert-bell";
import { useAlertPoller } from "@/modules/todo-items/components/use-alert-poller";
import { useAnnouncer } from "../ui/announcer";
import { useToast } from "../ui/toast";
import { PageHistoryProvider } from "../undo/page-history";
import { UndoButtons } from "../undo/undo-buttons";
import { LicenceBadge } from "./licence-badge";
import {
  AvatarMenu,
  HeaderSearch,
  NewWindowButton,
  NotificationsBell,
  ThemeToggle,
  type ShellAlert,
} from "./header-actions";
import { CrossWindowSync } from "./cross-window-sync";
import { pageTitleFor } from "./nav-items";
import { OfflineBanner } from "./offline-banner";
import { SaveWorkShortcut } from "./save-work-shortcut";
import { CrossLinkContextHost } from "@/modules/cross-links/components/cross-link-context-host";
import type { StickyPreload } from "@/modules/cross-links/schemas/sticky-preload";
import { RouteProgress } from "./route-progress";
import { LaserPointer } from "./laser-pointer";
import { MenuIcon } from "./shell-icons";
import { SidebarContent } from "./sidebar-content";
import { useSidebar } from "./sidebar-toggle";
import { ProjectHeader, type ProjectOption } from "./project-header";
import type { ShellEscalation } from "@/modules/escalations/components/escalation-alert-list";

const SIDEBAR_ID = "app-sidebar";

/**
 * App shell (spec in issue #28): desktop sidebar (logo, New project, nav,
 * Settings + Logout pinned) + header (page title left; bell, theme toggle,
 * avatar menu right). On < md the sidebar collapses into a drawer (the ONE
 * overlay engine — Radix Sheet: focus trap, Escape, focus return). On md+ the
 * viewer can collapse it to an icon rail, remembered per viewer.
 */
export function AppShell({
  username,
  currentUserId = null,
  canCreateProject,
  canCreateDailyActivity,
  canCreateTodo,
  projectOptions,
  alerts,
  escalations = [],
  pageSearch = "",
  stickies = null,
  children,
}: {
  username: string;
  currentUserId?: number | null;
  canCreateProject: boolean;
  canCreateDailyActivity: boolean;
  canCreateTodo: boolean;
  projectOptions: ProjectOption[];
  alerts: ShellAlert[];
  escalations?: ShellEscalation[];
  pageSearch?: string;
  stickies?: StickyPreload | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { announce } = useAnnouncer();
  const { clearErrors } = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const sidebar = useSidebar();
  const dueAlarms = useAlertPoller();
  const projectMatch = pathname.match(/^\/projects\/(\d+)(\/.*)?$/);
  const projectId = projectMatch ? Number(projectMatch[1]) : null;

  useEffect(() => {
    announce(document.title);
  }, [announce, pathname]);
  useEffect(() => clearErrors, [clearErrors, pathname]);

  return (
    <PageHistoryProvider>
      <DueAlarmsHost alarms={dueAlarms}>
        <div className="flex min-h-dvh bg-surface-raised">
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-(--z-toast) focus:rounded-md focus:bg-surface focus:p-3"
          >
            {app.skipToContent}
          </a>
          {/* useSearchParams requires a Suspense boundary at build time */}
          <Suspense fallback={null}>
            <RouteProgress />
          </Suspense>
          <OfflineBanner />

          {/* Desktop sidebar */}
          <nav
            id={SIDEBAR_ID}
            aria-label={app.menu}
            data-testid="sidebar"
            className="sticky top-0 hidden h-dvh w-56 shrink-0 overflow-x-clip bg-surface-raised p-2 transition-[width] duration-150 motion-reduce:transition-none md:block rail:w-14"
          >
            <SidebarContent
              canCreateProject={canCreateProject}
              canCreateDailyActivity={canCreateDailyActivity}
              canCreateTodo={canCreateTodo}
              pathname={pathname}
              rail={{ ...sidebar, controls: SIDEBAR_ID }}
            />
          </nav>

          {/* Mobile drawer */}
          <Sheet open={drawerOpen} onOpenChange={setDrawerOpen} title={app.menu}>
            <nav aria-label={app.menu} className="-mx-1 min-h-[60dvh]">
              <SidebarContent
                canCreateProject={canCreateProject}
                canCreateDailyActivity={canCreateDailyActivity}
                canCreateTodo={canCreateTodo}
                pathname={pathname}
                onNavigate={() => setDrawerOpen(false)}
              />
            </nav>
          </Sheet>

          <div
            data-print-bare
            className="flex min-w-0 flex-1 flex-col bg-surface-raised pt-1.5 pr-1.5 pb-1.5"
          >
            <div
              data-print-bare
              className="flex flex-col flex-1 p-2 pb-3 rounded-2xl bg-canvas border border-line min-h-[calc(100dvh-0.75rem)]"
            >
              {/* A full-screen view covers the page from inside main: the header steps aside — for native
              fullscreen (:root:fullscreen) and for a CSS overlay that marks :root[data-canvas-fullscreen]. */}
              <header className="sticky top-0 z-(--z-dialog) flex h-shell items-center gap-1 border border-line bg-surface px-2.5 sm:px-4 rounded-t-md [background-image:linear-gradient(to_bottom,var(--surface-raised),var(--surface))] [:root:fullscreen_&]:hidden [:root[data-canvas-fullscreen]_&]:hidden">
                <button
                  type="button"
                  aria-label={app.menu}
                  data-testid="open-drawer"
                  className="flex min-h-control min-w-control items-center justify-center rounded-md text-ink-muted hover:bg-hover md:hidden"
                  onClick={() => setDrawerOpen(true)}
                >
                  <MenuIcon />
                </button>
                {projectId !== null ? (
                  <ProjectHeader key={projectId} projectId={projectId} options={projectOptions} />
                ) : (
                  <p
                    className="flex-1 truncate text-base font-semibold text-ink"
                    data-testid="page-title"
                  >
                    {pageTitleFor(pathname)}
                  </p>
                )}
                <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-2">
                  <LicenceBadge />
                  <HeaderSearch pathname={pathname} />
                  <UndoButtons />
                  <LaserPointer />
                  <NewWindowButton />
                  <NotificationsBell alerts={alerts} alarms={dueAlarms} escalations={escalations} />
                  <ThemeToggle />
                  <AvatarMenu username={username} />
                </div>
              </header>
              <main
                id="main"
                className="relative z-0 flex flex-col flex-1 px-pad [--editor-toolbar-top:var(--shell-h)]"
              >
                <CrossLinkContextHost
                  currentUserId={currentUserId}
                  pageSearch={pageSearch}
                  stickies={stickies}
                >
                  {children}
                </CrossLinkContextHost>
              </main>
              <CrossWindowSync />
              <SaveWorkShortcut />
              <AppHintLayer />
            </div>
          </div>
        </div>
      </DueAlarmsHost>
    </PageHistoryProvider>
  );
}
