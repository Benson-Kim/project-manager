"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FULLSCREEN_FRAME, useFullscreen } from "@/components/shell/use-fullscreen";
import { PrinterIcon } from "@/components/ui/printer-icon";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import {
  copyFileName,
  saveTwoStepCopy,
  type ConflictRecovery,
} from "@/components/ui/conflict-recovery";
import { usePrintWhenReady } from "@/components/ui/print-button";
import { RowActions } from "@/components/ui/row-actions";
import { SaveDot } from "@/components/ui/save-dot";
import { Toolbar } from "@/components/ui/toolbar";
import { notifySaved } from "@/lib/cross-window";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { conflictRecovery } from "@/lib/messages/common";
import { whiteboard as M } from "@/lib/messages/diagrams";
import { EditPresence } from "@/modules/edit-sessions/components/edit-presence";
import { useEditSession } from "@/modules/edit-sessions/components/use-edit-session";
import { EDIT_SESSION_ENTITIES } from "@/modules/edit-sessions/schemas/edit-session";
import { createWhiteboardAction, saveWhiteboardAction } from "../actions";
import type { BoardScene } from "../model/scene";
import {
  readBoardScene,
  WHITEBOARD_NAME_MAX,
  type WhiteboardRow,
  type WhiteboardSummary,
} from "../schemas/whiteboard";
import type { SaveStatus } from "@/components/shell/use-drawing-save";
import { useWhiteboardSave } from "./use-whiteboard-save";
import type { BoardControls } from "./whiteboard-canvas";
import { WhiteboardMenu } from "./whiteboard-menu";

const WhiteboardCanvas = dynamic(() => import("./whiteboard-canvas"), { ssr: false });

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: M.saved,
  unsaved: M.unsaved,
  saving: M.saving,
  failed: M.saveFailed,
  conflict: conflictRecovery.status,
  tooLarge: M.tooLarge,
};

/** How long another screen's drawing may take to arrive before the user is asked what to do. */
const MERGE_WAIT_MS = 6_000;

const keepPicture = () => {};

const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Prints the drawing as one picture once it has loaded; a new job each time Print is pressed. */
function usePrintBoard(board: BoardControls | null) {
  const [job, setJob] = useState<{ src: string; id: number; ready: boolean } | null>(null);
  usePrintWhenReady(job?.ready ?? false, keepPicture);
  const print = async () => {
    if (!board) return;
    const src = svgDataUrl(await board.toSvg());
    setJob((last) => ({ src, id: (last?.id ?? 0) + 1, ready: false }));
  };
  const onImageLoad = (image: HTMLImageElement) => {
    const id = job?.id;
    void image
      .decode()
      .catch(() => undefined)
      .then(() => setJob((last) => (last && last.id === id ? { ...last, ready: true } : last)));
  };
  return { job, print, onImageLoad };
}

