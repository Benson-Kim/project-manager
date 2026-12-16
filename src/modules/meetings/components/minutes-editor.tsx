"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { useAnnouncer } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { previewText, type RichCellView } from "@/components/ui/data-view/datasheet";
import { useUnsavedPart } from "@/components/ui/form/unsaved-scope";
import { formatDate } from "@/lib/format";
import {
  actions,
  app,
  confirmDelete as confirmDeleteMessages,
  feedback,
} from "@/lib/messages/common";
import { meetings, minutesPrint } from "@/lib/messages/meetings";
import {
  deleteActionItemAction,
  deleteAgendaItemAction,
  deleteDiscussionPointAction,
  deleteFollowUpAction,
  deleteMinutesSectionAction,
  reorderActionItemsAction,
  reorderAgendaItemsAction,
  logDiscussionPointAssumptionAction,
  logDiscussionPointDecisionAction,
  reorderDiscussionPointsAction,
  reorderFollowUpsAction,
  setActionItemStatusAction,
  setActionLogLinksAction,
  setActionWbsLinksAction,
} from "../actions";
import type { GovernanceLogKind } from "../governance-logs";
import type {
  ActionStatus,
  MeetingWorkspace,
  RosterEntry,
  WorkspaceActionItem,
  WorkspaceDiscussionPoint,
  WorkspaceSection,
} from "../schemas/meeting";
import {
  agendaSiblings,
  buildMinutes,
  carriedOverActions,
  itemName,
  moveOrder,
  personOptions,
  type Sibling,
} from "../schemas/minutes";
import { decisionTitle } from "../schemas/meeting-form";
import type { LayoutSectionKey } from "../schemas/print-layout";
import type { PrintTemplateRow } from "../schemas/print-template";
import {
  MinutesContext,
  type DeleteTarget,
  type MinutesAnswer,
  type MinutesContextValue,
  type MoveRequest,
  type PickedPerson,
} from "./minutes-context";
import { ActionItemsTable } from "./action-items-table";
import { CustomSections, SectionHeading } from "./minutes-sections";
import { AgendaItemForm, OnHoldReasonDialog } from "./minutes-forms";
import { ActionDoneBox, ActionStatusCell, AgendaBlock, OverdueBadge } from "./minutes-tree";
import type { RichRenderer } from "./minutes-document";
import { MinutesPrintLayout } from "./minutes-print-layout";
import { richFromViews } from "./minutes-rich";
import { notifySaved } from "@/lib/cross-window";
import { useEditGate } from "@/modules/edit-sessions/components/edit-presence";

const M = meetings;
const P = minutesPrint;

/** What the print layout needs beside the minutes: whose page it is and what it may become. */
export interface MinutesPrintOptions {
  projectName: string;
  userId: number;
  /** The reader's personal templates and this project's shared ones. */
  templates: readonly PrintTemplateRow[];
  canShare: boolean;
  /** The meeting's own formatted fields, rendered on the server. */
  meetingViews: Partial<Record<"Objective" | "Description" | "Conclusion", RichCellView>>;
}

type MinutesMode = "editor" | "print";

function requestReorder(
  meetingId: number,
  request: MoveRequest,
  order: Sibling[],
): Promise<MinutesAnswer> {
  if (request.kind === "agenda") return reorderAgendaItemsAction({ meetingId, order });
  if (request.kind === "point") {
    return reorderDiscussionPointsAction({ agendaItemId: request.agendaItemId, order });
  }
  if (request.kind === "followUp") {
    return reorderFollowUpsAction({ meetingActionItemId: request.meetingActionItemId, order });
  }
  return reorderActionItemsAction(
    request.discussionPointId == null
      ? { agendaItemId: request.agendaItemId, order }
      : { discussionPointId: request.discussionPointId, order },
  );
}

function requestDelete(target: DeleteTarget): Promise<MinutesAnswer> {
  const { id, rowVer } = target;
  if (target.kind === "agenda") return deleteAgendaItemAction({ meetingAgendaItemId: id, rowVer });
  if (target.kind === "point") {
    return deleteDiscussionPointAction({ meetingDiscussionPointId: id, rowVer });
  }
  if (target.kind === "followUp") {
    return deleteFollowUpAction({ meetingActionFollowUpId: id, rowVer });
  }
  if (target.kind === "section") {
    return deleteMinutesSectionAction({ meetingMinutesSectionId: id, rowVer });
  }
  return deleteActionItemAction({ meetingActionItemId: id, rowVer });
}

