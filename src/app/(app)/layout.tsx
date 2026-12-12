import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import type { ShellAlert } from "@/components/shell/header-actions";
import { SignOutForm } from "@/components/shell/sign-out-form";
import { Button } from "@/components/ui/button";
import { RichTextLinkHandler } from "@/components/ui/rich-text/local-path-view";
import { DEFAULT_IDLE_TIMEOUT_MINUTES } from "@/lib/auth/idle-timeout";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { getUpcomingAlerts, type UpcomingAlert } from "@/lib/repositories/upcoming-alerts";
import { getUserPreference, type UserPreference } from "@/lib/repositories/user-preference";
import { ViewerTimeZone } from "@/components/shell/viewer-time-zone";
import { IdleSignOut } from "@/modules/auth/components/idle-sign-out";
import { listProjectOptions } from "@/modules/projects/repository/projects";
import { splitHref } from "@/modules/cross-links/schemas/location";
import { readPageStickies } from "@/modules/cross-links/server/page-stickies";
import type { StickyPreload } from "@/modules/cross-links/schemas/sticky-preload";
import type { ProjectOption } from "@/components/shell/project-header";

/**
 * Server shell data (issue #28): session (username, projects:create) and the
 * upcoming to-do alerts for the header bell — RSC-fetched, per request.
 * Revoked/unauthenticated sessions redirect to /login, and MustChangePassword
 * sessions are isolated inside minimal safe chrome with zero project/alert queries.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth.getSession({ allowMustChangePassword: true });
  if (!session) redirect("/login");

  const pageUrl = (await headers()).get("x-page-url");
  const pathname = pageUrl ? splitHref(pageUrl).pathname : null;

  if (session.mustChangePassword) {
    if (pathname && pathname !== "/change-password") {
      redirect("/change-password");
    }
    return (
      <div className="flex min-h-dvh flex-col bg-surface-raised">
        <header className="flex h-14 items-center justify-between border-b border-line bg-surface px-4">
          <span className="text-base font-semibold text-ink">{messages.app.name}</span>
          <SignOutForm>
            <Button type="submit" variant="secondary" size="compact">
              {messages.auth.signOut}
            </Button>
          </SignOutForm>
        </header>
        <main id="main" className="flex flex-1 flex-col bg-canvas px-4 py-6">
          {children}
        </main>
      </div>
    );
  }

  const canCreateProject = can(session.role, "projects:create");
  const canCreateDailyActivity = can(session.role, "daily-activities:create");
  const canCreateTodo = can(session.role, "todo-items:create");

  let upcoming: UpcomingAlert[] = [];
  let projectOptions: ProjectOption[] = [];
  let stickies: StickyPreload | null = null;
  let preference: UserPreference | null = null;
  [upcoming, projectOptions, preference, stickies] = await Promise.all([
    getUpcomingAlerts(session.userId).catch(() => []),
    listProjectOptions(session.userId).catch(() => []),
    getUserPreference(session.userId).catch(() => null),
    readPageStickies(pageUrl, session),
  ]);
  const idleTimeoutMinutes = preference?.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES;
  const alerts: ShellAlert[] = upcoming.map((alert) => ({
    id: alert.id,
    title: alert.title ?? messages.app.untitled,
    dueDate: alert.dueDate === null ? null : formatDate(alert.dueDate),
    alertDay: alert.alertDay === null ? null : formatDate(alert.alertDay),
  }));

  return (
    <AppShell
      username={session.username}
      currentUserId={session.userId}
      canCreateProject={canCreateProject}
      canCreateDailyActivity={canCreateDailyActivity}
      canCreateTodo={canCreateTodo}
      projectOptions={projectOptions}
      alerts={alerts}
      pageSearch={pageUrl ? splitHref(pageUrl).search : ""}
      stickies={stickies}
    >
      <ViewerTimeZone />
      <IdleSignOut idleTimeoutMinutes={idleTimeoutMinutes} />
      {children}
      <RichTextLinkHandler />
    </AppShell>
  );
}
