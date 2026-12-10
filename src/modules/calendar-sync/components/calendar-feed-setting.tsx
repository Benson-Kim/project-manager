"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Input } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { formatDateTime } from "@/lib/format";
import { messages } from "@/lib/messages";
import { createCalendarFeedAction, revokeCalendarFeedAction } from "../actions";
import type { CalendarFeed } from "../repository/calendar-feed";

const M = messages.calendarSync.feed;

/**
 * The signed-in person's private calendar subscription link (ADR-0086 §2.1). A new link's address
 * is shown once, to copy into Google, Outlook or Apple Calendar; afterwards only when it was made
 * and last fetched. Replacing or turning it off stops calendars that use the old one.
 */
export function CalendarFeedSetting({ feed }: { feed: CalendarFeed | null }) {
  const router = useRouter();
  const { toast } = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"replace" | "revoke" | null>(null);
  const [pending, start] = useTransition();

  const run = (work: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch {
        setError(messages.errors.INTERNAL);
      }
    });
  };
  const create = () =>
    run(async () => {
      const result = await createCalendarFeedAction({});
      setConfirm(null);
      if (!result.ok) return setError(result.error.message);
      setUrl(result.data.url);
      router.refresh();
      notifySaved();
    });
  const revoke = () =>
    run(async () => {
      const result = await revokeCalendarFeedAction({});
      setConfirm(null);
      if (!result.ok) return setError(result.error.message);
      setUrl(null);
      toast({ variant: "success", title: M.revoked });
      router.refresh();
      notifySaved();
    });
  const copy = () =>
    url &&
    void navigator.clipboard?.writeText(url).then(
      () => toast({ variant: "success", title: M.copied }),
      () => undefined,
    );

  return (
    <div data-testid="calendar-feed-setting" className="flex flex-col gap-3 text-sm">
      <p className="text-ink">{M.intro}</p>
      <p className="text-ink-muted">{M.scope}</p>
      <ErrorSummary message={error} />
      {url ? (
        <div className="flex flex-col gap-2" data-testid="calendar-feed-new">
          <p role="status" className="font-medium text-ink">
            {M.created}
          </p>
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label={M.linkLabel}
              value={url}
              data-testid="calendar-feed-url"
              onFocus={(event) => event.currentTarget.select()}
              className="min-w-0 flex-1 font-mono text-xs"
            />
            <Button
              type="button"
              variant="secondary"
              onClick={copy}
              data-testid="calendar-feed-copy"
            >
              {M.copy}
            </Button>
          </div>
          <p className="text-ink-muted">{M.howTo}</p>
          <p className="text-ink-muted">{M.secret}</p>
        </div>
      ) : feed ? (
        <p className="text-ink-muted" data-testid="calendar-feed-status">
          {M.createdOn(formatDateTime(feed.createdAt))}{" "}
          {feed.lastUsedAt ? M.lastUsed(formatDateTime(feed.lastUsedAt)) : M.neverUsed}
        </p>
      ) : (
        <p className="text-ink-muted" data-testid="calendar-feed-status">
          {M.none}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {feed ? (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => setConfirm("revoke")}
            data-testid="calendar-feed-revoke"
          >
            {M.revoke}
          </Button>
        ) : null}
        <Button
          type="button"
          pending={pending && confirm === null}
          onClick={() => (feed ? setConfirm("replace") : create())}
          data-testid="calendar-feed-create"
        >
          {feed ? M.replace : M.create}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm === "revoke" ? M.revoke : M.replace}
        body={M.replaceWarning}
        confirmLabel={confirm === "revoke" ? M.revoke : M.replace}
        onConfirm={confirm === "revoke" ? revoke : create}
        pending={pending}
      />
    </div>
  );
}
