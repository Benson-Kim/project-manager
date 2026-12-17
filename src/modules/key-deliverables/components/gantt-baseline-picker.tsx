"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/form/inputs";
import { useToast } from "@/components/ui/toast";
import { formatDate } from "@/lib/format";
import { actions as actionsMessages, errors as errorsMessages } from "@/lib/messages/common";
import { keyDeliverables as keyDeliverablesMessages } from "@/lib/messages/wbs";
import { captureBaselineAction, deleteBaselineAction, readBaselineAction } from "../actions";
import { BASELINE_NAME_MAX, type BaselineItem, type BaselineRow } from "../schemas/baseline";
import { firstError } from "./wbs-queue";

const S = keyDeliverablesMessages.schedule;

export interface GanttBaseline {
  baselines: readonly BaselineRow[];
  selectedId: number | null;
  /** The chosen baseline's items by deliverable; null while none is chosen or it is loading. */
  items: ReadonlyMap<number, BaselineItem> | null;
  select(id: number | null): void;
  replace(rows: readonly BaselineRow[]): void;
}

/** The project's baselines and the one drawn under the Gantt; a later choice wins a slow load. */
export function useGanttBaseline(initial: readonly BaselineRow[]): GanttBaseline {
  const { toast } = useToast();
  const [baselines, setBaselines] = useState(initial);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [items, setItems] = useState<ReadonlyMap<number, BaselineItem> | null>(null);
  const asked = useRef(0);

  async function load(id: number, ticket: number) {
    let result: Awaited<ReturnType<typeof readBaselineAction>> | null;
    try {
      result = await readBaselineAction({ baselineId: id });
    } catch {
      result = null;
    }
    if (ticket !== asked.current) return;
    if (result?.ok) {
      setItems(new Map(result.data.map((item) => [item.id, item])));
      return;
    }
    setSelectedId(null);
    toast({ variant: "error", title: result ? firstError(result.error) : S.baselineFailed });
  }

  return {
    baselines,
    selectedId,
    items,
    select(id) {
      const ticket = ++asked.current;
      setSelectedId(id);
      setItems(null);
      if (id !== null) void load(id, ticket);
    },
    replace: setBaselines,
  };
}

const toolButton =
  "flex h-control cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-coral";

/** The Gantt toolbar's baseline choice, with Capture and Delete for those allowed to. */
export function GanttBaselinePicker({
  projectId,
  baseline,
  canCreate,
  canDelete,
}: {
  projectId: number;
  baseline: GanttBaseline;
  canCreate: boolean;
  canDelete: boolean;
}) {
  const { toast } = useToast();
  const [capturing, setCapturing] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const chosen =
    baseline.baselines.find((b) => b.ProjectBaselineId === baseline.selectedId) ?? null;

  async function capture(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      const result = await captureBaselineAction({ projectId, name });
      if (!result.ok) {
        setError(firstError(result.error));
        return;
      }
      baseline.replace(result.data.baselines);
      baseline.select(result.data.captured.ProjectBaselineId);
      toast({ variant: "success", title: S.baselineCaptured(result.data.captured.Name) });
      setCapturing(false);
      setName("");
      setError(null);
    } catch {
      setError(errorsMessages.INTERNAL);
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!chosen) return;
    setPending(true);
    try {
      const result = await deleteBaselineAction({
        baselineId: chosen.ProjectBaselineId,
        rowVer: chosen.RowVer,
      });
      if (!result.ok) {
        toast({ variant: "error", title: firstError(result.error) });
        return;
      }
      baseline.replace(result.data);
      baseline.select(null);
      toast({ variant: "success", title: S.baselineDeleted });
      setDeleting(false);
    } catch {
      toast({ variant: "error", title: errorsMessages.INTERNAL });
    } finally {
      setPending(false);
    }
  }

  if (baseline.baselines.length === 0 && !canCreate) return null;

  return (
    <div className="flex items-center gap-1" data-testid="gantt-tools-baselines">
      {baseline.baselines.length > 0 ? (
        <Select
          aria-label={S.baseline}
          data-testid="gantt-tools-baseline"
          value={baseline.selectedId ?? ""}
          onChange={(event) =>
            baseline.select(event.target.value ? Number(event.target.value) : null)
          }
          className="h-control w-auto max-w-56 py-0 text-xs"
        >
          <option value="">{S.noBaseline}</option>
          {baseline.baselines.map((b) => (
            <option key={b.ProjectBaselineId} value={b.ProjectBaselineId}>
              {`${b.Name} · ${formatDate(b.CapturedAtUtc)}`}
            </option>
          ))}
        </Select>
      ) : null}
      {canDelete && chosen ? (
        <button
          type="button"
          aria-label={S.deleteBaseline(chosen.Name)}
          title={S.deleteBaseline(chosen.Name)}
          data-testid="gantt-tools-baseline-delete"
          onClick={() => setDeleting(true)}
          className={toolButton}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
      {canCreate ? (
        <button
          type="button"
          data-testid="gantt-tools-baseline-capture"
          onClick={() => setCapturing(true)}
          className={toolButton}
        >
          {S.captureBaseline}
        </button>
      ) : null}
      <Dialog open={capturing} onOpenChange={setCapturing} title={S.captureBaseline}>
        <form onSubmit={(event) => void capture(event)} noValidate>
          <label htmlFor="gantt-baseline-name" className="text-sm font-medium text-ink">
            {S.baselineName}
          </label>
          <Input
            id="gantt-baseline-name"
            data-testid="gantt-baseline-name"
            value={name}
            maxLength={BASELINE_NAME_MAX}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "gantt-baseline-error" : undefined}
            onChange={(event) => setName(event.target.value)}
            className="mt-1"
          />
          {error ? (
            <p id="gantt-baseline-error" role="alert" className="mt-1 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <DialogActions onCancel={() => setCapturing(false)}>
            <Button type="submit" pending={pending} data-testid="gantt-baseline-save">
              {S.captureBaseline}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
      {chosen ? (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={S.deleteBaselineTitle(chosen.Name)}
          body={S.deleteBaselineBody}
          confirmLabel={actionsMessages.delete}
          onConfirm={() => void remove()}
          pending={pending}
        />
      ) : null}
    </div>
  );
}
