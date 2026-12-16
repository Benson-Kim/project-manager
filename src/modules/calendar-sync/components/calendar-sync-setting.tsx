"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { PasswordInput } from "@/components/ui/form/password-input";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import { formatDateTime } from "@/lib/format";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { calendarSync as calendarSyncMessages } from "@/lib/messages/projects";
import {
  connectIcloudAction,
  deleteCalendarConnectionAction,
  startCalendarConnectAction,
  syncCalendarConnectionAction,
} from "../actions/connections";
import type { CalendarConnectionSummary } from "../repository/calendar-connection";
import { CALENDAR_PROVIDERS, type CalendarProvider } from "../two-way/providers";
import { type ConnectNotice, syncNotice } from "./sync-notice";

const M = calendarSyncMessages.twoWay;

type Props = {
  connections: CalendarConnectionSummary[];
  ready: Record<CalendarProvider, boolean>;
  notice?: ConnectNotice | null;
};

type IcloudErrors = { appleId?: string[]; appPassword?: string[] };

/**
 * Two-way sync with the person's own Google, Outlook or iCloud calendar. Google and Outlook sign in
 * at the provider; iCloud takes an Apple ID and an app-specific password, which never comes back.
 */
export function CalendarSyncSetting({ connections, ready, notice = null }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [error, setError] = useState<string | null>(notice?.tone === "error" ? notice.text : null);
  const [movedBack, setMovedBack] = useState(0);
  const [disconnecting, setDisconnecting] = useState<CalendarConnectionSummary | null>(null);
  const [icloudOpen, setIcloudOpen] = useState(false);
  const [icloudErrors, setIcloudErrors] = useState<IcloudErrors>({});
  const [pending, start] = useTransition();
  const noticeShown = useRef(false);

  useEffect(() => {
    if (!notice || noticeShown.current) return;
    noticeShown.current = true;
    if (notice.tone === "success") toast({ variant: "success", title: notice.text });
    const { pathname, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}${hash}`);
  }, [notice, toast]);

  const connectedBy = new Map(connections.map((c) => [c.provider, c]));
  const nothingReady = CALENDAR_PROVIDERS.every((provider) => !ready[provider]);

  const run = (work: () => Promise<void>) => {
    setError(null);
    start(async () => {
      try {
        await work();
      } catch {
        setError(errorsMessages.INTERNAL);
      }
    });
  };
  const changed = (title?: string) => {
    if (title) toast({ variant: "success", title });
    router.refresh();
    notifySaved();
  };

  const connect = (provider: CalendarProvider) => {
    if (provider === "icloud") return setIcloudOpen(true);
    run(async () => {
      const result = await startCalendarConnectAction({ provider });
      if (!result.ok) return setError(result.error.message);
      if (result.data.outcome !== "redirect") return setError(result.data.message);
      window.location.assign(result.data.url);
    });
  };

  const connectIcloud = (form: FormData) =>
    run(async () => {
      setIcloudErrors({});
      const result = await connectIcloudAction({
        appleId: String(form.get("appleId") ?? ""),
        appPassword: String(form.get("appPassword") ?? ""),
      });
      if (!result.ok) {
        setIcloudErrors((result.error.fieldErrors ?? {}) as IcloudErrors);
        return setError(result.error.message);
      }
      if (result.data.outcome !== "connected") return setError(result.data.message);
      setIcloudOpen(false);
      changed(M.connected);
    });

  const syncNow = (connection: CalendarConnectionSummary) =>
    run(async () => {
      const result = await syncCalendarConnectionAction({
        calendarConnectionId: connection.calendarConnectionId,
      });
      if (!result.ok) return setError(result.error.message);
      const notice = syncNotice(result.data, connection.lastError ?? M.connectAgain);
      if (notice.tone === "error") {
        setError(notice.text);
        return router.refresh();
      }
      setMovedBack(notice.movedBack);
      changed(notice.text);
    });

  const disconnect = () =>
    run(async () => {
      if (!disconnecting) return;
      const result = await deleteCalendarConnectionAction({
        calendarConnectionId: disconnecting.calendarConnectionId,
      });
      setDisconnecting(null);
      if (!result.ok) return setError(result.error.message);
      setMovedBack(0);
      changed(M.disconnected);
    });

  return (
    <div data-testid="calendar-sync-setting" className="flex flex-col gap-3 text-sm">
      <p className="text-ink-muted">{M.intro}</p>
      <ErrorSummary message={error} />
      {movedBack > 0 ? (
        <p role="status" className="text-ink" data-testid="calendar-sync-moved-back">
          {M.movedBack} ({movedBack})
        </p>
      ) : null}
      {connections.length === 0 ? (
        <p className="text-ink-muted" data-testid="calendar-sync-status">
          {nothingReady ? M.notSetUp : M.none}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {connections.map((connection) => (
            <li
              key={connection.calendarConnectionId}
              className="flex flex-wrap items-center justify-between gap-2"
              data-testid={`calendar-sync-${connection.provider}`}
            >
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {M.providers[connection.provider]}{" "}
                  <span className="font-normal text-ink-muted">{connection.accountEmail}</span>
                </p>
                <p className={connection.status === "active" ? "text-ink-muted" : "text-danger"}>
                  {connection.status !== "active" && connection.lastError
                    ? connection.lastError
                    : connection.lastSync
                      ? M.lastSync(formatDateTime(connection.lastSync))
                      : M.neverSynced}
                </p>
              </div>
              <div className="flex gap-2">
                {connection.status === "reconnect" ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending || !ready[connection.provider]}
                    onClick={() => connect(connection.provider)}
                  >
                    {M.connectAgain}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending || !ready[connection.provider]}
                    onClick={() => syncNow(connection)}
                    data-testid="calendar-sync-now"
                  >
                    {M.syncNow}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => setDisconnecting(connection)}
                  data-testid="calendar-sync-disconnect"
                >
                  {M.disconnect}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {icloudOpen ? (
        <form
          action={connectIcloud}
          className="flex flex-col gap-2"
          data-testid="calendar-sync-icloud"
        >
          <Field label={M.appleId} name="appleId" errors={icloudErrors.appleId}>
            <Input name="appleId" type="email" autoComplete="username" required />
          </Field>
          <Field label={M.appPassword} name="appPassword" errors={icloudErrors.appPassword}>
            <PasswordInput name="appPassword" autoComplete="off" required />
          </Field>
          <p className="text-ink-muted">{M.appPasswordHint}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setIcloudOpen(false)}>
              {actionsMessages.cancel}
            </Button>
            <Button type="submit" pending={pending}>
              {M.connect(M.providers.icloud)}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          {CALENDAR_PROVIDERS.filter((provider) => !connectedBy.has(provider)).map((provider) => (
            <Button
              key={provider}
              type="button"
              variant="secondary"
              disabled={pending || !ready[provider]}
              title={ready[provider] ? undefined : M.notSetUp}
              onClick={() => connect(provider)}
              data-testid={`calendar-sync-connect-${provider}`}
            >
              {M.connect(M.providers[provider])}
            </Button>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={M.disconnectTitle(disconnecting ? M.providers[disconnecting.provider] : "")}
        body={M.disconnectWarning}
        confirmLabel={M.disconnect}
        onConfirm={disconnect}
        pending={pending}
      />
    </div>
  );
}
