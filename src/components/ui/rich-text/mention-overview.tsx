"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { app as appMessages } from "@/lib/messages/common";
import { mentions as mentionsMessages } from "@/lib/messages/notes";
import { GUEST_MENTION_ID, MENTION_ATTRIBUTE, mentionId } from "@/lib/rich-text/mentions";
import { getMentionedStakeholderAction } from "@/modules/stakeholders/actions";
import type { StakeholderRow } from "@/modules/stakeholders/schemas/stakeholder";

const M = mentionsMessages;

/**
 * The overview a mention opens. Put it once on a page that shows rich text:
 * it listens for a click on any mention, in a saved note or in the editor
 * alike, so the same card opens wherever the name appears.
 *
 * It reads the person through the usual proc, which checks the project, so a
 * mention of somebody on a project the reader cannot open shows nothing rather
 * than leaking a name. A guest is named in the text only and has no card.
 */
export function MentionOverview() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [person, setPerson] = useState<StakeholderRow | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async (id: number, label: string) => {
    setName(label);
    setPerson(null);
    setProblem(null);
    setOpen(true);
    const result = await getMentionedStakeholderAction({ stakeholderId: id });
    if (result.ok && result.data) setPerson(result.data);
    else setProblem(result.ok ? M.notFound : result.error.message);
  }, []);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const mention = target?.closest?.(`[${MENTION_ATTRIBUTE}]`);
      if (!(mention instanceof HTMLElement)) return;
      const id = mentionId(mention.getAttribute(MENTION_ATTRIBUTE));
      if (id === null || id === GUEST_MENTION_ID) return;
      event.preventDefault();
      void load(id, mention.textContent ?? "");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [load]);

  const role = [person?.OrgTitle, person?.DepartmentOrganization].filter(Boolean).join(", ");

  return (
    <Dialog open={open} onOpenChange={setOpen} title={name || M.title}>
      <div className="flex flex-col gap-3" data-testid="mention-overview">
        {problem ? (
          <p className="text-sm text-ink-muted">{problem}</p>
        ) : !person ? (
          <p className="text-sm text-ink-muted">{appMessages.loading}</p>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {(
                [
                  [M.role, role || null],
                  [M.projectRole, person.ProjectRole],
                  [M.email, person.EmailAddress],
                  [M.phone, person.Mobile ?? person.PhoneNumber],
                  [M.location, person.PhysicalLocation],
                  [M.engagement, person.EngagementLevel],
                ] as Array<[string, string | null]>
              )
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label} className="flex flex-col">
                    <dt className="text-ink-muted">{label}</dt>
                    <dd className="wrap-anywhere text-ink">{value}</dd>
                  </div>
                ))}
            </dl>
            <Link
              href={`/projects/${person.ProjectId}/stakeholders`}
              className="inline-flex min-h-control items-center text-sm font-medium text-accent"
              data-testid="mention-open-stakeholders"
              onClick={() => setOpen(false)}
            >
              {M.openStakeholders}
            </Link>
          </>
        )}
      </div>
    </Dialog>
  );
}
