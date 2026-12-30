"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { settings } from "@/lib/messages/admin";
import { nav } from "@/lib/messages/common";
import { financials } from "@/lib/messages/financials";
import { people } from "@/lib/messages/projects";

const adminTabs = [
  {
    href: "/settings/users",
    label: settings.users.title,
    testId: "users-link",
  },
  {
    href: "/settings/governance",
    label: settings.governance.title,
    testId: "governance-link",
  },
  {
    href: "/settings/link-rules",
    label: settings.linkRules.title,
    testId: "link-rules-link",
  },
  {
    href: "/settings/audit",
    label: settings.audit.title,
    testId: "audit-link",
  },
];

export function SettingsNavigation({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname() ?? "";
  const tabs = [
    {
      href: "/settings",
      label: settings.general,
      testId: "settings-general-link",
    },
    {
      href: "/settings/scoring",
      label: settings.scoring.title,
      testId: "scoring-link",
    },
    ...(isAdmin ? adminTabs : []),
    {
      href: "/settings/people",
      label: people.title,
      testId: "people-link",
    },
    {
      href: "/settings/financial-templates",
      label: financials.templates.title,
      testId: "financial-templates-link",
    },
  ];

  const isActive = (href: string) =>
    href === "/settings"
      ? pathname === href
      : href === "/settings/audit" || href === "/settings/financial-templates"
        ? pathname === href || pathname.startsWith(`${href}/`)
        : pathname === href;

  return (
    <nav
      aria-label={`${nav.settings} tabs`}
      className="mx-auto mb-3 w-full max-w-6xl overflow-x-auto border-b border-line bg-surface px-2 sm:px-4"
    >
      <div className="-mb-px flex min-w-max items-center gap-1 sm:gap-2">
        {tabs.map((tab) => {
          const active = isActive(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              data-testid={tab.testId}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-control items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors ${
                active
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