const ENTITY = {
  agenda: M.agendaEntity,
  point: M.pointEntity,
  action: M.actionEntity,
  followUp: M.followUpEntity,
  section: M.sectionEntity,
} as const;
const DELETE_BODY = {
  agenda: M.deleteAgendaBody,
  point: M.deletePointBody,
  action: confirmDeleteMessages.body,
  followUp: confirmDeleteMessages.body,
  section: confirmDeleteMessages.body,
} as const;

/**
 * The meeting's minutes (ADR-0028, checklist rows 12, 13, 72): the agenda in
 * order, each item's discussion points (rich text) and the actions under a
 * point or directly under the item, with the person responsible chosen from
 * the project's stakeholders. Every level adds, edits inline, deletes behind
 * a confirmation and moves up or down from the keyboard. Each change answers
 * with the whole workspace, which replaces what is shown unless a newer read
 * already arrived; a stale RowVer is a CONFLICT with Reload. The order is the
 * one a meeting is written in: the agenda and its discussion, the summary, the
 * sections a user added, the conclusion, what the last meeting left unfinished,
 * and the actions last, where a new one can be added while the meeting runs.
 */
export function MinutesEditor({
  workspace,
  pointViews,
  sectionViews,
  roster,
  today,
  meetingsHref,
  canCreate: mayCreate,
  canEdit: mayEdit,
  canDelete: mayDelete,
  canLogDecision,
  decisionsHref,
  canLogAssumption,
  assumptionsHref,
  projectId,
  canAddStakeholder,
  logKinds,
  taskOptions,
  notes,
  conclusion,
  print,
}: {
  workspace: MeetingWorkspace;
  /** Each discussion point's formatted view, rendered on the server (RichTextView). */
  pointViews: Record<number, RichCellView>;
  /** Each added section's formatted body, rendered on the server. */
  sectionViews: Record<number, RichCellView>;
  roster: RosterEntry[];
  today: string;
  /** The project's meetings list route; a carried-over action links to its own meeting under it. */
  meetingsHref: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canLogDecision: boolean;
  decisionsHref: string;
  canLogAssumption: boolean;
  assumptionsHref: string;
  projectId: number;
  canAddStakeholder: boolean;
  logKinds: readonly GovernanceLogKind[];
  taskOptions: readonly { id: number; label: string }[];
  /** The meeting's summary form, shown under the agenda. */
  notes?: React.ReactNode;
  /** The meeting's conclusion form, shown after the sections a user added. */
  conclusion?: React.ReactNode;
  /** Offers the print layout beside the editor. */
  print?: MinutesPrintOptions;
}) {
  const canCreate = useEditGate(mayCreate);
  const canEdit = useEditGate(mayEdit);
  const canDelete = useEditGate(mayDelete);
  const [mode, setMode] = useState<MinutesMode>("editor");
  const { leave } = useUnsavedPart("minutes-mode", false);
  const router = useRouter();
  const { announce } = useAnnouncer();
  const meetingId = workspace.meeting.MeetingId;

  const [shown, setShown] = useState(workspace);
  const [seen, setSeen] = useState(workspace);
  // A page refresh brings the workspace again: taken unless older than the last answer.
  if (workspace !== seen) {
    setSeen(workspace);
    if (workspace.stamp >= shown.stamp) setShown(workspace);
  }

  const [busy, startTransition] = useTransition();
  const [failure, setFailure] = useState<{ message: string; stale: boolean } | null>(null);
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  /** The action whose hold is being given a reason (ADR-0044). */
  const [holding, setHolding] = useState<{
    id: number;
    rowVer: number;
    name: string;
    current: string | null;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ key: string } | null>(null);

  // Focus goes back to the control only once the save it started has finished,
  // so the next press on it is acted on rather than dropped as still busy.
  useEffect(() => {
    if (!focusTarget || busy) return;
    document
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focusTarget.key)}"]`)
      ?.focus();
  }, [focusTarget, busy]);

  const tree = useMemo(() => buildMinutes(shown), [shown]);
  const carried = useMemo(() => carriedOverActions(shown.carriedOver, today), [shown, today]);

  const answer = useCallback(
    (next: MeetingWorkspace | null, refresh = false) => {
      if (next) setShown((current) => (next.stamp >= current.stamp ? next : current));
      notifySaved();
      if (!next || refresh) router.refresh();
    },
    [router],
  );

  const fail = useCallback(
    (error: { code: string; message: string }) => {
      if (error.code === "UNAUTHENTICATED") {
        router.push("/login?reason=expired");
        return;
      }
      setFailure({
        message: error.message,
        stale: error.code === "CONFLICT" || error.code === "NOT_FOUND",
      });
    },
    [router],
  );

  const focusSoon = useCallback((key: string) => setFocusTarget({ key }), []);

  const move = useCallback(
    (request: MoveRequest, siblings: Sibling[], id: number, step: -1 | 1, key: string) => {
      if (busy) return;
      const order = moveOrder(siblings, id, step);
      if (!order) return;
      setFailure(null);
      startTransition(async () => {
        const result = await requestReorder(meetingId, request, order);
        if (!result.ok) {
          fail(result.error);
          return;
        }
        answer(result.data);
        const position = order.findIndex((s) => s.id === id) + 1;
        const atEnd = step === -1 ? position === 1 : position === order.length;
        const along = step === -1 ? "up" : "down";
        const back = step === -1 ? "down" : "up";
        focusSoon(`${key}-${atEnd ? back : along}`);
        announce(M.moved(position, order.length));
      });
    },
    [busy, meetingId, answer, fail, focusSoon, announce],
  );

  const confirmDelete = () => {
    if (!target) return;
    setFailure(null);
    startTransition(async () => {
      const result = await requestDelete(target);
      setConfirming(false);
      if (!result.ok) {
        fail(result.error);
        return;
      }
      answer(result.data);
      focusSoon("agenda-heading");
      announce(feedback.deleted);
    });
  };

  const people = useCallback((current?: PickedPerson) => personOptions(roster, current), [roster]);

  /**
   * Ticking an action off, from its own row or from the carried-over list,
   * where the action belongs to an earlier meeting. The proc takes the status
   * alone, so a reader who never saw the action's text cannot overwrite it.
   */
  const writeStatus = useCallback(
    (id: number, rowVer: number, status: ActionStatus, name: string, reason: string | null) => {
      if (busy) return;
      setFailure(null);
      startTransition(async () => {
        const result = await setActionItemStatusAction({
          meetingActionItemId: id,
          rowVer,
          status,
          onHoldReason: reason,
        });
        if (!result.ok) {
          fail(result.error);
          return;
        }
        // A carried-over action lives in another meeting, so this workspace's
        // own rows did not change: refresh to read the carry-over list again.
        answer(result.data, true);
        announce(M.statusSet(name, M.actionStatus[status]));
      });
    },
    [busy, answer, fail, announce],
  );

  /**
   * The hold asks for its reason before anything is written, so the status and
   * the reason reach the proc in one call — the pair the table allows. Every
   * other status writes straight away and clears whatever reason was there.
   */
  const setStatus = useCallback(
    (id: number, rowVer: number, status: ActionStatus, name: string, current?: string | null) => {
      if (busy) return;
      if (status === "on-hold") {
        setHolding({ id, rowVer, name, current: current ?? null });
        return;
      }
      writeStatus(id, rowVer, status, name, null);
    },
    [busy, writeStatus],
  );

  const logDecision = useCallback(
    (point: WorkspaceDiscussionPoint, name: string) => {
      if (busy) return;
      setFailure(null);
      startTransition(async () => {
        const result = await logDiscussionPointDecisionAction({
          meetingDiscussionPointId: point.MeetingDiscussionPointId,
          rowVer: point.RowVer,
          title: decisionTitle(previewText(point.DiscussionPoint), M.discussionPoint),
        });
        if (!result.ok) {
          fail(result.error);
          return;
        }
        answer(result.data);
        announce(M.decisionLogged(name));
      });
    },
    [busy, answer, fail, announce],
  );

  const logAssumption = useCallback(
    (point: WorkspaceDiscussionPoint, name: string) => {
      if (busy) return;
      setFailure(null);
      startTransition(async () => {
        const result = await logDiscussionPointAssumptionAction({
          meetingDiscussionPointId: point.MeetingDiscussionPointId,
          rowVer: point.RowVer,
        });
        if (!result.ok) {
          fail(result.error);
          return;
        }
        answer(result.data);
        announce(M.assumptionLogged(name));
      });
    },
    [busy, answer, fail, announce],
  );

  const setLogLinks = useCallback(
    (action: WorkspaceActionItem, kinds: GovernanceLogKind[], name: string) => {
      if (busy) return;
      setFailure(null);
      startTransition(async () => {
        const result = await setActionLogLinksAction({
          meetingActionItemId: action.MeetingActionItemId,
          rowVer: action.RowVer,
          kinds,
          title: decisionTitle(previewText(action.Action), M.action),
        });
        if (!result.ok) {
          fail(result.error);
          return;
        }
        answer(result.data);
        announce(M.logLinksSaved(name));
      });
    },
    [busy, answer, fail, announce],
  );

  const setTaskLinks = useCallback(
    (action: WorkspaceActionItem, keyDeliverableIds: number[], name: string) => {
      if (busy) return;
      setFailure(null);
      startTransition(async () => {
        const result = await setActionWbsLinksAction({
          meetingActionItemId: action.MeetingActionItemId,
          rowVer: action.RowVer,
          keyDeliverableIds,
        });
        if (!result.ok) {
          fail(result.error);
          return;
        }
        answer(result.data);
        announce(M.tasksSaved(name));
      });
    },
    [busy, answer, fail, announce],
  );

  // The server's formatted view while it matches; plain text until a refresh brings the new one.
  const pointView = useCallback(
    (point: WorkspaceDiscussionPoint) => {
      const view = pointViews[point.MeetingDiscussionPointId];
      if (view && view.html === point.DiscussionPoint) return view.node;
      return <p>{previewText(point.DiscussionPoint)}</p>;
    },
    [pointViews],
  );
  const sectionView = useCallback(
    (section: WorkspaceSection) => {
      const view = sectionViews[section.MeetingMinutesSectionId];
      if (view && view.html === section.Body) return view.node;
      return <p>{previewText(section.Body)}</p>;
    },
    [sectionViews],
  );
  const meetingViews = print?.meetingViews;
  const rich = useMemo<RichRenderer>(
    () =>
      richFromViews({ points: pointViews, sections: sectionViews, meeting: meetingViews ?? {} }),
    [pointViews, sectionViews, meetingViews],
  );

  const context: MinutesContextValue = {
    meetingId,
    projectId,
    canAddStakeholder,
    canCreate,
    canEdit,
    canDelete,
    busy,
    answer,
    move,
    askDelete: (next: DeleteTarget) => {
      setTarget(next);
      setConfirming(true);
    },
    focusSoon,
    pointView,
    sectionView,
    sections: shown.sections,
    people,
    setStatus,
    canLogDecision,
    decisionsHref,
    logDecision,
    canLogAssumption,
    assumptionsHref,
    logAssumption,
    today,
    logKinds,
    setLogLinks,
    taskOptions,
    setTaskLinks,
  };

  const siblings = agendaSiblings(tree);

  const failureAlert = failure ? (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-md border border-danger bg-danger-soft p-3 text-sm text-ink"
    >
      <p>{failure.message}</p>
      {failure.stale ? (
        <div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setFailure(null);
              router.refresh();
            }}
          >
            {M.reload}
          </Button>
        </div>
      ) : null}
    </div>
  ) : null;

  // The editor's blocks in the order a meeting is written in; the print layout opens each in place.
  const blocks = {
    Agenda: (
      <section aria-labelledby="agenda-heading" className="flex flex-col gap-3">
        <SectionHeading
          sectionKey="Agenda"
          fallback={M.agenda}
          heading={(title) => (
            <h3
              id="agenda-heading"
              tabIndex={-1}
              data-focus-key="agenda-heading"
              className="text-sm font-medium text-ink focus:outline-none"
            >
              {title}
            </h3>
          )}
        />
        {mode === "editor" ? failureAlert : null}
        {tree.length === 0 ? (
          <p className="text-sm text-ink-muted">{M.noAgenda}</p>
        ) : (
          <ol aria-label={M.agenda} className="flex flex-col gap-4">
            {tree.map((node, index) => (
              <AgendaBlock
                key={node.item.MeetingAgendaItemId}
                node={node}
                position={index + 1}
                siblings={siblings}
              />
            ))}
          </ol>
        )}
        {canCreate ? (
          adding ? (
            <AgendaItemForm
              onDone={() => {
                setAdding(false);
                focusSoon("agenda-add");
              }}
            />
          ) : (
            <div>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                data-focus-key="agenda-add"
                onClick={() => setAdding(true)}
              >
                {M.addAgendaItem}
              </Button>
            </div>
          )
        ) : null}
      </section>
    ),
    Summary: notes,
    AddedSections: <CustomSections sections={shown.sections} />,
    Conclusion: conclusion,
    CarryOver: (
      <section
        aria-labelledby="carried-over-heading"
        data-testid="carried-over"
        className="flex flex-col gap-2 rounded-md border border-accent bg-accent-soft p-4"
      >
        <div className="flex flex-col gap-0.5">
          <SectionHeading
            sectionKey="CarryOver"
            fallback={M.carriedOver}
            heading={(title) => (
              <h3 id="carried-over-heading" className="text-sm font-medium text-ink">
                {title}
              </h3>
            )}
          />
          <p className="text-xs text-ink-muted">{M.carriedOverHint}</p>
        </div>
        {carried.length === 0 ? (
          <p className="text-sm text-ink-muted">{M.noCarriedOver}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {carried.map(({ action, overdue: late }) => {
              const name = itemName(action.Action, M.action);
              return (
                <li
                  key={action.MeetingActionItemId}
                  data-testid="carried-over-action"
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
                >
                  <ActionDoneBox action={action} name={name} />
                  <span className="min-w-0 grow basis-48 text-ink wrap-anywhere">
                    {action.Action}
                  </span>
                  {action.AssigneeName ? (
                    <span className="text-ink-muted">{action.AssigneeName}</span>
                  ) : null}
                  {action.DueDate ? (
                    <span className="text-ink-muted tabular-nums">
                      {formatDate(action.DueDate)}
                    </span>
                  ) : null}
                  {late ? <OverdueBadge /> : null}
                  <Link
                    href={`${meetingsHref}/${action.FromMeetingId}`}
                    aria-label={M.openCarriedMeeting(action.FromSubject ?? app.untitled)}
                    className="text-accent print:text-ink-muted"
                  >
                    {M.carriedFrom(action.FromSubject ?? app.untitled)}
                  </Link>
                  <ActionStatusCell action={action} name={name} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    ),
    ActionItems: <ActionItemsTable actions={shown.actionItems} />,
  } satisfies Partial<Record<LayoutSectionKey, React.ReactNode>>;

  const switchTo = (next: MinutesMode) => {
    if (next !== mode) leave(() => setMode(next));
  };

  return (
    <MinutesContext.Provider value={context}>
      <div className="flex flex-col gap-6" data-testid="minutes" data-minutes-mode={mode}>
        {print ? (
          <div role="group" aria-label={P.modes} className="flex flex-wrap gap-1 print:hidden">
            {(["editor", "print"] as const).map((each) => (
              <Button
                key={each}
                type="button"
                size="compact"
                variant={mode === each ? "primary" : "secondary"}
                aria-pressed={mode === each}
                data-testid={`minutes-mode-${each}`}
                onClick={() => switchTo(each)}
              >
                {each === "editor" ? P.editorMode : P.printLayoutMode}
              </Button>
            ))}
          </div>
        ) : null}
        {print && mode === "print" ? (
          <>
            {failureAlert}
            <MinutesPrintLayout
              workspace={shown}
              projectId={projectId}
              projectName={print.projectName}
              userId={print.userId}
              today={today}
              templates={print.templates}
              canEdit={canEdit}
              canShare={print.canShare}
              rich={rich}
              blocks={blocks}
              leave={leave}
            />
          </>
        ) : (
          Object.entries(blocks).map(([key, block]) => <Fragment key={key}>{block}</Fragment>)
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={target ? confirmDeleteMessages.title(ENTITY[target.kind], target.name) : ""}
        body={target ? DELETE_BODY[target.kind] : ""}
        confirmLabel={actions.delete}
        onConfirm={confirmDelete}
        pending={busy}
      />

      {holding ? (
        <OnHoldReasonDialog
          // Each action brings its own reason into the dialog's state.
          key={holding.id}
          open
          actionName={holding.name}
          current={holding.current}
          pending={busy}
          onCancel={() => setHolding(null)}
          onConfirm={(reason) => {
            setHolding(null);
            writeStatus(holding.id, holding.rowVer, "on-hold", holding.name, reason);
          }}
        />
      ) : null}
    </MinutesContext.Provider>
  );
}
