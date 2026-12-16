import { search as searchMessages } from "@/lib/messages/admin";
import {
  app as appMessages,
  auth as authMessages,
  nav as navMessages,
} from "@/lib/messages/common";
import {
  projectTemplates as projectTemplatesMessages,
  projects as projectsMessages,
} from "@/lib/messages/projects";

/**
 * Navigation registry (STANDARDS §5.3, shell spec in issue #28). Order is the
 * product owner's: Dashboard, Projects, Daily activities, To-do lists,
 * Notes, Whiteboards, Boards, Reports; Settings is pinned at the bottom of the sidebar. Items whose
 * module has not landed yet point at the planned route with an honest
 * placeholder page (owning issues: #19 daily activities, #20 to-do, #21
 * reports, #23 settings/admin).
 */
export interface NavItem {
  href: string;
  label: string;
  icon:
    | "dashboard"
    | "projects"
    | "dailyActivities"
    | "todo"
    | "notes"
    | "whiteboard"
    | "boards"
    | "reports"
    | "settings";
}

export const navItems: NavItem[] = [
  { href: "/", label: navMessages.dashboard, icon: "dashboard" },
  { href: "/projects", label: navMessages.projects, icon: "projects" },
  { href: "/daily-activities", label: navMessages.dailyActivities, icon: "dailyActivities" },
  { href: "/todo", label: navMessages.todoLists, icon: "todo" },
  { href: "/notes", label: navMessages.notes, icon: "notes" },
  { href: "/whiteboard", label: navMessages.whiteboard, icon: "whiteboard" },
  { href: "/boards", label: navMessages.boards, icon: "boards" },
  { href: "/reports", label: navMessages.reports, icon: "reports" },
];

export const settingsNavItem: NavItem = {
  href: "/settings",
  label: navMessages.settings,
  icon: "settings",
};

/** Header page title for the current pathname (top-level routes from the nav registry). */
export function pageTitleFor(pathname: string): string {
  if (pathname === "/projects/new") return projectsMessages.newProject;
  if (pathname === "/projects/new/template") return projectTemplatesMessages.newFromTemplate;
  if (pathname === "/change-password") return authMessages.changePasswordTitle;
  if (pathname === "/search") return searchMessages.title;
  const all = [...navItems, settingsNavItem];
  const match = all.find(
    (item) => pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`)),
  );
  return match?.label ?? appMessages.name;
}
