"use client";

import { useCallback, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/format";
import { projectAudit as projectAuditMessages } from "@/lib/messages/projects";
import { getProjectAuditEntryAction, listProjectAuditAction } from "../actions";
import { actorText, diffAudit, humanize, projectEntityText } from "../model";
import type { ProjectAuditEntry, ProjectAuditLogRow } from "../schemas/audit-log";

const M = projectAuditMessages;

const ACTION_OPTIONS = ["Create", "Update", "Delete", "Restore"] as const;

const ENTITY_OPTIONS = [
  "app.Project",
  "app.ProjectAssignee",
  "app.Objective",
  "app.Requirement",
  "app.KeyDeliverable",
  "app.Stakeholder",
  "app.Supplier",
  "app.DailyActivity",
  "app.TodoItem",
  "app.Decision",
  "app.RiskIssue",
  "app.AssumptionConstraint",
  "app.ParkingLotItem",
  "app.QuestionAnswer",
  "app.Meeting",
  "app.Note",
  "app.Board",
  "app.Checklist",
  "app.Financial",
  "app.Whiteboard",
  "app.BpmnDiagram",
  "app.Keyword",
  "app.FileAttachment",
] as const;

const PAGE_SIZE = 25;

/**
 * Project change-history trigger and slide-over drawer.
 * Only mounted for project Managers / Admins (`projects:audit`).
 */
export function ProjectAuditDrawer({ projectId }: { projectId: number }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<ProjectAuditLogRow[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ProjectAuditEntry | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(
    async (opts: { page: number; search: string; action: string; entityName: string }) => {
      setLoading(true);
      setError(null);
      try {
        const result = await listProjectAuditAction({
          projectId,
          page: opts.page,
          pageSize: PAGE_SIZE,
          search: opts.search || undefined,
          action: opts.action || undefined,
          entityName: opts.entityName || undefined,
        });
        if (result.ok) {
          setRows(result.data.rows);
          setTotalCount(result.data.totalCount);
        } else {
          setError(result.error.message || M.loadFailed);
        }
      } catch {
        setError(M.loadFailed);
      } finally {
        setLoading(false);
      }
    },
    [projectId],
  );

  const openDrawer = () => {
    setOpen(true);
    setSelected(null);
    void load({ page, search, action: actionFilter, entityName: entityFilter });
  };

  const applyFilters = (next: {
    page?: number;
    search?: string;
    action?: string;
    entityName?: string;
  }) => {
    const p = next.page ?? 1;
    const s = next.search ?? search;
    const a = next.action ?? actionFilter;
    const e = next.entityName ?? entityFilter;
    setPage(p);
    setSearch(s);
    setActionFilter(a);
    setEntityFilter(e);
    setSelected(null);
    void load({ page: p, search: s, action: a, entityName: e });
  };

  const inspectEntry = async (auditLogId: number) => {
    setDetailLoading(true);
    setError(null);
    try {
      const result = await getProjectAuditEntryAction({ projectId, auditLogId });
      if (result.ok) {
        setSelected(result.data);
      } else {
        setError(result.error.message || M.loadFailed);
      }
    } catch {
      setError(M.loadFailed);
    } finally {
      setDetailLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const diffRows = selected ? diffAudit(selected.BeforeJson, selected.AfterJson) : [];

  return (
    <>
      <Button
        variant="secondary"
        size="compact"
        onClick={openDrawer}
        data-testid="project-audit-trigger"
      >
        {M.trigger}
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title={M.title} description={M.subtitle} wide>
        {selected ? (
          <div className="flex flex-col gap-4" data-testid="project-audit-detail">
            <div className="flex items-center justify-between gap-2">
              <Button variant="secondary" size="compact" onClick={() => setSelected(null)}>
                {M.back}
              </Button>
              <span className="text-xs text-ink-muted tabular-nums">
                {formatDateTime(selected.OccurredAtUtc)}
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-raised p-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-ink-muted">{M.who}</dt>
                <dd className="font-medium text-ink">{actorText(selected)}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-muted">{M.action}</dt>
                <dd className="font-medium text-ink">{humanize(selected.Action)}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-muted">{M.what}</dt>
                <dd className="font-medium text-ink wrap-anywhere">
                  {projectEntityText(selected)}
                </dd>
              </div>
            </dl>
            {diffRows.length === 0 ? (
              <p className="text-sm text-ink-muted">{M.nothingRecorded}</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-line">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-surface-raised text-ink-muted">
                    <tr>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.field}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.before}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.after}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffRows.map((d) => (
                      <tr key={d.field} className={d.changed ? "bg-accent-soft/40" : undefined}>
                        <th
                          scope="row"
                          className="border-b border-line px-3 py-2 font-medium text-ink"
                        >
                          <div className="flex items-center gap-1.5">
                            <span>{d.field}</span>
                            {d.changed ? <Badge value={M.changed} tone="blue" /> : null}
                          </div>
                        </th>
                        <td className="border-b border-line px-3 py-2 font-mono wrap-anywhere text-ink-muted">
                          {d.before ?? "—"}
                        </td>
                        <td className="border-b border-line px-3 py-2 font-mono wrap-anywhere text-ink">
                          {d.after ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4" data-testid="project-audit-list">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                applyFilters({ page: 1 });
              }}
            >
              <input
                type="search"
                aria-label={M.search}
                placeholder={M.search}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="min-h-9 min-w-40 flex-1 rounded-md border border-line bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none"
              />
              <select
                aria-label={M.actionFilter}
                value={actionFilter}
                onChange={(e) => applyFilters({ action: e.target.value, page: 1 })}
                className="min-h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink"
              >
                <option value="">{M.allActions}</option>
                {ACTION_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {humanize(a)}
                  </option>
                ))}
              </select>
              <select
                aria-label={M.entityFilter}
                value={entityFilter}
                onChange={(e) => applyFilters({ entityName: e.target.value, page: 1 })}
                className="min-h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink"
              >
                <option value="">{M.allEntities}</option>
                {ENTITY_OPTIONS.map((ent) => (
                  <option key={ent} value={ent}>
                    {humanize(ent)}
                  </option>
                ))}
              </select>
              <Button type="submit" size="compact" variant="secondary">
                {M.applyFilter}
              </Button>
              {search || actionFilter || entityFilter ? (
                <Button
                  type="button"
                  size="compact"
                  variant="ghost"
                  onClick={() => applyFilters({ search: "", action: "", entityName: "", page: 1 })}
                >
                  {M.resetFilters}
                </Button>
              ) : null}
            </form>

            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}

            {loading ? (
              <p className="text-sm text-ink-muted">{M.loading}</p>
            ) : rows.length === 0 ? (
              <p className="text-sm text-ink-muted">{M.empty}</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-line">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-surface-raised text-xs text-ink-muted">
                    <tr>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.when}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.who}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.action}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">{M.what}</th>
                      <th className="border-b border-line px-3 py-2 font-medium">
                        <span className="sr-only">{M.view}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.AuditLogId} className="hover:bg-surface-raised/60">
                        <td className="border-b border-line px-3 py-2 text-xs text-ink-muted whitespace-nowrap tabular-nums">
                          {formatDateTime(row.OccurredAtUtc)}
                        </td>
                        <td className="border-b border-line px-3 py-2 text-ink">
                          {actorText(row)}
                        </td>
                        <td className="border-b border-line px-3 py-2">
                          <Badge value={humanize(row.Action)} />
                        </td>
                        <td className="border-b border-line px-3 py-2 text-ink wrap-anywhere">
                          {projectEntityText(row)}
                        </td>
                        <td className="border-b border-line px-3 py-2 text-right">
                          <Button
                            size="compact"
                            variant="ghost"
                            disabled={detailLoading}
                            onClick={() => void inspectEntry(row.AuditLogId)}
                          >
                            {M.view}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {totalCount > PAGE_SIZE ? (
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>{M.pageSummary(page, totalPages)}</span>
                <div className="flex gap-2">
                  <Button
                    size="compact"
                    variant="secondary"
                    disabled={page <= 1 || loading}
                    onClick={() => applyFilters({ page: page - 1 })}
                  >
                    {M.previousPage}
                  </Button>
                  <Button
                    size="compact"
                    variant="secondary"
                    disabled={page >= totalPages || loading}
                    onClick={() => applyFilters({ page: page + 1 })}
                  >
                    {M.nextPage}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </Sheet>
    </>
  );
}
