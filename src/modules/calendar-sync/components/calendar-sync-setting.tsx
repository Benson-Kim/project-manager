"use client";

import { calendarConnect } from "@/lib/messages/calendar";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { calendarSync as calendarSyncMessages } from "@/lib/messages/projects";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorSummary } from "@/components/ui/form/error-summary";
import { Field } from "@/components/ui/form/field";
import { Input } from "@/components/ui/form/inputs";
import { PasswordInput } from "@/components/ui/form/password-input";
import { useToast } from "@/components/ui/toast";
import { notifySaved } from "@/lib/cross-window";
import {
  connectIcloudAction,
  deleteCalendarConnectionAction,
  startCalendarConnectAction,
  syncCalendarConnectionAction,
} from "../actions/connections";
import { CALENDAR_SIGN_IN_EVENT } from "../connect-outcome";
import type { ReachableConnection } from "../connection-reach";
import { CALENDAR_PROVIDERS, type CalendarProvider } from "../two-way/providers";
import { connectionLine, type ConnectNotice, syncNotice } from "./sync-notice";
import { useKeptFocus } from "./use-kept-focus";

const M = calendarSyncMessages.twoWay;

type Props = {
  connections: ReachableConnection[];
  ready: Record<CalendarProvider, boolean>;
  notice?: ConnectNotice | null;
  readOnly?: boolean;
};

type IcloudErrors = { appleId?: string[]; appPassword?: string[] };

/** A sign-in open in the browser: `before` is how that connection looked when it was started. */
type PendingSignIn = { provider: CalendarProvider; before: string };

const snapshot = (connections: ReachableConnection[], provider: CalendarProvider) =>
  JSON.stringify(connections.find((c) => c.provider === provider) ?? null);

/**
 * A button that stays in the tab order while it cannot be used, so the keyboard does not lose its
 * place and the reason it points to can be read.
 */
export function ActionButton({
  unavailable,
  onClick,
  ...props
}: Omit<ButtonProps, "onClick" | "variant" | "type"> & {
  unavailable: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      {...props}
      type="button"
      variant="secondary"
      aria-disabled={unavailable || undefined}
      onClick={() => {
        if (!unavailable) onClick();
      }}
    />
  );
}

/**
 * Two-way sync with the person's own Google, Outlook or iCloud calendar. Google and Outlook sign in
 * at the provider; iCloud takes an Apple ID and an app-specific password, which never comes back.
 */
