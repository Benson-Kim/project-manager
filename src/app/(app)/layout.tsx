import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import type { ShellAlert } from "@/components/shell/header-actions";
import { SignOutForm } from "@/components/shell/sign-out-form";
import { SessionWatch } from "@/components/ui/session-ended";
import { HeldTextQuestion } from "@/components/ui/form/leave-question";
import { Button } from "@/components/ui/button";
import { AddDeliverableWith, AddProjectRight } from "@/components/ui/form/add-rights";
import { RichTextLinkHandler } from "@/components/ui/rich-text/local-path-view";
import { DEFAULT_IDLE_TIMEOUT_MINUTES } from "@/lib/auth/idle-timeout";
import { auth } from "@/lib/auth/provider";
import { can } from "@/lib/auth/rbac";
import { withNonOutageFallback } from "@/lib/fallback";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { getUpcomingAlerts, type UpcomingAlert } from "@/lib/repositories/upcoming-alerts";
import { getUserPreference, type UserPreference } from "@/lib/repositories/user-preference";
import { viewerWallClock } from "@/lib/viewer-day";
import { mintRequestId, normalizeRequestId, runWithRequestContext } from "@/lib/request-context";
import { ViewerTimeZone } from "@/components/shell/viewer-time-zone";
import { IdleSignOut } from "@/modules/auth/components/idle-sign-out";
import { CalendarAutoSync } from "@/modules/calendar-sync/components/calendar-auto-sync";
import { CalendarSignInReply } from "@/modules/calendar-sync/components/calendar-sign-in-reply";
import { calendarSyncRuntime } from "@/modules/calendar-sync/sync-runtime";
import { addWbsItemAction } from "@/modules/key-deliverables/actions";
import { listProjectOptions } from "@/modules/projects/repository/projects";
import type { ShellEscalation } from "@/modules/escalations/components/escalation-alert-list";
import { listEscalationAlerts } from "@/modules/escalations/repository/escalations";
import {
  escalationAlertHref,
  type EscalationAlert,
} from "@/modules/escalations/schemas/escalation";
import { splitHref } from "@/modules/cross-links/schemas/location";
import type { StickyPreload } from "@/modules/cross-links/schemas/sticky-preload";
import { resolveLayoutPageStickies } from "./resolve-page-stickies";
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

  const hdrs = await headers();
  const pageUrl = hdrs.get("x-page-url");
  const pathname = pageUrl ? splitHref(pageUrl).pathname : null;
  const requestId = normalizeRequestId(hdrs.get("x-request-id")) ?? mintRequestId();

  return runWithRequestContext(
    { requestId, userId: session.userId, ...(pathname ? { path: pathname } : {}) },
    async () => {
      if (session.mustChangePassword) {
        if (pathname && pathname !== "/change-password") {
          redirect("/change-password");
        }
        return (
          <div className="flex min-h-dvh flex-col bg-surface-raised">
            <header className="flex h-shell items-center justify-between border-b border-line bg-surface px-4">
              <span className="text-base font-semibold text-ink">{messages.app.name}</span>
              <SignOutForm>
                <Button type="submit" variant="secondary">
                  {messages.auth.signOut}
                </Button>
              </SignOutForm>
            </header>
            <main id="main" className="flex flex-1 flex-col bg-canvas px-pad py-3">
              {children}
            </main>
          </div>
        );
      }

      const canCreateProject = can(session.role, "projects:create");
      const canCreateDailyActivity = can(session.role, "daily-activities:create");
      const canCreateTodo = can(session.role, "todo-items:create");

      const [upcoming, projectOptions, preference, stickies, raised]: [
        UpcomingAlert[],
        ProjectOption[],
        UserPreference | null,
        StickyPreload | null,
        EscalationAlert[],
      ] = await Promise.all([
        viewerWallClock().then((localNow) =>
          withNonOutageFallback(
            getUpcomingAlerts(session.userId, localNow),
            "layout.upcomingAlerts",
            [],
          ),
        ),
        withNonOutageFallback(listProjectOptions(session.userId), "layout.projectOptions", []),
        withNonOutageFallback(getUserPreference(session.userId), "layout.userPreference", null),
        resolveLayoutPageStickies(pageUrl, session),
        withNonOutageFallback(listEscalationAlerts(session.userId), "layout.escalationAlerts", []),
      ]);
      const idleTimeoutMinutes = preference?.idleTimeoutMinutes ?? DEFAULT_IDLE_TIMEOUT_MINUTES;
      const alerts: ShellAlert[] = upcoming.map((alert) => ({
        id: alert.id,
        title: alert.title ?? messages.app.untitled,
        dueDate: alert.dueDate === null ? null : formatDate(alert.dueDate),
        alertDay: alert.alertDay === null ? null : formatDate(alert.alertDay),
      }));
      const escalations: ShellEscalation[] = raised.map((alert) => ({
        id: alert.escalationAlertId,
        title: alert.title,
        rule: messages.escalations.rules[alert.ruleKind],
        projectName: alert.projectName,
        raisedOn: formatDate(alert.raisedAtUtc),
        href: escalationAlertHref(alert),
      }));

      return (
        <>
          <SessionWatch userId={session.userId} />
          <HeldTextQuestion />
          <AppShell
            username={session.username}
            currentUserId={session.userId}
            canCreateProject={canCreateProject}
            canCreateDailyActivity={canCreateDailyActivity}
            canCreateTodo={canCreateTodo}
            projectOptions={projectOptions}
            alerts={alerts}
            escalations={escalations}
            pageSearch={pageUrl ? splitHref(pageUrl).search : ""}
            stickies={stickies}
          >
            <ViewerTimeZone />
            <IdleSignOut idleTimeoutMinutes={idleTimeoutMinutes} />
            {desktopCalendarSync() ? (
              <>
                <CalendarAutoSync />
                <CalendarSignInReply />
              </>
            ) : null}
            <AddProjectRight allowed={canCreateProject}>
              <AddDeliverableWith save={addWbsItemAction}>{children}</AddDeliverableWith>
            </AddProjectRight>
            <RichTextLinkHandler />
          </AppShell>
        </>
      );
    },
  );
}

function desktopCalendarSync(): boolean {
  const runtime = calendarSyncRuntime();
  return runtime.cipher !== null && runtime.config.keyPerComputer;
}
