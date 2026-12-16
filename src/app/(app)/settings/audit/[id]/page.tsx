import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth/provider";
import { AppError } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { messages } from "@/lib/messages";
import { viewerTimeZone } from "@/lib/viewer-day";
import { actorText, diffAudit, entityText, humanize } from "@/modules/audit/model";
import { getAuditEntry } from "@/modules/audit/repository/audit-log";
import { auditEntryIdParam } from "@/modules/audit/schemas/audit-log";
import { SettingsIconTile } from "../../settings-primitives";

const A = messages.settings.audit;

export const metadata: Metadata = { title: `${A.entry} — ${messages.app.name}` };

/**
 * One audit entry, Admin only (notFound() here, FORBIDDEN_ROW in usp_Audit_GetById). Every value
 * is rendered as React text, never as markup: an entry can hold whatever a user typed.
 */
export default async function AuditEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth.requireSession();
  if (session.role !== "Admin") notFound();
  const id = auditEntryIdParam.safeParse((await params).id);
  if (!id.success) notFound();

  const [entry, tz] = await Promise.all([
    getAuditEntry(id.data, session.userId).catch((err: unknown) => {
      if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
      throw err;
    }),
    viewerTimeZone(),
  ]);
  const diff = diffAudit(entry.BeforeJson, entry.AfterJson);

  return (
    <section className="mx-auto w-full max-w-6xl p-5 pb-8 sm:p-7 lg:p-8">
      <header className="mb-6 flex items-center gap-3">
        <SettingsIconTile name="history" />
        <h1 className="text-xl font-semibold tracking-tight text-ink">
          {humanize(entry.Action)}: {entityText(entry)}
        </h1>
      </header>
      <dl className="mb-5 grid gap-4 rounded-2xl border border-line bg-surface p-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="text-xs font-medium text-ink-muted">{A.when}</dt>
          <dd className="mt-1 text-ink">{formatDateTime(entry.OccurredAtUtc, tz)}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-ink-muted">{A.who}</dt>
          <dd className="mt-1 text-ink">{actorText(entry)}</dd>
        </div>
        {entry.IpAddress ? (
          <div>
            <dt className="text-xs font-medium text-ink-muted">{A.ipAddress}</dt>
            <dd className="mt-1 text-ink">{entry.IpAddress}</dd>
          </div>
        ) : null}
      </dl>
      {diff.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line bg-surface px-6 py-10 text-center text-sm text-ink-muted">
          {A.nothingRecorded}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface p-5 shadow-sm">
          <table data-testid="audit-diff" className="w-full min-w-[36rem] text-left text-sm">
            <thead className="bg-surface-raised text-ink-muted">
              <tr>
                <th scope="col" className="px-3 py-3 font-medium">
                  {A.field}
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  {A.before}
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  {A.after}
                </th>
              </tr>
            </thead>
            <tbody>
              {diff.map((row) => (
                <tr
                  key={row.field}
                  data-changed={row.changed || undefined}
                  className="border-t border-line align-top"
                >
                  <th scope="row" className="px-3 py-3 font-medium text-ink">
                    {humanize(row.field)}
                    {row.changed ? <span className="sr-only"> ({A.changed})</span> : null}
                  </th>
                  <td className="px-3 py-3 break-words whitespace-pre-wrap text-ink-muted">
                    {row.before ?? ""}
                  </td>
                  <td
                    className={`px-3 py-3 break-words whitespace-pre-wrap ${row.changed ? "font-medium text-ink" : "text-ink-muted"}`}
                  >
                    {row.after ?? ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Link
        href="/settings/audit"
        className="mt-5 inline-flex min-h-10 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        {A.back}
      </Link>
    </section>
  );
}
