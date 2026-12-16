"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FULLSCREEN_FRAME, useFullscreen } from "@/components/shell/use-fullscreen";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import {
  copyFileName,
  saveTwoStepCopy,
  type ConflictRecovery,
} from "@/components/ui/conflict-recovery";
import { usePrintWhenReady } from "@/components/ui/print-button";
import { SaveDot } from "@/components/ui/save-dot";
import { notifySaved } from "@/lib/cross-window";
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
  const [shownRow, setShownRow] = useState(row);
  const [canvasSeq, setCanvasSeq] = useState(0);
  const [pendingReload, setPendingReload] = useState(false);
  const [{ scene: initial, readable }, setParsedInitial] = useState(() =>
    readBoardScene(row.BoardJson),
  );
  const presence = useEditSession({
    entity: EDIT_SESSION_ENTITIES.whiteboard.name,
    entityId: shownRow.WhiteboardId,
    canEdit: can.update && readable,
  });
  const canEdit = can.update && readable && !presence.viewOnly;
  const [scene, setScene] = useState(initial);
  const saver = useWhiteboardSave(shownRow.WhiteboardId, shownRow.RowVer, scene, canEdit);
  if (row !== shownRow && (pendingReload || saver.status === "saved")) {
    const nextParsed = readBoardScene(row.BoardJson);
    setShownRow(row);
    setParsedInitial(nextParsed);
    setScene(nextParsed.scene);
    setCanvasSeq((seq) => seq + 1);
    setPendingReload(false);
  }
  const router = useRouter();
  const unfilledCopy = useRef<WhiteboardSummary | null>(null);
  const problem =
    saver.status === "failed" || saver.status === "conflict" || saver.status === "tooLarge";
  const fullscreen = useFullscreen();
  const [board, setBoard] = useState<BoardControls | null>(null);
  const printing = usePrintBoard(board);
  const drawn = (): BoardScene => board?.flush() ?? scene;
  const discardAndReload = () => {
    const clean = readBoardScene(shownRow.BoardJson);
    setParsedInitial(clean);
    setScene(clean.scene);
    saver.reset(clean.scene, shownRow.RowVer);
    setCanvasSeq((seq) => seq + 1);
    setPendingReload(true);
    router.refresh();
  };
  const recovery: ConflictRecovery = {
    discard: discardAndReload,
    unsavedCopy: () => ({
      fileName: copyFileName(conflictRecovery.fileName(shownRow.Name), "json"),
      type: "application/json",
      content: JSON.stringify(drawn()),
    }),
    saveAsNew: can.create
      ? async () => {
          const copy = await saveTwoStepCopy(unfilledCopy, {
            create: () =>
              createWhiteboardAction({
                projectId,
                name: conflictRecovery.copyOf(shownRow.Name).slice(0, WHITEBOARD_NAME_MAX),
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
  const toolButton = (testId: string, label: string, onClick: () => void) => (
    <Button
      type="button"
      size="compact"
      variant="secondary"
      data-testid={testId}
      disabled={!board}
      onClick={onClick}
    >
      {label}
    </Button>
  );

  return (
    <div
      data-fullscreen={fullscreen.active}
      data-cl-page-entity={row.WhiteboardId}
      data-cl-page-label={row.Name}
      className={
        fullscreen.active ? `${FULLSCREEN_FRAME} flex flex-col` : "flex min-h-0 flex-1 flex-col"
      }
    >
      <div
        role="toolbar"
        aria-label={M.title}
        className="flex flex-wrap items-center gap-2 border-t border-line px-2 py-1 print:hidden"
      >
        <WhiteboardMenu
          projectId={projectId}
          boards={boards}
          current={row}
          can={can}
          rowVer={saver.rowVer}
          withRowVer={saver.withRowVer}
        />
        {!canEdit && !presence.viewOnly ? (
          <p className="text-xs text-ink-muted">{M.readOnly}</p>
        ) : null}
        <EditPresence session={presence} />
        <div className="ml-auto flex flex-wrap items-center gap-1">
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
            conflict={saver.status === "conflict"}
            recovery={recovery}
            size="compact"
            testId="whiteboard-reload"
          />
          {toolButton("whiteboard-back-to-content", M.backToContent, () =>
            board?.scrollToContent(),
          )}
          {toolButton("whiteboard-print", M.print, () => void printing.print())}
          <Button
            type="button"
            size="compact"
            variant="secondary"
            aria-pressed={fullscreen.active}
            data-testid="whiteboard-fullscreen"
            onClick={() => void fullscreen.toggle()}
          >
            {fullscreen.label}
          </Button>
          {canEdit ? (
            <Button
              type="button"
              size="compact"
              variant="secondary"
              data-testid="whiteboard-save-now"
              onClick={() => void saver.saveNow(board?.flush() ?? undefined)}
            >
              {M.save}
            </Button>
          ) : null}
        </div>
      </div>
      <div
        className={`border-t border-line print:hidden ${fullscreen.active ? "min-h-0 flex-1" : "h-[calc(100dvh-14rem)] min-h-96"}`}
      >
        <WhiteboardCanvas
          key={`${shownRow.WhiteboardId}:${canvasSeq}`}
          initialScene={initial}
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
