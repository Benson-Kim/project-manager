"use client";

import { useEffect, useRef, useState } from "react";
import { editSessionHeartbeatAction } from "../actions";
import {
  RELEASE_URL,
  type EditMode,
  type EditSessionEntity,
  type PresenceUser,
} from "../schemas/edit-session";
import { nextDecision, startEditSession, type EditDecision } from "./edit-session-controller";

export interface EditSession {
  /** The other people with this record open, by name. */
  others: PresenceUser[];
  /** Someone else was editing when this editor opened: it shows the record without editing it. */
  viewOnly: boolean;
  /** The user's explicit choice to edit while someone else is. */
  editAnyway: () => void;
}

function release(entityName: EditSessionEntity, entityId: number, clientId: string): void {
  const body = JSON.stringify({ entityName, entityId, clientId });
  if (typeof navigator !== "undefined" && navigator.sendBeacon?.(RELEASE_URL, body)) return;
  void fetch(RELEASE_URL, {
    method: "POST",
    body,
    keepalive: true,
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
  }).catch(() => undefined);
}

/**
 * Presence on one record's editor: a heartbeat every 15 seconds while it is open, a release by
 * sendBeacon when the page goes and on unmount, the others on the record by name, and an
 * advisory view-only state when someone else was already editing, lifted by "Edit anyway".
 * Advisory only: saves still go through the record's own version check.
 */
export function useEditSession({
  entity,
  entityId,
  canEdit,
}: {
  entity: EditSessionEntity;
  /** Null while there is no record open (an empty notebook). */
  entityId: number | null;
  canEdit: boolean;
}): EditSession {
  const [others, setOthers] = useState<PresenceUser[]>([]);
  const [decision, setDecision] = useState<EditDecision>("pending");
  const [overridden, setOverridden] = useState(false);
  const key = `${entity}:${entityId ?? ""}`;
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setOthers([]);
    setDecision("pending");
    setOverridden(false);
  }

  const editing = canEdit && (overridden || decision === "edit");
  const mode: EditMode = editing ? "edit" : "view";
  const modeRef = useRef(mode);
  const handle = useRef<{ beatNow: () => void } | null>(null);

  useEffect(() => {
    if (entityId === null) return;
    const clientId = crypto.randomUUID();
    const running = startEditSession({
      transport: {
        beat: async (current) => {
          const result = await editSessionHeartbeatAction({
            entityName: entity,
            entityId,
            clientId,
            mode: current,
          });
          return result.ok ? result.data.others : null;
        },
        release: () => release(entity, entityId, clientId),
      },
      mode: () => modeRef.current,
      onPresence: (next) => {
        setOthers(next);
        setDecision((current) => nextDecision(current, next));
      },
      events: window,
    });
    handle.current = running;
    return () => {
      handle.current = null;
      running.stop();
    };
  }, [entity, entityId]);

  useEffect(() => {
    if (modeRef.current === mode) return;
    modeRef.current = mode;
    handle.current?.beatNow();
  }, [mode]);

  return {
    others,
    viewOnly: canEdit && decision === "advised" && !overridden,
    editAnyway: () => setOverridden(true),
  };
}
