import Link from "next/link";
import { PANEL_BODY, PANEL_SHELL } from "@/components/ui/panel-styles";
import { formatDate } from "@/lib/format";
import { messages } from "@/lib/messages";
import { listMyMentions } from "../repository/mentions";

const M = messages.mentions;

/**
 * Where the signed-in person has been named (migration 106) — the answer to
 * "show me where I am needed". It shows nothing at all when nobody has named
 * them, so the page is not taken up by an empty box.
 *
 * Every row here has already been filtered to a project this person can open:
 * the proc matches them to a stakeholder by email and resolves their access
 * per project, so a mention of a namesake on a project they cannot see is not
 * in the list to begin with.
 */
export async function MentionedMePanel({ userId }: { userId: number }) {
  const mentions = await listMyMentions(userId, 10);
  if (mentions.length === 0) return null;

  return (
    <section
      aria-labelledby="mentioned-me-heading"
      className={PANEL_SHELL}
      data-testid="mentioned-me"
    >
      <div className="border-b border-line px-4 py-2.5">
        <h2
          id="mentioned-me-heading"
          className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
        >
          {M.mentionedMe}
        </h2>
      </div>
      <div className={PANEL_BODY}>
        <ul className="flex flex-col divide-y divide-line">
          {mentions.map((mention) => (
            <li key={mention.MentionId} className="py-2 first:pt-0 last:pb-0">
              <Link
                href={
                  mention.MeetingId
                    ? `/projects/${mention.ProjectId}/meetings/${mention.MeetingId}`
                    : `/projects/${mention.ProjectId}`
                }
                className="flex min-h-control flex-col justify-center text-sm"
                data-testid="mentioned-me-row"
              >
                <span className="font-medium text-accent wrap-anywhere">
                  {mention.MeetingSubject ?? M.inTheProject}
                </span>
                <span className="text-xs text-ink-muted">
                  {mention.ProjectName} · {formatDate(mention.CreatedAtUtc)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
