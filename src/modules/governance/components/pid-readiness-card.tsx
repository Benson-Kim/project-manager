import { messages } from "@/lib/messages";
import {
  pidReadiness,
  type PidProjectFields,
  type PidRegisterTotals,
} from "../domain/pid-readiness";

const L = messages.governance.pid;

/**
 * What the initiation documentation still needs, read from the project's own charter, registers
 * and financials. Nothing here is a new field to fill in: each line points at something the
 * project already has a place for. Rendered only when the project runs under PRINCE2.
 */
export function PidReadinessCard({
  project,
  totals,
}: {
  project: PidProjectFields;
  totals: PidRegisterTotals;
}) {
  const readiness = pidReadiness(project, totals);

  return (
    <section
      data-testid="pid-readiness-card"
      className="rounded-xl border border-line bg-surface p-pad shadow-sm"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-heading font-semibold tracking-tight text-ink">{L.title}</h2>
        <span className="shrink-0 text-xs text-ink-muted">
          {L.progress(readiness.done, readiness.total)}
        </span>
      </div>
      <p className="mt-1 text-xs text-ink-muted">{L.intro}</p>
      <ul className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {readiness.checks.map(({ check, done }) => (
          <li key={check} className="flex items-center gap-2 text-sm">
            <span
              aria-hidden="true"
              className={`inline-block size-2 shrink-0 rounded-full ${
                done ? "bg-accent" : "bg-ink-faint"
              }`}
            />
            <span className={done ? "text-ink" : "text-ink-muted"}>{L.checks[check]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
