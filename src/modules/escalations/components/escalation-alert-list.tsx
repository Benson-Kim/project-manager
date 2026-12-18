"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { notifySaved } from "@/lib/cross-window";
import { escalations as escalationsMessages } from "@/lib/messages/projects";
import { dismissEscalationAlertAction } from "../actions";

const E = escalationsMessages;

/** One escalation raised to the viewer, as the shell carries it to the bell. */
export interface ShellEscalation {
  id: number;
  title: string;
  rule: string;
  projectName: string;
  raisedOn: string;
  href: string;
}

/**
 * "Project escalations" in the notifications bell: each alert opens its record, and the viewer
 * can dismiss it. A dismissed alert never comes back for the same overdue record.
 */
export function EscalationAlertList({
  alerts,
  onNavigate,
}: {
  alerts: readonly ShellEscalation[];
  onNavigate: () => void;
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const [pending, startTransition] = useTransition();
  const shown = alerts.filter((alert) => !hidden.has(alert.id));
  if (shown.length === 0) return null;

  function dismiss(id: number) {
    startTransition(async () => {
      const result = await dismissEscalationAlertAction({ escalationAlertId: id });
      if (!result.ok) return;
      setHidden((current) => new Set([...current, id]));
      router.refresh();
      notifySaved();
    });
  }

  return (
    <section
      aria-label={E.bellHeading}
      data-testid="escalation-alerts"
      className="border-t border-line py-1 first:border-t-0"
    >
      <p className="px-pad pt-1.5 text-xs font-semibold text-warning">{E.bellHeading}</p>
      <ul>
        {shown.map((alert) => (
          <li key={alert.id} className="flex items-start gap-2 px-pad py-1.5">
            <Link
              href={alert.href}
              onClick={onNavigate}
              className="min-w-0 flex-1 text-sm hover:underline"
            >
              <span className="block text-xs text-ink-muted">{alert.rule}</span>
              <span className="block truncate font-medium text-ink">{alert.title}</span>
              <span className="block truncate text-xs text-ink-muted">
                {E.raisedOn(alert.projectName, alert.raisedOn)}
              </span>
            </Link>
            <button
              type="button"
              disabled={pending}
              aria-label={E.dismissLabel(alert.title)}
              onClick={() => dismiss(alert.id)}
              className="shrink-0 rounded-md px-1.5 py-0.5 text-xs text-ink-muted hover:bg-hover hover:text-ink"
            >
              {E.dismiss}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
