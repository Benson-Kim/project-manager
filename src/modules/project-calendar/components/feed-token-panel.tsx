"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import { formatDate } from "@/lib/format";
import { notifySaved } from "@/lib/cross-window";
import { projectCalendar as projectCalendarMessages } from "@/lib/messages/projects";
import type { ProjectLinkAddress } from "@/modules/calendar-sync/feed-origin";
import { createCalendarFeedTokenAction, revokeCalendarFeedTokenAction } from "../actions";
import { FEED_LABEL_MAX, type FeedToken } from "../schemas/project-calendar";

const F = projectCalendarMessages.feeds;

/** At most this many live links per person (the proc refuses the next one). */
const FEED_LIMIT = 10;

/**
 * The viewer's own calendar links for this project. A new link's address is shown once, in a
 * dialog, and never again: only its hash is kept. After that the list shows names and dates,
 * and each link can be turned off. Where no link can be made, the panel says so and still lists
 * the ones already made.
 */
export function FeedTokenPanel({
  projectId,
  tokens,
  totalLive,
  reach,
}: {
  projectId: number;
  tokens: readonly FeedToken[];
  /** Every live link the viewer has, on any project, against the limit. */
  totalLive: number;
  /** Which calendars can read a link made here; null when no link can be made. */
  reach: ProjectLinkAddress["reach"] | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [label, setLabel] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<FeedToken | null>(null);
  const [pending, startTransition] = useTransition();
  const available = reach !== null;
  const atLimit = totalLive >= FEED_LIMIT;

  function create(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await createCalendarFeedTokenAction({ projectId, label });
      if (!result.ok) return setError(result.error.message);
      setCreated(result.data.url);
      setLabel("");
      router.refresh();
      notifySaved();
    });
  }

  function revoke(token: FeedToken) {
    startTransition(async () => {
      const result = await revokeCalendarFeedTokenAction({
        calendarFeedTokenId: token.calendarFeedTokenId,
      });
      setRevoking(null);
      if (!result.ok) return toast({ variant: "error", title: result.error.message });
      toast({ variant: "success", title: F.revoked });
      router.refresh();
      notifySaved();
    });
  }

  const name = (token: FeedToken) => token.label ?? F.untitled;

  return (
    <Panel
      id="calendar-links"
      title={F.heading}
      collapsible
      defaultOpen={false}
      testId="calendar-links"
    >
      <p className="text-sm text-ink-muted">
        {available ? `${F.intro[reach]} ${F.neverShared}` : F.unavailable}
      </p>
      {available ? (
        <form onSubmit={create} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1">
            <Field label={F.label} name="calendarLinkLabel">
              <Input
                value={label}
                maxLength={FEED_LABEL_MAX}
                onChange={(event) => setLabel(event.target.value)}
                disabled={atLimit}
              />
            </Field>
          </div>
          <Button
            type="submit"
            pending={pending}
            disabled={atLimit}
            data-testid="calendar-link-create"
          >
            {F.create}
          </Button>
        </form>
      ) : null}
      {available && atLimit ? <p className="mt-2 text-xs text-ink-muted">{F.limit}</p> : null}
      {error ? (
        <p className="mt-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {tokens.length === 0 ? (
        available ? (
          <p className="mt-3 text-sm text-ink-muted">{F.none}</p>
        ) : null
      ) : (
        <ul className="mt-3 divide-y divide-line" data-testid="calendar-link-list">
          {tokens.map((token) => (
            <li key={token.calendarFeedTokenId} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{name(token)}</p>
                <p className="text-xs text-ink-muted">
                  {F.createdOn(formatDate(token.createdAtUtc))} ·{" "}
                  {token.lastUsedAtUtc ? F.lastUsed(formatDate(token.lastUsedAtUtc)) : F.neverUsed}
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="compact"
                aria-label={F.revokeLabel(name(token))}
                onClick={() => setRevoking(token)}
              >
                {F.revoke}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={created !== null}
        onOpenChange={(open) => (open ? undefined : setCreated(null))}
        title={F.createdTitle}
      >
        <p className="text-sm text-ink">{F.createdBody}</p>
        <Input
          readOnly
          value={created ?? ""}
          aria-label={F.createdTitle}
          data-testid="calendar-link-url"
          className="mt-3"
          onFocus={(event) => event.currentTarget.select()}
        />
        <DialogActions onCancel={() => setCreated(null)}>
          <Button
            type="button"
            onClick={() => {
              if (!created) return;
              void navigator.clipboard
                ?.writeText(created)
                .then(() => toast({ variant: "success", title: F.copied }))
                .catch(() => undefined);
            }}
          >
            {F.copy}
          </Button>
        </DialogActions>
      </Dialog>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => (open ? undefined : setRevoking(null))}
        title={revoking ? F.revokeTitle(name(revoking)) : ""}
        body={F.revokeBody}
        confirmLabel={F.revoke}
        pending={pending}
        onConfirm={() => (revoking ? revoke(revoking) : undefined)}
      />
    </Panel>
  );
}