export function CalendarSyncSetting({
  connections,
  ready,
  notice = null,
  readOnly = false,
}: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const { announce } = useAnnouncer();
  const { rootRef, onFocus, focusNext } = useKeptFocus();
  const [error, setError] = useState<string | null>(notice?.tone === "error" ? notice.text : null);
  const [movedBack, setMovedBack] = useState(0);
  const [disconnecting, setDisconnecting] = useState<ReachableConnection | null>(null);
  const [icloudOpen, setIcloudOpen] = useState(false);
  const [icloudErrors, setIcloudErrors] = useState<IcloudErrors>({});
  const [signIn, setSignIn] = useState<PendingSignIn | null>(null);
  const [pending, start] = useTransition();
  const noticeShown = useRef(false);
  const running = useRef(false);

  useEffect(() => {
    if (!notice || noticeShown.current) return;
    noticeShown.current = true;
    if (notice.tone === "success") toast({ variant: "success", title: notice.text });
    const { pathname, hash } = window.location;
    window.history.replaceState(null, "", `${pathname}${hash}`);
  }, [notice, toast]);

  // The desktop app says here how a sign-in in the browser ended, or that none is coming.
  useEffect(() => {
    const ended = () => setSignIn(null);
    window.addEventListener(CALENDAR_SIGN_IN_EVENT, ended);
    return () => window.removeEventListener(CALENDAR_SIGN_IN_EVENT, ended);
  }, []);

  // A window that does not hear that sees the connection itself change.
  if (signIn && snapshot(connections, signIn.provider) !== signIn.before) setSignIn(null);

  const connectedBy = new Map(connections.map((c) => [c.provider, c]));
  const unconnected = CALENDAR_PROVIDERS.filter((provider) => !connectedBy.has(provider));
  const nothingReady = CALENDAR_PROVIDERS.every((provider) => !ready[provider]);

  const quiet = () => {
    setSignIn(null);
    setError(null);
  };
  const fail = (message: string) => {
    setSignIn(null);
    setError(message);
  };
  const run = (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    quiet();
    start(async () => {
      try {
        await work();
      } catch {
        setDisconnecting(null);
        fail(errorsMessages.INTERNAL);
      } finally {
        running.current = false;
      }
    });
  };
  const changed = (title?: string) => {
    if (title) toast({ variant: "success", title });
    router.refresh();
    notifySaved();
  };

  const icloudButton = () => (connectedBy.has("icloud") ? "action-icloud" : "connect-icloud");
  const connect = (provider: CalendarProvider) => {
    if (provider === "icloud") {
      quiet();
      setIcloudErrors({});
      return setIcloudOpen(true);
    }
    run(async () => {
      const result = await startCalendarConnectAction({ provider });
      if (!result.ok) return fail(result.error.message);
      if (result.data.outcome !== "redirect") return fail(result.data.message);
      // The desktop app opens the browser and this page stays; elsewhere the page leaves.
      if ("desktop" in window) {
        setSignIn({ provider, before: snapshot(connections, provider) });
        announce(calendarConnect.finishInBrowser);
      }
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
        return fail(result.error.message);
      }
      if (result.data.outcome !== "connected") return fail(result.data.message);
      focusNext("action-icloud");
      setIcloudOpen(false);
      changed(result.data.anotherAccount ? calendarConnect.otherAccountConnected : M.connected);
    });

  const closeIcloud = () => {
    focusNext(icloudButton());
    quiet();
    setIcloudOpen(false);
  };

  const syncNow = (connection: ReachableConnection) =>
    run(async () => {
      const result = await syncCalendarConnectionAction({
        calendarConnectionId: connection.calendarConnectionId,
      });
      if (!result.ok) {
        fail(result.error.message);
        return router.refresh();
      }
      const notice = syncNotice(result.data, M.reconnect);
      const moved = notice.movedBack ?? 0;
      setMovedBack(moved);
      if (moved > 0) announce(`${M.movedBack} (${moved})`);
      if (notice.tone === "error") {
        fail(notice.text);
        return router.refresh();
      }
      changed(notice.text);
    });

  const disconnect = () =>
    run(async () => {
      if (!disconnecting) return;
      const { provider, calendarConnectionId } = disconnecting;
      const result = await deleteCalendarConnectionAction({ calendarConnectionId });
      setDisconnecting(null);
      if (!result.ok) {
        fail(result.error.message);
        // Another window may have removed it already.
        return router.refresh();
      }
      setMovedBack(0);
      focusNext(`connect-${provider}`);
      if (result.data.revocation !== "failed") return changed(M.disconnected);
      // It did disconnect, so this is a task for the person, not a failure; it stays until closed.
      const title = calendarConnect.disconnectedNotRevoked(M.providers[provider]);
      toast({ variant: "warning", title, persist: true });
      changed();
    });

  return (
    <div
      ref={rootRef}
      onFocus={onFocus}
      tabIndex={-1}
      role="group"
      aria-label={M.title}
      data-testid="calendar-sync-setting"
      className="flex flex-col gap-3 text-sm"
    >
      <p className="text-ink-muted">{M.intro}</p>
      <ErrorSummary message={error} />
      {movedBack > 0 ? (
        <p className="text-ink" data-testid="calendar-sync-moved-back">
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
            <ConnectionRow
              key={connection.calendarConnectionId}
              connection={connection}
              ready={ready[connection.provider]}
              readOnly={readOnly}
              pending={pending}
              onConnect={() => connect(connection.provider)}
              onSync={() => syncNow(connection)}
              onDisconnect={() => {
                setSignIn(null);
                setDisconnecting(connection);
              }}
            />
          ))}
        </ul>
      )}
      {icloudOpen ? (
        <form
          onSubmit={(event) => {
            // Not a form action: that empties the boxes even when Apple says no.
            event.preventDefault();
            connectIcloud(new FormData(event.currentTarget));
          }}
          className="flex flex-col gap-2"
          data-testid="calendar-sync-icloud"
        >
          <Field label={M.appleId} name="appleId" errors={icloudErrors.appleId}>
            <Input name="appleId" type="email" autoComplete="username" autoFocus required />
          </Field>
          <Field label={M.appPassword} name="appPassword" errors={icloudErrors.appPassword}>
            <PasswordInput name="appPassword" autoComplete="off" required />
          </Field>
          <p className="text-ink-muted">{M.appPasswordHint}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={closeIcloud}>
              {actionsMessages.cancel}
            </Button>
            <Button type="submit" pending={pending}>
              {M.connect(M.providers.icloud)}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex flex-wrap justify-end gap-2">
            {unconnected.map((provider) => (
              <ActionButton
                key={provider}
                unavailable={pending || readOnly || !ready[provider]}
                aria-describedby={ready[provider] ? undefined : `calendar-unavailable-${provider}`}
                onClick={() => connect(provider)}
                data-focus={`connect-${provider}`}
                data-testid={`calendar-sync-connect-${provider}`}
              >
                {M.connect(M.providers[provider])}
              </ActionButton>
            ))}
          </div>
          {unconnected
            .filter((provider) => !ready[provider])
            .map((provider) => (
              <p
                key={provider}
                id={`calendar-unavailable-${provider}`}
                className="text-right text-ink-muted"
              >
                {calendarConnect.unavailable(M.providers[provider])}
              </p>
            ))}
        </>
      )}
      {signIn ? <p className="text-ink">{calendarConnect.finishInBrowser}</p> : null}
      <ConfirmDialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={M.disconnectTitle(disconnecting ? M.providers[disconnecting.provider] : "")}
        body={M.disconnectWarning}
        confirmLabel={M.disconnect}
        onConfirm={disconnect}
        pending={pending}
      >
        {disconnecting?.provider === "google" ? (
          <p className="text-sm text-ink">{calendarConnect.otherComputers}</p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

function ConnectionRow({
  connection,
  ready,
  readOnly,
  pending,
  onConnect,
  onSync,
  onDisconnect,
}: {
  connection: ReachableConnection;
  ready: boolean;
  readOnly: boolean;
  pending: boolean;
  onConnect: () => void;
  onSync: () => void;
  onDisconnect: () => void;
}) {
  const { provider } = connection;
  const line = connectionLine(connection, ready);
  const sync = line.action === "syncNow";
  const lineId = `calendar-status-${provider}`;
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-2"
      data-testid={`calendar-sync-${provider}`}
    >
      <div className="min-w-0 break-words">
        <p className="font-medium text-ink">
          {M.providers[provider]}{" "}
          <span className="font-normal text-ink-muted">{connection.accountEmail}</span>
        </p>
        <p id={lineId} className={line.tone === "error" ? "text-danger" : "text-ink-muted"}>
          {line.text}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* One button for both, so the focus stays when a sync turns it into "Connect again". */}
        <ActionButton
          unavailable={pending || readOnly || !ready}
          aria-describedby={ready ? undefined : lineId}
          onClick={sync ? onSync : onConnect}
          data-focus={`action-${provider}`}
          data-testid={sync ? "calendar-sync-now" : undefined}
        >
          {sync ? M.syncNow : M.connectAgain}
        </ActionButton>
        <ActionButton
          unavailable={pending}
          onClick={onDisconnect}
          data-testid="calendar-sync-disconnect"
        >
          {M.disconnect}
        </ActionButton>
      </div>
    </li>
  );
}
