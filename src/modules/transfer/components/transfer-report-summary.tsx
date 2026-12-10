import { messages } from "@/lib/messages";
import type { ReportGroup, TransferReport } from "../report";

const T = messages.transfer;

/** One named group of rows, with the first few named and the rest counted. */
function Group({ label, group }: { label: string; group: ReportGroup }) {
  if (group.total === 0) return null;
  const hidden = group.total - group.items.length;
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-ink">
        {label} · {group.total}
      </p>
      <ul className="mt-1 list-disc pl-5 text-sm text-ink-muted">
        {group.items.map((item) => (
          <li key={item.uid}>{item.label}</li>
        ))}
        {hidden > 0 ? <li>{T.andMore(hidden)}</li> : null}
      </ul>
    </div>
  );
}

/**
 * What bringing a file in would do, or did: the three counts first, then every group of rows the
 * file does not change, each naming the first few so a file of thousands cannot fill the screen.
 */
export function TransferReportSummary({ report }: { report: TransferReport }) {
  const quiet =
    report.added === 0 &&
    report.updated === 0 &&
    report.keptLocal.total === 0 &&
    report.keptDeleted.total === 0 &&
    report.dropped.total === 0;

  return (
    <div data-testid="transfer-report">
      <dl className="grid grid-cols-3 gap-2 text-sm">
        {[
          [T.added, report.added],
          [T.updated, report.updated],
          [T.unchanged, report.unchanged],
        ].map(([label, count]) => (
          <div key={label} className="rounded-md border border-line p-2">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="text-lg font-medium text-ink">{count}</dd>
          </div>
        ))}
      </dl>
      {quiet ? <p className="mt-3 text-sm text-ink-muted">{T.nothingToDo}</p> : null}
      <Group label={T.keptLocal} group={report.keptLocal} />
      <Group label={T.keptDeleted} group={report.keptDeleted} />
      <Group label={T.dropped} group={report.dropped} />
    </div>
  );
}
