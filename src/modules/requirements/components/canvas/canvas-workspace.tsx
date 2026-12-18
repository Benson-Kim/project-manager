"use client";

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { useFullPage } from "@/components/shell/use-full-page";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PrintButton } from "@/components/ui/print-button";
import { PrinterIcon } from "@/components/ui/printer-icon";
import { RowActions } from "@/components/ui/row-actions";
import { Toolbar, ToolbarEnd } from "@/components/ui/toolbar";
import { PLAIN_STYLE } from "@/lib/connector-style";
import { requirements as requirementsMessages } from "@/lib/messages/wbs";
import { itemConnection, linksTouching, type BranchStart } from "../../canvas/board-model";
import { canvasGaps, itemKey } from "../../canvas/gaps";
import { laneSheets } from "../../canvas/lane-sheets";
import type { Point } from "../../canvas/layout";
import type { SwimLanes } from "../../canvas/swimlanes";
import { savedLink, stepBack, undoApplies, type CanvasUndo } from "../../canvas/undo";
import type { CanvasItem, CanvasLink } from "../../schemas/canvas";
import type { LinkRule } from "../../schemas/link-rules";
import type { CanvasView } from "./canvas-board";

const CanvasBoard = dynamic(() => import("./canvas-board").then((m) => m.CanvasBoard), {
  ssr: false,
});
import { LanePrintSheets } from "./lane-print-sheets";

const M = requirementsMessages.canvas;
import { RepositoryList } from "./repository-list";
import { useCanvasLinks } from "./use-canvas-links";
import { useCanvasLinkStyles } from "./use-canvas-link-styles";
import { useCanvasNodes } from "./use-canvas-nodes";
import { useCanvasUndo } from "./use-canvas-undo";
import { useHistoryPersistence } from "./use-history-persistence";
import { CanvasPicker, type CanvasPickerProps } from "./canvas-picker";
import { useSwimLanes } from "./use-swim-lanes";

/**
 * The three panes. The inspector, built on the server from ?inspect=, takes the third column.
 * Opening one swaps the address in place, so this keeps its key and the board keeps its state.
 */
