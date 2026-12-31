"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { copyFileName, type ConflictRecovery } from "@/components/ui/conflict-recovery";
import { notifySaved } from "@/lib/cross-window";
import { followServed, type Followed } from "@/lib/edit-row-version";
import {
  app as appMessages,
  conflictRecovery as conflictRecoveryMessages,
} from "@/lib/messages/common";
import { minutesPrint as minutesPrintMessages } from "@/lib/messages/meetings";
import { createSerialQueue } from "@/lib/serial-queue";
import { createPrintTemplateAction, setMeetingPrintLayoutAction } from "../actions/print-layout";
import {
  directionKey,
  offersKeep,
  printDirection,
  recallDirection,
  rememberDirection,
} from "../print-direction";
import type { MeetingWorkspace } from "../schemas/meeting";
import {
  layoutJson,
  resolveLayout,
  withOrientation,
  type LayoutSectionKey,
  type LayoutSource,
  type MinutesLayout,
  type PageOrientation,
} from "../schemas/print-layout";
import { TEMPLATE_NAME_MAX, type PrintTemplateRow } from "../schemas/print-template";

const P = minutesPrintMessages;
const SAVE_DELAY_MS = 800;

export type LayoutSaveStatus = "saved" | "unsaved" | "saving" | "failed" | "conflict";

const noSubscription = () => () => {};

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export interface MinutesLayoutState {
  /** What prints now: the meeting's arrangement in the direction chosen for this printout. */
  layout: MinutesLayout;
  source: LayoutSource;
  status: LayoutSaveStatus;
  /** Changes the arrangement or the look: saved to the meeting when the reader may change it. */
  change: (next: MinutesLayout, moved?: LayoutSectionKey) => void;
  /** Turns the page for this printout. */
  chooseDirection: (direction: PageOrientation) => void;
  /** The turn of the page differs from the meeting's own, and the reader may keep it there. */
  canKeepDirection: boolean;
  keepDirection: () => Promise<void>;
  /** A direction is remembered on this device for a reader who may not change the meeting. */
  directionRemembered: boolean;
  /** Gives the meeting back to the default template. */
  restoreDefault: () => Promise<void>;
  recovery: ConflictRecovery;
}

/**
 * One meeting's print layout as a reader works on it, shared by the editor's print layout and the
 * print page so both show the same page. A reader who may change the meeting has each change
 * saved to it a moment later, and "Keep for this meeting" saves a turn of the page; a stale
 * version stops the saves and opens the shared conflict dialog, keeping what the reader chose.
 * A reader who may not change it can still turn the page (remembered for them on this device)
 * and, where `formatsLocally`, format this printout without saving it.
 */
