import { Button } from "@/components/ui/button";
import { buttonClass } from "@/components/ui/button-styles";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListPager } from "@/components/ui/data-view/list-pager";
import { SearchInput } from "@/components/ui/data-view/search-input";
import { Input } from "@/components/ui/form/inputs";
import { auth } from "@/lib/auth/provider";
import { formatDateTime } from "@/lib/format";
import { DEFAULT_PAGE_SIZE, parseListParams, totalPages } from "@/lib/list-params";
import { messages } from "@/lib/messages";
import { viewerTimeZone } from "@/lib/viewer-day";
import { actorText, entityText, humanize } from "@/modules/audit/model";
import { listAuditLog } from "@/modules/audit/repository/audit-log";
import { AUDIT_SORT, parseAuditFilters } from "@/modules/audit/schemas/audit-log";
import { SettingsIcon, SettingsIconTile } from "../settings-primitives";

const A = messages.settings.audit;

export const metadata: Metadata = { title: `${A.title} — ${messages.app.name}` };

/**
 * Settings > Audit log, Admin only. notFound() for a User keeps the page out of reach, and
 * usp_Audit_List refuses a non-Admin too, so hiding the link is never the only control.
 */
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth.requireSession();
  if (session.role !== "Admin") notFound();
  const rawSearchParams = await searchParams;
  const params = parseListParams(rawSearchParams, AUDIT_SORT);
  const filters = parseAuditFilters(rawSearchParams);
  const [{ rows, totalCount }, tz] = await Promise.all([
    listAuditLog(params, session.userId, DEFAULT_PAGE_SIZE, filters),
    viewerTimeZone(),
  ]);

  return (
    <section className="mx-auto w-full max-w-6xl pb-8 pt-3">
      <header className="mb-3 flex items-center gap-2">
        <SettingsIconTile name="history" />
        <h1 className="text-base font-medium text-ink">{A.title}</h1>
      </header>
      <div className="mb-5 flex flex-col gap-3">
        <SearchInput testId="audit-search" placeholder={A.search} />
        <form
          method="get"
          className="grid gap-2.5 rounded-xl border border-line bg-surface p-pad sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
        >
          {params.q ? <input type="hidden" name="q" value={params.q} /> : null}
          <label className="grid gap-1 text-xs font-medium text-ink-muted">
            <span>{A.action}</span>
            <Input
              type="text"
              name="action"
              defaultValue={
                typeof rawSearchParams.action === "string" ? rawSearchParams.action : ""
              }
              placeholder={A.actionExample}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink-muted">
            <span>{A.ipAddress}</span>
            <Input
              type="text"
              name="ip"
              defaultValue={filters.ipAddress ?? ""}
              placeholder="192.0.2.1"
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink-muted">
            <span>{A.recordId}</span>
            <Input
              type="text"
              name="entityId"
              defaultValue={filters.entityId ?? ""}
              placeholder="42"
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink-muted">
            <span>{A.fromDate}</span>
            <Input
              type="date"
              name="from"
              defaultValue={typeof rawSearchParams.from === "string" ? rawSearchParams.from : ""}
            />
          </label>
          <label className="grid gap-1 text-xs font-medium text-ink-muted">
            <span>{A.toDate}</span>
            <Input
              type="date"
              name="to"
              defaultValue={typeof rawSearchParams.to === "string" ? rawSearchParams.to : ""}
            />
          </label>
          <div className="flex items-center gap-2">
            <Button type="submit" variant="secondary">
              {A.filter}
            </Button>
            <Link href="/settings/audit" className={buttonClass("ghost")}>
              {messages.actions.clearFilters}
            </Link>
          </div>
        </form>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-pad py-8 text-center">
          <div className="flex justify-center">
            <SettingsIconTile name="history" />
          </div>
          <p className="mt-3 text-sm text-ink-muted">{A.empty}</p>
        </div>
      ) : (
        <div data-testid="audit-table" role="table" aria-label={A.title}>
          <div role="rowgroup" className="sr-only">
            <div role="row">
              {[A.when, A.who, A.action, A.what, A.ipAddress, messages.datasheet.actions].map(
                (label) => (
                  <span key={label} role="columnheader">
                    {label}
                  </span>
                ),
              )}
            </div>
          </div>
          <div role="rowgroup" className="grid gap-2.5">
            {rows.map((row) => {
              const when = formatDateTime(row.OccurredAtUtc, tz);
              const action = humanize(row.Action);
              const what = entityText(row);
              return (
                <article
                  key={row.AuditLogId}
                  role="row"
                  className="grid gap-3 rounded-xl border border-line bg-surface p-pad shadow-sm sm:grid-cols-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_auto] lg:items-center"
                >
                  <div role="cell" className="flex min-w-0 items-center gap-3">
                    <SettingsIconTile name="history" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-ink-muted">{A.when}</p>
                      <p className="mt-1 whitespace-nowrap text-sm text-ink">{when}</p>
                    </div>
                  </div>
                  <div role="cell" className="min-w-0">
                    <p className="text-xs font-medium text-ink-muted">{A.who}</p>
                    <p className="mt-1 truncate text-sm text-ink">{actorText(row)}</p>
                  </div>
                  <div role="cell" className="min-w-0">
                    <p className="text-xs font-medium text-ink-muted">{A.action}</p>
                    <p className="mt-1 text-sm font-medium text-ink">{action}</p>
                  </div>
                  <div role="cell" className="min-w-0">
                    <p className="text-xs font-medium text-ink-muted">{A.what}</p>
                    <p className="mt-1 truncate text-sm text-ink">{what}</p>
                  </div>
                  <div role="cell" className="min-w-0">
                    <p className="text-xs font-medium text-ink-muted">{A.ipAddress}</p>
                    <p className="mt-1 truncate text-sm text-ink">{row.IpAddress ?? "—"}</p>
                  </div>
                  <div
                    role="cell"
                    className="justify-self-start sm:col-span-2 lg:col-span-1 lg:justify-self-end"
                  >
                    <Link
                      href={`/settings/audit/${row.AuditLogId}`}
                      aria-label={A.viewEntry(action, what, when)}
                      className={buttonClass("secondary")}
                    >
                      {A.view}
                      <SettingsIcon name="eye" className="size-4" />
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
      <ListPager
        className="mt-4"
        page={params.page}
        pages={totalPages(totalCount, DEFAULT_PAGE_SIZE)}
      />
    </section>
  );
}
