import { buttonClass } from "@/components/ui/button-styles";
import type { Metadata } from "next";
import Link from "next/link";
import { auth } from "@/lib/auth/provider";
import { withNonOutageFallback } from "@/lib/fallback";
import { messages } from "@/lib/messages";
import { DEFAULT_IDLE_TIMEOUT_MINUTES } from "@/lib/auth/idle-timeout";
import { getUserPreference } from "@/lib/repositories/user-preference";
import { IdleTimeoutSetting } from "@/modules/auth/components/idle-timeout-setting";
import { backupStatusFiles } from "@/modules/backup/repository/backup-status";
import { CalendarFeedSetting } from "@/modules/calendar-sync/components/calendar-feed-setting";
import { CalendarSyncSetting } from "@/modules/calendar-sync/components/calendar-sync-setting";
import { connectNotice } from "@/modules/calendar-sync/components/sync-notice";
import { withReach } from "@/modules/calendar-sync/connection-reach";
import { readConnectOutcome } from "@/modules/calendar-sync/connect-outcome";
import { listMyCalendarConnections } from "@/modules/calendar-sync/repository/calendar-connection";
import { calendarSyncRuntime, readyProviders } from "@/modules/calendar-sync/sync-runtime";
import { publicOrigin } from "@/modules/calendar-sync/feed-origin";
import { getCalendarFeed } from "@/modules/calendar-sync/repository/calendar-feed";
import { DEFAULT_DUE_SOON_DAYS } from "@/modules/todo-items/schemas/todo-item";
import { DueSoonSetting } from "@/modules/todo-items/components/due-soon-setting";
import { SectionMarkersSetting } from "@/modules/projects/components/section-markers-setting";
import { LicenceSetting } from "@/components/shell/licence-setting";
import { gateEnv } from "@/lib/licence/gate";
import { refuseIfReadOnly } from "@/lib/licence/write-check";
import { SettingsIconTile } from "./settings-primitives";

export const metadata: Metadata = { title: messages.nav.settings };

function PreferenceCard({
  id,
  title,
  icon,
  children,
}: {
  id: string;
  title: string;
  icon: "clock" | "history" | "link" | "lock";
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-xl border border-line bg-surface p-pad shadow-sm"
    >
      <div className="mb-4 flex items-center gap-3 border-b border-line pb-4">
        <SettingsIconTile name={icon} />
        <h2 id={id} className="text-base font-semibold text-ink">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

/** The signed-in user's own settings and the settings sections they can access. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  const isAdmin = session.role === "Admin";
  const hasBackupStatus = isAdmin && backupStatusFiles().length > 0;
  // The desktop edition cannot be reached from outside the PC, so it offers no link (ADR-0086).
  const [preference, feed, calendarConnections, resolvedParams] = await Promise.all([
    withNonOutageFallback(getUserPreference(session.userId), "settings.userPreference", {
      dueSoonDays: DEFAULT_DUE_SOON_DAYS,
      idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MINUTES,
      showSectionMarkers: true,
    }),
    publicOrigin() === null
      ? Promise.resolve(undefined)
      : withNonOutageFallback(getCalendarFeed(session.userId), "settings.calendarFeed", null),
    withNonOutageFallback(
      listMyCalendarConnections(session.userId),
      "settings.calendarConnections",
      [],
    ),
    searchParams,
  ]);
  const calendarRuntime = calendarSyncRuntime();
  const calendarReady = readyProviders(calendarRuntime);
  const reachableConnections = await withReach(
    session.userId,
    calendarConnections,
    calendarRuntime,
  );
  const calendarNotice = connectNotice(readConnectOutcome(resolvedParams.calendar));
  const calendarReadOnly = await refuseIfReadOnly();
  return (
    <div className="mx-auto w-full max-w-6xl pb-8 pt-3">
      <header className="mb-6 flex min-w-0 items-center gap-3">
        <SettingsIconTile name="settings" />
        <h1 className="text-base font-medium text-ink">{messages.nav.settings}</h1>
      </header>
      <div className="grid gap-4 lg:grid-cols-2">
        <PreferenceCard id="settings-todos" title={messages.settings.todos.title} icon="clock">
          <DueSoonSetting dueSoonDays={preference.dueSoonDays} />
        </PreferenceCard>

        <PreferenceCard id="settings-sign-in" title={messages.settings.signIn.title} icon="lock">
          <IdleTimeoutSetting idleTimeoutMinutes={preference.idleTimeoutMinutes} />
        </PreferenceCard>

        <PreferenceCard
          id="settings-project-menu"
          title={messages.settings.projectMenu.title}
          icon="history"
        >
          <SectionMarkersSetting show={preference.showSectionMarkers} />
        </PreferenceCard>

        {gateEnv().enforce ? (
          <PreferenceCard id="settings-licence" title={messages.settings.licence.title} icon="lock">
            <LicenceSetting />
          </PreferenceCard>
        ) : null}

        {feed !== undefined ? (
          <PreferenceCard
            id="settings-calendar"
            title={messages.calendarSync.feed.title}
            icon="link"
          >
            <CalendarFeedSetting feed={feed} />
          </PreferenceCard>
        ) : null}

        <PreferenceCard
          id="settings-calendar-sync"
          title={messages.calendarSync.twoWay.title}
          icon="history"
        >
          <CalendarSyncSetting
            connections={reachableConnections}
            ready={calendarReady}
            notice={calendarNotice}
            readOnly={calendarReadOnly}
          />
        </PreferenceCard>
      </div>

      {hasBackupStatus ? (
        <section
          aria-labelledby="settings-administration"
          className="mt-6 rounded-xl border border-line bg-surface p-pad shadow-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <SettingsIconTile name="backup" />
              <h2 id="settings-administration" className="text-base font-semibold text-ink">
                {messages.settings.administration}
              </h2>
            </div>
            <Link
              href="/settings/backup"
              data-testid="backup-link"
              className={buttonClass("secondary")}
            >
              {messages.settings.backup.title}
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className="size-4"
              >
                <path d="M5 12h14m-6-6 6 6-6 6" />
              </svg>
            </Link>
          </div>
        </section>
      ) : null}

      <footer className="mt-6 border-t border-line pt-4">
        <Link
          href="/projects"
          className="inline-flex min-h-control items-center gap-2 text-sm font-medium text-ink-muted transition-colors hover:text-accent"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="size-4"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          {messages.app.goToProjects}
        </Link>
      </footer>
    </div>
  );
}
