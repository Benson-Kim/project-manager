"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFullPage } from "@/components/shell/use-full-page";
import { Button } from "@/components/ui/button";
import { ConflictRecoveryButton } from "@/components/ui/conflict-dialog";
import {
  copyFileName,
  saveTwoStepCopy,
  type ConflictRecovery,
} from "@/components/ui/conflict-recovery";
import { useDragGesture } from "@/components/ui/drag/use-pointer-drag";
import { PrinterIcon } from "@/components/ui/printer-icon";
import { RowActions } from "@/components/ui/row-actions";
import { SaveDot } from "@/components/ui/save-dot";
import { Toolbar, ToolbarEnd } from "@/components/ui/toolbar";
import { HistoryButtons } from "@/components/undo/history-buttons";
import { useLendHistory } from "@/components/undo/page-history";
import { notifySaved } from "@/lib/cross-window";
import {
  app as appMessages,
  conflictRecovery as conflictRecoveryMessages,
} from "@/lib/messages/common";
import { bpmn as bpmnMessages } from "@/lib/messages/diagrams";
import { EditPresence } from "@/modules/edit-sessions/components/edit-presence";
import { useEditSession } from "@/modules/edit-sessions/components/use-edit-session";
import { EDIT_SESSION_ENTITIES } from "@/modules/edit-sessions/schemas/edit-session";
import { createDiagramAction, saveDiagramAction } from "../actions";
import { diagramToBpmnXml } from "../model/bpmn-xml";
import { DIAGRAM_NAME_MAX, readDiagram, type FlowKind } from "../model/diagram";
import { addPool, addShape, connectShapes, NEW_POOL, type Point } from "../model/edit";
import { diagramSvg } from "../model/svg";
import type { DiagramRow, DiagramSummary } from "../schemas/bpmn";
import { newId } from "./board-model";
import type { BoardView } from "./bpmn-board";

const BpmnBoard = dynamic(() => import("./bpmn-board").then((m) => m.BpmnBoard), {
  ssr: false,
  loading: () => (
    <div
      aria-busy="true"
      className="flex h-full min-h-[16rem] w-full items-center justify-center rounded-md border border-line bg-surface-sunken/30 text-sm text-ink-muted"
    >
      {appMessages.loading}
    </div>
  ),
});
import { DiagramMenu } from "./diagram-menu";
import { downloadBpmnXml, downloadPng, svgDataUrl } from "./export";
import { Palette, type PaletteItem } from "./palette";
import { StepInspector } from "./step-inspector";
import { MatrixView, SwimlaneView } from "./step-views";
import { useDiagramEditor } from "./use-diagram-editor";
import type { SaveStatus } from "@/components/shell/use-drawing-save";
import { takesNewerRow } from "./newer-row";
import { useDiagramSave } from "./use-diagram-save";

const M = bpmnMessages;

const LAYOUTS = ["canvas", "swimlanes", "matrix"] as const;
type Layout = (typeof LAYOUTS)[number];

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: M.saved,
  unsaved: M.unsaved,
  saving: M.saving,
  failed: M.saveFailed,
  conflict: conflictRecoveryMessages.status,
  tooLarge: M.tooLarge,
};

interface WorkspaceProps {
  projectId: number;
  row: DiagramRow;
  diagrams: readonly DiagramSummary[];
  can: { create: boolean; update: boolean; delete: boolean };
}

/** One diagram open for drawing: the palette, the canvas, saving, print and export. */
export function BpmnWorkspace(props: WorkspaceProps) {
  return <Workspace key={props.row.BpmnDiagramId} {...props} />;
}