export function useMinutesLayout({
  workspace,
  templates,
  projectId,
  userId,
  canEdit,
  formatsLocally,
}: {
  workspace: MeetingWorkspace;
  templates: readonly PrintTemplateRow[];
  projectId: number;
  userId: number;
  canEdit: boolean;
  formatsLocally: boolean;
}): MinutesLayoutState {
  const router = useRouter();
  const { announce } = useAnnouncer();
  const meetingId = workspace.meeting.MeetingId;
  const resolved = useMemo(
    () =>
      resolveLayout({
        meetingLayoutJson: workspace.meeting.PrintLayoutJson,
        templates,
        projectId,
        userId,
      }),
    [workspace.meeting.PrintLayoutJson, templates, projectId, userId],
  );
  const resolvedJson = JSON.stringify(resolved.layout);
  const [draft, setDraft] = useState(resolved.layout);
  const [status, setStatus] = useState<LayoutSaveStatus>("saved");
  const [seenJson, setSeenJson] = useState(resolvedJson);
  if (seenJson !== resolvedJson) {
    setSeenJson(resolvedJson);
    if (status === "saved") setDraft(resolved.layout);
  }

  const storeKey = directionKey(userId, meetingId);
  const remembered = useSyncExternalStore(
    noSubscription,
    () => (canEdit ? null : recallDirection(browserStorage(), storeKey)),
    () => null,
  );
  const [picked, setPicked] = useState<PageOrientation | null>(null);
  const layout = withOrientation(
    draft,
    printDirection({ picked, remembered, layout: draft.page.orientation, canEdit }),
  );

  const served = { rowVer: workspace.meeting.RowVer, value: layoutJson(resolved.layout) };
  const heldRef = useRef<Followed<number, string | null>>(served);
  const servedRef = useRef(served);
  const [queue] = useState(createSerialQueue);
  useEffect(() => {
    servedRef.current = served;
    const showsServed = JSON.stringify(draft) === resolvedJson;
    heldRef.current = followServed(heldRef.current, served, showsServed ? served.value : undefined);
  });
  const latest = useRef(layout);
  useEffect(() => {
    latest.current = layout;
  });

  const chooseDirection = (direction: PageOrientation) => {
    setPicked(direction);
    if (!canEdit) rememberDirection(browserStorage(), storeKey, direction);
  };

  const change = (next: MinutesLayout, moved?: LayoutSectionKey) => {
    if (canEdit ? status === "conflict" : !formatsLocally) return;
    setDraft(next);
    if (canEdit) {
      setPicked(null);
      setStatus((current) => (current === "saving" ? current : "unsaved"));
    } else if (next.page.orientation !== layout.page.orientation) {
      chooseDirection(next.page.orientation);
    }
    if (moved) {
      const position = next.sections.findIndex((s) => s.key === moved) + 1;
      announce(P.moved(P.sectionNames[moved], position, next.sections.length));
    }
  };

  const send = async (next: MinutesLayout | null): Promise<boolean> => {
    const json = next ? layoutJson(next) : null;
    setStatus("saving");
    heldRef.current = followServed(heldRef.current, servedRef.current);
    const result = await setMeetingPrintLayoutAction({
      meetingId,
      layout: next,
      rowVer: heldRef.current.rowVer,
    });
    if (!result.ok) {
      const stale = result.error.code === "CONFLICT" || result.error.code === "NOT_FOUND";
      setStatus(stale ? "conflict" : "failed");
      return false;
    }
    if (result.data.RowVer !== undefined) {
      heldRef.current = { rowVer: result.data.RowVer, value: json };
    }
    const changedSince = next !== null && layoutJson(latest.current) !== json;
    setStatus(changedSince ? "unsaved" : "saved");
    router.refresh();
    notifySaved();
    return true;
  };

  const save = (next: MinutesLayout | null) => queue.run(() => send(next));

  useEffect(() => {
    if (status !== "unsaved") return;
    const timer = setTimeout(() => void save(latest.current), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // The save reads the latest layout itself; a new change restarts the wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, draft]);

  const keepDirection = async () => {
    if (!canEdit || status === "conflict") return;
    const kept = layout;
    setDraft(kept);
    setPicked(null);
    latest.current = kept;
    if (await save(kept)) announce(P.directionKept);
  };

  const recovery: ConflictRecovery = {
    unsavedCopy: () => ({
      fileName: copyFileName(
        conflictRecoveryMessages.fileName(workspace.meeting.Subject ?? appMessages.untitled),
        "json",
      ),
      type: "application/json",
      content: layoutJson(latest.current),
    }),
    saveAsNew: canEdit
      ? async () => {
          const result = await createPrintTemplateAction({
            name: conflictRecoveryMessages
              .copyOf(workspace.meeting.Subject ?? appMessages.untitled)
              .slice(0, TEMPLATE_NAME_MAX),
            projectId: null,
            layout: latest.current,
          });
          if (!result.ok) return { ok: false, message: result.error.message };
          router.refresh();
          notifySaved();
          return { ok: true };
        }
      : undefined,
  };

  return {
    layout,
    source: resolved.source,
    status,
    change,
    chooseDirection,
    canKeepDirection:
      status !== "conflict" &&
      offersKeep({
        canEdit,
        shown: layout.page.orientation,
        stored: draft.page.orientation,
      }),
    keepDirection,
    directionRemembered: !canEdit && (picked !== null || remembered !== null),
    restoreDefault: async () => {
      if (canEdit) await save(null);
    },
    recovery,
  };
}