/** One whiteboard open for drawing, saved a moment after each change. */
export function WhiteboardWorkspace({
  projectId,
  row,
  boards,
  can,
}: {
  projectId: number | null;
  row: WhiteboardRow;
  boards: readonly WhiteboardSummary[];
  can: { create: boolean; update: boolean; delete: boolean };
}) {
  const { scene: stored, readable } = useMemo(() => readBoardScene(row.BoardJson), [row.BoardJson]);
  const [opened, setOpened] = useState({ scene: stored, rowVer: row.RowVer, seq: 0 });
  const presence = useEditSession({
    entity: EDIT_SESSION_ENTITIES.whiteboard.name,
    entityId: row.WhiteboardId,
    canEdit: can.update && readable,
  });
  const canEdit = can.update && readable && !presence.viewOnly;
  const [scene, setScene] = useState(stored);
  // The last drawing this screen and the server both had: what a newer one is compared with.
  const shared = useRef(stored);
  const keepShared = useCallback((saved: BoardScene) => {
    shared.current = saved;
  }, []);
  const saver = useWhiteboardSave(row.WhiteboardId, opened.rowVer, scene, canEdit, keepShared);
  const [board, setBoard] = useState<BoardControls | null>(null);
  const router = useRouter();
  const unfilledCopy = useRef<WhiteboardSummary | null>(null);
  const fullscreen = useFullscreen();
  const printing = usePrintBoard(board);
  const drawn = (): BoardScene => board?.flush() ?? scene;
  const { status, rowVer: heldRowVer, reset: resetSaver } = saver;

  // Saved on another screen: this one takes it into the open drawing, whatever is being done here.
  useEffect(() => {
    if (!board || !readable || status === "saving" || row.RowVer <= heldRowVer()) return;
    const merged = board.merge(shared.current, stored);
    shared.current = stored;
    resetSaver(stored, row.RowVer);
    setScene(merged);
  }, [board, readable, status, row.RowVer, heldRowVer, resetSaver, stored]);

  // Both screens saved at once: fetch the other one's drawing, which the effect above takes in.
  const conflict = status === "conflict";
  const [unmerged, setUnmerged] = useState(false);
  useEffect(() => {
    if (!conflict) return;
    router.refresh();
    const timer = setTimeout(() => setUnmerged(true), MERGE_WAIT_MS);
    return () => {
      clearTimeout(timer);
      setUnmerged(false);
    };
  }, [conflict, router]);
  const problem = status === "failed" || status === "tooLarge" || (conflict && unmerged);
  // A window of this app tells the others when it saves; another computer has to be asked.
  useVisibleInterval(() => router.refresh(), presence.others.length > 0 ? 5_000 : 20_000, {
    enabled: status === "saved",
    runOnResume: true,
  });

  const discardAndReload = () => {
    shared.current = stored;
    setOpened(({ seq }) => ({ scene: stored, rowVer: row.RowVer, seq: seq + 1 }));
    setScene(stored);
    resetSaver(stored, row.RowVer);
    router.refresh();
  };
  const recovery: ConflictRecovery = {
    discard: discardAndReload,
    unsavedCopy: () => ({
      fileName: copyFileName(conflictRecovery.fileName(row.Name), "json"),
      type: "application/json",
      content: JSON.stringify(drawn()),
    }),
    saveAsNew: can.create
      ? async () => {
          const copy = await saveTwoStepCopy(unfilledCopy, {
            create: () =>
              createWhiteboardAction({
                projectId,
                name: conflictRecovery.copyOf(row.Name).slice(0, WHITEBOARD_NAME_MAX),
              }),
            fill: (created) =>
              saveWhiteboardAction({
                whiteboardId: created.WhiteboardId,
                board: drawn(),
                rowVer: created.RowVer,
              }),
          });
          if (!copy.ok) return copy;
          notifySaved();
          router.push(`?board=${copy.created.WhiteboardId}`);
          return { ok: true };
        }
      : undefined,
  };
  return (
    <div
      data-fullscreen={fullscreen.active}
      data-cl-page-entity={row.WhiteboardId}
      data-cl-page-label={row.Name}
      className={
        fullscreen.active ? `${FULLSCREEN_FRAME} flex flex-col` : "flex min-h-0 flex-1 flex-col"
      }
    >
      <Toolbar label={M.title} framed={fullscreen.active}>
        <WhiteboardMenu
          projectId={projectId}
          boards={boards}
          current={row}
          can={can}
          withRowVer={saver.withRowVer}
          middle={
            <>
              {!canEdit && !presence.viewOnly ? (
                <p className="text-xs text-ink-muted">{M.readOnly}</p>
              ) : null}
              <EditPresence session={presence} />
            </>
          }
          end={
            <>
              {canEdit && problem ? (
                <p
                  data-testid="whiteboard-save-status"
                  data-status={saver.status}
                  role="alert"
                  className="text-xs text-danger"
                >
                  {STATUS_TEXT[saver.status]}
                </p>
              ) : canEdit ? (
                <SaveDot
                  pending={saver.status !== "saved"}
                  label={STATUS_TEXT[saver.status]}
                  testId="whiteboard-save-status"
                  status={saver.status}
                />
              ) : null}
              <ConflictRecoveryButton
                conflict={conflict && unmerged}
                recovery={recovery}
                testId="whiteboard-reload"
              />
              <RowActions
                testId="whiteboard-tools"
                actions={[
                  {
                    id: "save",
                    label: M.save,
                    testId: "whiteboard-save-now",
                    hidden: !canEdit,
                    run: () => void saver.saveNow(board?.flush() ?? undefined),
                  },
                  {
                    id: "back",
                    label: M.backToContent,
                    testId: "whiteboard-back-to-content",
                    disabled: !board,
                    run: () => board?.scrollToContent(),
                  },
                  {
                    id: "fullscreen",
                    label: fullscreen.label,
                    testId: "whiteboard-fullscreen",
                    pressed: fullscreen.active,
                    run: () => void fullscreen.toggle(),
                  },
                  {
                    id: "print",
                    label: M.print,
                    icon: <PrinterIcon />,
                    testId: "whiteboard-print",
                    disabled: !board,
                    run: () => void printing.print(),
                  },
                ]}
              />
            </>
          }
        />
      </Toolbar>
      <div
        className={`print:hidden ${fullscreen.active ? "min-h-0 flex-1" : "h-[calc(100dvh-14rem)] min-h-96"}`}
      >
        <WhiteboardCanvas
          key={opened.seq}
          initialScene={opened.scene}
          readOnly={!canEdit}
          onChange={setScene}
          onReady={setBoard}
        />
      </div>
      {printing.job ? (
        <div className="hidden bg-white print:block">
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL; printing skips background images */}
          <img
            key={printing.job.id}
            src={printing.job.src}
            alt={row.Name}
            data-testid="whiteboard-print-image"
            onLoad={(event) => printing.onImageLoad(event.currentTarget)}
            className="h-full w-full object-contain"
          />
        </div>
      ) : null}
    </div>
  );
}