function Workspace({ projectId, row, diagrams, can }: WorkspaceProps) {
  const { diagram: stored, readable } = useMemo(
    () => readDiagram(row.DiagramJson),
    [row.DiagramJson],
  );
  const [opened] = useState({ diagram: stored, rowVer: row.RowVer });
  const presence = useEditSession({
    entity: EDIT_SESSION_ENTITIES.bpmnDiagram.name,
    entityId: row.BpmnDiagramId,
    canEdit: can.update && readable,
  });
  const canEdit = can.update && readable && !presence.viewOnly;
  const router = useRouter();
  const unfilledCopy = useRef<DiagramSummary | null>(null);
  const editor = useDiagramEditor(opened.diagram);
  const saver = useDiagramSave(row.BpmnDiagramId, opened.rowVer, editor.diagram, canEdit);
  const { load } = editor;
  const { status: saveStatus, rowVer: heldRowVer, reset: resetSaver } = saver;
  const showStored = useCallback(() => {
    load(stored);
    resetSaver(stored, row.RowVer);
  }, [load, resetSaver, stored, row.RowVer]);
  useEffect(() => {
    if (takesNewerRow(saveStatus, heldRowVer(), row.RowVer)) showStored();
  }, [saveStatus, heldRowVer, row.RowVer, showStored]);
  useLendHistory(canEdit ? { label: M.diagramChange, ...editor } : null);
  const [connector, setConnector] = useState<FlowKind>("sequence");
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [view, setView] = useState<BoardView>("board");
  const [layout, setLayout] = useState<Layout>("canvas");
  useFullPage(view !== "board", () => setView("board"));
  const screenToFlowRef = useRef<((point: Point) => Point) | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const panesRef = useRef<HTMLDivElement>(null);

  const toFlowPoint = (point: Point): Point =>
    screenToFlowRef.current ? screenToFlowRef.current(point) : point;

  const place = (item: PaletteItem, at: Point) => {
    const id = newId(item === "pool" ? "pool" : "shape");
    editor.change((d) =>
      item === "pool"
        ? addPool(
            d,
            { x: at.x - NEW_POOL.width / 2, y: at.y - NEW_POOL.laneHeight },
            { pool: id, lanes: [newId("lane"), newId("lane")] },
            { pool: M.newPoolName, lane: M.laneName },
          )
        : addShape(d, item, at, id),
    );
    setSelected(new Set([id]));
  };

  const placeInView = (item: PaletteItem) => {
    const rect = boardRef.current?.getBoundingClientRect();
    const centre =
      rect && screenToFlowRef.current
        ? screenToFlowRef.current({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : { x: 0, y: 0 };
    const step = (editor.diagram.shapes.length % 8) * 16;
    place(item, { x: centre.x + step, y: centre.y + step });
  };
  const paletteDrag = useDragGesture<PaletteItem, Point>({
    enabled: canEdit,
    locate: (x, y) => {
      const under = document.elementFromPoint(x, y);
      return under && boardRef.current?.contains(under) ? { x, y } : null;
    },
    same: (a, b) => (a === null) === (b === null),
    onDrop: (item, at) => place(item, toFlowPoint(at)),
  });
  const isShape = (id: string) => editor.diagram.shapes.some((shape) => shape.id === id);
  const connectorDrag = useDragGesture<FlowKind, string>({
    enabled: canEdit,
    locate: (x, y) => {
      const board = boardRef.current;
      if (!board) return null;
      for (const under of document.elementsFromPoint(x, y)) {
        if (!board.contains(under)) continue;
        const id = under.closest(".react-flow__node")?.getAttribute("data-id");
        if (id && isShape(id)) return id;
      }
      return null;
    },
    same: (a, b) => a === b,
    onDrop: (kind, target) => {
      setConnector(kind);
      const [source, ...more] = [...selected].filter((id) => id !== target && isShape(id));
      if (source && more.length === 0)
        editor.change((d) => connectShapes(d, { source, target }, kind, newId("flow")));
      setSelected(new Set([target]));
    },
  });

  const printSrc = useMemo(() => svgDataUrl(diagramSvg(editor.diagram).svg), [editor.diagram]);
  const printImage = useRef<HTMLImageElement>(null);
  const [printRequest, setPrintRequest] = useState(0);
  useEffect(() => {
    if (printRequest === 0) return;
    let cancelled = false;
    const ready = printImage.current?.decode() ?? Promise.resolve();
    void ready
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) window.print();
      });
    return () => {
      cancelled = true;
    };
  }, [printRequest]);
  const print = () => {
    setView("preview");
    setPrintRequest((count) => count + 1);
  };

  const viewButton = (testId: string, label: string, onClick: () => void) => (
    <Button type="button" variant="secondary" data-testid={testId} onClick={onClick}>
      {label}
    </Button>
  );

  const selectedShape =
    selected.size === 1
      ? (editor.diagram.shapes.find((shape) => selected.has(shape.id)) ?? null)
      : null;

  const selectOne = (id: string) => setSelected(new Set([id]));
  const palette = canEdit && layout === "canvas";

  const notice = !readable ? M.unreadable : !can.update ? M.readOnly : null;
  const recovery: ConflictRecovery = {
    unsavedCopy: () => ({
      fileName: copyFileName(conflictRecoveryMessages.fileName(row.Name), "bpmn"),
      type: "application/xml",
      content: diagramToBpmnXml(editor.diagram, row.Name),
    }),
    saveAsNew: can.create
      ? async () => {
          const copy = await saveTwoStepCopy(unfilledCopy, {
            create: () =>
              createDiagramAction({
                projectId,
                name: conflictRecoveryMessages.copyOf(row.Name).slice(0, DIAGRAM_NAME_MAX),
              }),
            fill: (created) =>
              saveDiagramAction({
                diagramId: created.BpmnDiagramId,
                diagram: editor.diagram,
                rowVer: created.RowVer,
              }),
          });
          if (!copy.ok) return copy;
          notifySaved();
          router.push(`?diagram=${copy.created.BpmnDiagramId}`);
          return { ok: true };
        }
      : undefined,
    discard: () => {
      showStored();
      router.refresh();
    },
  };
  const problem =
    saver.status === "failed" || saver.status === "conflict" || saver.status === "tooLarge";

  useEffect(() => {
    const panes = panesRef.current;
    if (!panes || view !== "board") return;
    const fit = () =>
      panes.style.setProperty(
        "--panes-top",
        `${panes.getBoundingClientRect().top + window.scrollY}px`,
      );
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [view, layout]);

  return (
    <div
      data-canvas-view={view}
      data-cl-page-entity={row.BpmnDiagramId}
      data-cl-page-label={row.Name}
      className={
        view === "board"
          ? "flex min-h-0 flex-1 flex-col"
          : "fixed inset-0 z-(--z-fullscreen) flex flex-col bg-surface"
      }
    >
      <Toolbar label={M.views} framed={view !== "board"}>
        {view === "preview" ? (
          <>
            {!canEdit && notice ? <p className="text-xs text-ink-muted">{notice}</p> : null}
            <EditPresence session={presence} />
            <ToolbarEnd>
              {viewButton("bpmn-print", M.print, print)}
              {viewButton("bpmn-close-preview", M.closePreview, () => setView("board"))}
            </ToolbarEnd>
          </>
        ) : (
          <DiagramMenu
            projectId={projectId}
            diagrams={diagrams}
            current={row}
            can={can}
            withRowVer={saver.withRowVer}

            middle={
              <>
                {!canEdit && notice ? <p className="text-xs text-ink-muted">{notice}</p> : null}
                <EditPresence session={presence} />
                <div role="group" aria-label={M.layouts.label} className="flex items-center gap-1">
                  {LAYOUTS.map((each) => (
                    <Button
                      key={each}
                      type="button"
                      variant={layout === each ? "primary" : "secondary"}
                      aria-pressed={layout === each}
                      data-testid={`bpmn-layout-${each}`}
                      onClick={() => setLayout(each)}
                    >
                      {M.layouts[each]}
                    </Button>
                  ))}
                </div>
              </>
            }
            end={
              <>
                {canEdit && problem ? (
                  <p
                    data-testid="bpmn-save-status"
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
                    testId="bpmn-save-status"
                    status={saver.status}
                  />
                ) : null}
                <ConflictRecoveryButton
                  conflict={saver.status === "conflict"}
                  recovery={recovery}
                  testId="bpmn-reload"
                />
                <RowActions
                  testId="bpmn-tools"
                  actions={[
                    {
                      id: "save",
                      label: M.save,
                      testId: "bpmn-save",
                      hidden: !canEdit,
                      run: () => void saver.saveNow(),
                    },
                    view === "full"
                      ? {
                          id: "full",
                          label: M.exitFullPage,
                          testId: "bpmn-exit-full-page",
                          run: () => setView("board"),
                        }
                      : {
                          id: "full",
                          label: M.fullPage,
                          testId: "bpmn-full-page",
                          run: () => setView("full"),
                        },
                    {
                      id: "preview",
                      label: M.preview,
                      testId: "bpmn-preview",
                      run: () => setView("preview"),
                    },
                    {
                      id: "print",
                      label: M.print,
                      icon: <PrinterIcon />,
                      testId: "bpmn-print",
                      run: print,
                    },
                    {
                      id: "png",
                      label: M.exportPng,
                      testId: "bpmn-export-png",
                      run: () => void downloadPng(editor.diagram, row.Name),
                    },
                    {
                      id: "xml",
                      label: M.exportXml,
                      testId: "bpmn-export-xml",
                      run: () => downloadBpmnXml(editor.diagram, row.Name),
                    },
                  ]}
                />
              </>
            }
          />
        )}
      </Toolbar>
      <div
        ref={panesRef}
        data-canvas-panes
        className={`grid min-h-0 flex-1 grid-cols-1 ${
          view === "board"
            ? "lg:h-[calc(100dvh-var(--panes-top,12.5rem)-1rem)] lg:flex-none lg:grid-rows-[minmax(0,1fr)]"
            : ""
        } ${palette ? "lg:grid-cols-[12rem_1fr_16rem]" : "lg:grid-cols-[1fr_16rem]"}`}
      >
        {palette ? (
          <Palette
            connector={connector}
            onConnector={setConnector}
            onAdd={placeInView}
            drag={paletteDrag}
            connectorDrag={connectorDrag}
          />
        ) : null}
        {layout === "canvas" ? (
          <div ref={boardRef} data-testid="bpmn-board" className="h-[65dvh] min-w-0 lg:h-full">
            <BpmnBoard
              editor={editor}
              canEdit={canEdit}
              view={view}
              connector={connector}
              selected={selected}
              onSelect={(update) => setSelected(update)}
              onPlace={place}
              screenToFlowRef={screenToFlowRef}
            />
          </div>
        ) : (
          <div
            data-testid="bpmn-step-view"
            data-layout={layout}
            className="flex min-h-[65dvh] min-w-0 flex-col overflow-y-auto lg:min-h-0 print:hidden"
          >
            {canEdit ? (
              <div className="flex justify-end gap-1 px-2 pt-2">
                <HistoryButtons history={editor} labels={M} testId="bpmn" />
              </div>
            ) : null}
            {layout === "swimlanes" ? (
              <SwimlaneView
                diagram={editor.diagram}
                selectedId={selectedShape?.id ?? null}
                onSelect={selectOne}
              />
            ) : (
              <MatrixView
                diagram={editor.diagram}
                selectedId={selectedShape?.id ?? null}
                onSelect={selectOne}
              />
            )}
          </div>
        )}
        <StepInspector
          key={selectedShape?.id ?? "none"}
          editor={editor}
          shape={selectedShape}
          canEdit={canEdit}
          onDeleted={() => setSelected(new Set())}
        />
        <div
          data-canvas-page
          className={view === "preview" ? "block bg-white" : "hidden print:block"}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL; printing skips background images */}
          <img
            ref={printImage}
            src={printSrc}
            alt={row.Name}
            data-testid="bpmn-print-image"
            className="h-full w-full object-contain"
          />
        </div>
      </div>
    </div>
  );
}
