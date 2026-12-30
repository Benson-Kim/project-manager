"use client";

import Link from "next/link";
import { app as appMessages, auth as authMessages } from "@/lib/messages/common";
import {
  dailyActivities as dailyActivitiesMessages,
  projects as projectsMessages,
} from "@/lib/messages/projects";
import { todoItems as todoItemsMessages } from "@/lib/messages/todos";
import { navItems, settingsNavItem } from "./nav-items";
import { LogoMark, SidebarIcon } from "./shell-icons";
import { SignOutForm } from "./sign-out-form";
import { SidebarToggle } from "./sidebar-toggle";

function isCurrent(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));
}

function getCreateAction(
  pathname: string,
  permissions: {
    canCreateProject: boolean;
    canCreateDailyActivity: boolean;
    canCreateTodo: boolean;
  },
) {
  if (pathname === "/daily-activities" || pathname.startsWith("/daily-activities/")) {
    return permissions.canCreateDailyActivity
      ? { href: "/daily-activities?id=new", label: dailyActivitiesMessages.newActivity }
      : null;
  }
  if (pathname === "/todo" || pathname.startsWith("/todo/")) {
    return permissions.canCreateTodo
      ? { href: "/todo?id=new", label: todoItemsMessages.newTodoItem }
      : null;
  }
  return permissions.canCreateProject
    ? { href: "/projects/new", label: projectsMessages.newProject }
    : null;
}

const navLinkClass = (current: boolean, centred: string) =>
  `flex min-h-nav items-center gap-2.5 rounded-lg px-2.5 text-nav font-medium transition-colors duration-(--duration-fast) ${centred} ${
    current
      ? "bg-accent-soft font-semibold text-accent"
      : "text-ink-muted hover:bg-hover hover:text-ink"
  }`;

/** The desktop sidebar's collapse control; the mobile drawer has none. */
export interface SidebarRail {
  collapsed: boolean;
  toggle: () => void;
  controls: string;
}

/**
 * Sidebar body (shell spec, issue #28), shared by the desktop sidebar and the
 * mobile drawer: logo, context-aware create button, nav items, then Settings
 * and Logout pinned at the bottom.
 *
 * The create button is route-sensitive:
 * - `/daily-activities*` → "New activity"  (requires dailyActivities:create)
 * - `/todo*`             → "New to-do item" (requires todoItems:create)
 * - anything else        → "New project"    (requires projects:create)
 *
 * If the current user lacks the required permission the button is hidden.
 *
 * With `rail` (desktop only) it gains the collapse toggle; collapsed, only the
 * icons show and the names stay as screen-reader text and hover titles. The
 * `rail:` classes are added only then, because the drawer also sits under html.
 */
export function SidebarContent({
  canCreateProject,
  canCreateDailyActivity,
  canCreateTodo,
  pathname,
  onNavigate,
  rail,
}: {
  canCreateProject: boolean;
  canCreateDailyActivity: boolean;
  canCreateTodo: boolean;
  pathname: string;
  onNavigate?: () => void;
  rail?: SidebarRail;
}) {
  const createAction = getCreateAction(pathname, {
    canCreateProject,
    canCreateDailyActivity,
    canCreateTodo,
  });
  const label = rail ? "whitespace-nowrap rail:sr-only" : "";
  const centred = rail ? "rail:justify-center" : "";
  const titleOf = (name: string) => (rail?.collapsed ? name : undefined);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`mb-2 flex items-center gap-1 ${rail ? "rail:flex-col" : ""}`}>
        <Link
          href="/"
          onClick={onNavigate}
          title={titleOf(appMessages.name)}
          className={`flex flex-1 items-center gap-2 px-2 py-2 ${rail ? "rail:flex-none" : ""}`}
        >
          <LogoMark />
          <span className={`text-nav font-semibold text-ink ${label}`}>{appMessages.name}</span>
        </Link>
        {rail ? (
          <SidebarToggle
            controls={rail.controls}
            collapsed={rail.collapsed}
            onToggle={rail.toggle}
          />
        ) : null}
      </div>
      {createAction ? (
        <Link
          href={createAction.href}
          onClick={onNavigate}
          title={titleOf(createAction.label)}
          data-testid={
            createAction.href === "/projects/new" ? "shell-new-project" : "shell-new-action"
          }
          className={`flex min-h-nav items-center gap-2.5 rounded-lg px-2.5 text-nav font-medium bg-primary text-on-primary shadow-sm shadow-primary/25 transition-colors duration-(--duration-fast) hover:bg-primary-hover active:bg-primary-active mb-2 ${centred}`}
        >
          <SidebarIcon name="add" />
          <span className={label}>{createAction.label}</span>
        </Link>
      ) : null}
      <ul
        data-testid="nav-primary"
        className="flex flex-1 flex-col gap-1 overflow-x-clip overflow-y-auto"
      >
        {navItems.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
              title={titleOf(item.label)}
              className={navLinkClass(isCurrent(pathname, item.href), centred)}
            >
              <SidebarIcon name={item.icon} />
              <span className={label}>{item.label}</span>
            </Link>
          </li>
        ))}
      </ul>
      <ul data-testid="nav-bottom" className="flex flex-col gap-1 pt-2">
        <li>
          <Link
            href={settingsNavItem.href}
            onClick={onNavigate}
            aria-current={isCurrent(pathname, settingsNavItem.href) ? "page" : undefined}
            title={titleOf(settingsNavItem.label)}
            className={navLinkClass(isCurrent(pathname, settingsNavItem.href), centred)}
          >
            <SidebarIcon name={settingsNavItem.icon} />
            <span className={label}>{settingsNavItem.label}</span>
          </Link>
        </li>
        <li>
          <SignOutForm>
            <button
              type="submit"
              title={titleOf(authMessages.signOut)}
              className={`flex min-h-nav w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-nav font-medium text-ink-muted transition-colors duration-(--duration-fast) hover:bg-hover hover:text-ink ${centred}`}
            >
              <SidebarIcon name="logout" />
              <span className={label}>{authMessages.signOut}</span>
            </button>
          </SignOutForm>
        </li>
      </ul>
    </div>
  );
}
