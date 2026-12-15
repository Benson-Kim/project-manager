"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { messages } from "@/lib/messages";

const adminTabs = [
  {
    href: "/settings/users",
    label: messages.settings.users.title,
    testId: "users-link",
  },
  {
    href: "/settings/governance",
    label: messages.settings.governance.title,
    testId: "governance-link",
  },
  {
    href: "/settings/link-rules",
    label: messages.settings.linkRules.title,
    testId: "link-rules-link",
  },
  {
    href: "/settings/audit",
    label: messages.settings.audit.title,
    testId: "audit-link",
  },
];

export function SettingsNavigation({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname() ?? "";
  const tabs = [
    {
      href: "/settings",
      label: messages.settings.general,
      testId: "settings-general-link",
    },
    ...(isAdmin ? adminTabs : []),
    {
      href: "/settings/people",
      label: messages.people.title,
      testId: "people-link",
    },
    {
      href: "/settings/financial-templates",
      label: messages.financials.templates.title,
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
      aria-label={`${messages.nav.settings} tabs`}
      className="mx-auto mb-5 w-full max-w-6xl overflow-x-auto border-b border-line bg-surface px-2 sm:px-4"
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
              className={`inline-flex whitespace-nowrap border-b-2 px-3 py-3.5 text-sm font-medium transition-colors ${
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