export function CanvasWorkspace({
  userId,
  canvasId,
  rowVer,
  initialLanes,
  items,
  links: savedLinks,
  linkRules,
  canEdit,
  newRequirementHref,
  picker,
  inspector,
}: {
  userId: number;
  canvasId: number;
  rowVer: number;
  initialLanes: SwimLanes | null;
  items: readonly CanvasItem[];
  links: readonly CanvasLink[];
  linkRules: readonly LinkRule[];
  canEdit: boolean;
  newRequirementHref?: string;
  /** Picks the canvas, at the start of the bar. */
  /** The canvas switcher, drawn in this bar with the view tools at its end. */
  picker: CanvasPickerProps;
  inspector?: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const inspect = (requirementId: number) => {
    const next = new URLSearchParams(search);
    next.set("inspect", String(requirementId));
    router.replace(`${pathname}?${next}`, { scroll: false });
  };
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const history = useCanvasUndo();
  const { shown, reveal, hide, move, placeAll, autoLayout, toggleCollapse, restore } =
    useCanvasNodes(canvasId, items, history.remember);
  const { connect, disconnect } = useCanvasLinks(history.remember);
  const { links, setLook } = useCanvasLinkStyles(canvasId, savedLinks, history.remember);
  const gaps = useMemo(() => canvasGaps(shown, links), [shown, links]);
  const swim = useSwimLanes(canvasId, rowVer, initialLanes, shown, links, history.remember, {
    placeAll,
    move,
  });
  useHistoryPersistence({ userId, canvasId, history, items: shown, links, lanes: swim.lanes });

  const linkFor = (sourceKey: string, targetKey: string) =>
    itemConnection(shown, links, linkRules, sourceKey, targetKey);
  const link = (sourceKey: string, targetKey: string) => {
    const made = linkFor(sourceKey, targetKey);
    if (made) void connect(made);
  };
  const branch = async (sourceKey: string, targetKey: string, from: BranchStart) => {
    const made = linkFor(sourceKey, targetKey);
    if (!made || !(await connect(made))) return;
    void setLook(
      {
        UpstreamKind: made.up.Kind,
        UpstreamId: made.up.ItemId,
        DownstreamId: made.down.ItemId,
        LinkStatus: "Proposed",
        RowVer: 0,
      },
      { style: PLAIN_STYLE, branchFromId: from.fromId, branchAt: from.at },
      false,
    );
  };

  const applies = (step: CanvasUndo) => undoApplies(step, shown, links, linkRules);
  const back = (step: CanvasUndo) => stepBack(step, shown, links, linkRules, swim.lanes);
  /** Applies a step from Undo or Redo; the hook keeps its step back, so the write remembers none. */
  const apply = (step: CanvasUndo | null) => {
    if (step?.kind === "nodes") restore(step.before);
    if (step?.kind === "lanes") {
      if (step.before.size > 0) restore(step.before);
      swim.put(step.lanes);
    }
    if (step?.kind === "unlink") {
      const saved = savedLink(links, step.upKey, step.downId);
      if (saved) void disconnect(saved, false);
    }
    if (step?.kind === "relink") {
      const made = linkFor(step.upKey, step.downKey);
      if (made) void connect(made, false);
    }
    if (step?.kind === "style") {
      const saved = savedLink(links, step.upKey, step.downId);
      if (saved) void setLook(saved, step.before, false);
    }
  };
  const undo = () => {
    if (canEdit) apply(history.undo(applies, back));
  };
  const redo = () => {
    if (canEdit) apply(history.redo(applies, back));
  };

  const [removing, setRemoving] = useState<{ item: CanvasItem; links: number } | null>(null);
  /** Takes a card off the canvas, asking first when links on the canvas leave with it. */
  const askToHide = (item: CanvasItem) => {
    const touching = linksTouching(item, shown, links).length;
    if (touching === 0) void hide(item);
    else setRemoving({ item, links: touching });
  };

  const dropItem = (key: string, point: Point) => {
    const item = shown.find((row) => itemKey(row.Kind, row.ItemId) === key);
    if (!item) return;
    if (!item.OnCanvas) void reveal(item, point);
    setSelectedKey(key);
  };

  const [view, setView] = useState<CanvasView>("board");
  const [printRequest, setPrintRequest] = useState(0);
  const print = () => {
    setView("preview");
    setPrintRequest((count) => count + 1);
  };
  useFullPage(view !== "board", () => setView("board"));

  const viewButton = (testId: string, label: string, onClick: () => void) => (
    <Button type="button" variant="secondary" data-testid={testId} onClick={onClick}>
      {label}
    </Button>
  );
  const printButton = (
    <PrintButton
      label={M.print}
      testId="canvas-print"
      variant="secondary"
      className="min-h-control"
      onPrint={print}
    />
  );

  const sheets = useMemo(
    () => (view === "preview" && swim.lanes ? laneSheets(swim.lanes, shown) : null),
    [view, swim.lanes, shown],
  );

  return (
    <div
      data-canvas-view={view}
      data-cl-page-entity={canvasId}
      className={
        view === "board"
          ? "flex min-h-0 flex-1 flex-col"
          : "fixed inset-0 z-(--z-fullscreen) flex flex-col bg-surface"
      }
    >
      <Toolbar label={M.views} framed={view !== "board"}>
        {view === "preview" ? (
          <ToolbarEnd>
            {printButton}
            {viewButton("canvas-close-preview", M.closePreview, () => setView("board"))}
          </ToolbarEnd>
        ) : (
          <CanvasPicker
            {...picker}
            end={
              <RowActions
                testId="canvas-tools"
                actions={[
                  view === "full"
                    ? {
                        id: "full",
                        label: M.exitFullPage,
                        testId: "canvas-exit-full-page",
                        run: () => setView("board"),
                      }
                    : {
                        id: "full",
                        label: M.fullPage,
                        testId: "canvas-full-page",
                        run: () => setView("full"),
                      },
                  {
                    id: "lanes",
                    label: swim.lanes ? M.swimLanes.close : M.swimLanes.open,
                    testId: "canvas-swimlanes",
                    hidden: !canEdit,
                    run: swim.lanes ? swim.leave : swim.enter,
                  },
                  {
                    id: "preview",
                    label: M.preview,
                    testId: "canvas-preview",
                    run: () => setView("preview"),
                  },
                  {
                    id: "print",
                    label: M.print,
                    icon: <PrinterIcon />,
                    testId: "canvas-print",
                    run: print,
                  },
                ]}
              />
            }
          />
        )}
      </Toolbar>
      <div
        data-canvas-panes
        className={`grid min-h-0 flex-1 grid-cols-1 ${
          view === "board"
            ? "lg:h-[calc(100dvh-12.5rem)] lg:flex-none lg:grid-rows-[minmax(0,1fr)]"
            : ""
        } ${inspector ? "lg:grid-cols-[20rem_1fr_22rem]" : "lg:grid-cols-[20rem_1fr]"}`}
      >
        <RepositoryList
          items={shown}
          gaps={gaps}
          canEdit={canEdit}
          newRequirementHref={newRequirementHref}
          selectedKey={selectedKey}
          onSelect={setSelectedKey}
          onReveal={(item) => void reveal(item)}
        />
        <div
          data-testid="canvas-board"
          data-canvas-page={sheets ? undefined : ""}
          className="h-[60dvh] min-w-0 lg:h-full"
        >
          <CanvasBoard
            view={view}
            printRequest={printRequest}
            items={shown}
            links={links}
            gaps={gaps}
            canEdit={canEdit}
            selectedKey={selectedKey}
            onSelect={setSelectedKey}
            lanes={swim.bands}
            laneAssignment={swim.lanes?.assignment}
            onRenameLane={swim.rename}
            onMove={(moves) => {
              if (!swim.moveCards(moves)) void move(moves);
            }}
            onHide={askToHide}
            onDropItem={dropItem}
            onAutoLayout={() => void (swim.lanes ? swim.arrange() : autoLayout())}
            onUndo={undo}
            canUndo={history.canUndo(applies)}
            onRedo={redo}
            canRedo={history.canRedo(applies)}
            canLink={(sourceKey, targetKey) => linkFor(sourceKey, targetKey) !== null}
            onLink={link}
            onBranch={(sourceKey, targetKey, from) => void branch(sourceKey, targetKey, from)}
            onUnlink={(saved) => void disconnect(saved)}
            onStyle={(saved, look) => void setLook(saved, look)}
            onInspect={inspect}
            onToggleCollapse={(item) => void toggleCollapse(item)}
          />
        </div>
        {sheets && <LanePrintSheets sheets={sheets} />}
        {inspector}
      </div>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={removing ? M.removeTitle(removing.item.Ref) : ""}
        body={removing ? M.removeLinksBody(removing.links) : ""}
        confirmLabel={M.removeFromCanvas}
        onConfirm={() => {
          const remove = removing;
          setRemoving(null);
          if (remove) void hide(remove.item);
        }}
      />
    </div>
  );
}
