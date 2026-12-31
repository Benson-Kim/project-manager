import type { ReactNode } from "react";
import { DEFAULT_ROLLUP_MODE, PROGRESS_ROLLUP_MODES } from "@/lib/deliverable-modes";
import { settings } from "@/lib/messages/admin";
import { governance } from "@/lib/messages/governance";
import { keyDeliverables } from "@/lib/messages/wbs";
import { CANCELLED_STATUS, STATUS_COMPLETION } from "@/modules/key-deliverables/schemas/wbs";
import { HEALTH_AREAS, type HealthCauseKind } from "../schemas/portfolio";
import { RagPill } from "./rag-pill";

const L = settings.scoring;
const CELL = "py-2 pr-4 align-top";

function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-xl border border-line bg-surface p-pad text-sm text-ink-muted shadow-sm"
    >
      <h2 id={id} className="mb-2 text-base font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

function RuleTable({
  labelledBy,
  testId,
  head,
  rows,
}: {
  labelledBy: string;
  testId: string;
  head: readonly { key: string; label: ReactNode }[];
  rows: readonly { key: string; name: ReactNode; cells: readonly ReactNode[] }[];
}) {
  return (
    <div className="my-3 overflow-x-auto">
      <table aria-labelledby={labelledBy} data-testid={testId} className="w-full text-left text-sm">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h.key} scope="col" className={`${CELL} font-medium`}>
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-line">
              <th scope="row" className={`${CELL} font-medium text-ink`}>
                {row.name}
              </th>
              {row.cells.map((cell, i) => (
                <td key={head[i + 1]!.key} className={CELL}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Causes({ kinds }: { kinds: readonly HealthCauseKind[] }) {
  if (kinds.length === 0) return L.health.never;
  return (
    <ul className="space-y-1">
      {kinds.map((kind) => (
        <li key={kind}>{governance.causes.kinds[kind]}</li>
      ))}
    </ul>
  );
}

/** The weights and rules behind progress and health, read from the constants the app works by. */
export function ScoringRules() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card id="scoring-done" title={L.done.title}>
        <p>{L.done.intro}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>{L.done.stated}</li>
          <li>{L.done.requirements}</li>
          <li>{L.done.status}</li>
        </ol>
        <RuleTable
          labelledBy="scoring-done"
          testId="scoring-status"
          head={[
            { key: "status", label: L.done.column },
            { key: "percent", label: L.done.percent },
          ]}
          rows={[
            ...STATUS_COMPLETION.map(({ status, percent }) => ({
              key: status,
              name: status,
              cells: [`${percent}%`],
            })),
            { key: "other", name: L.done.other, cells: ["0%"] },
            { key: CANCELLED_STATUS, name: CANCELLED_STATUS, cells: [L.done.cancelled] },
          ]}
        />
      </Card>

      <Card id="scoring-rollup" title={L.rollup.title}>
        <p>{L.rollup.intro}</p>
        <p className="mt-1">{L.rollup.setting}</p>
        <RuleTable
          labelledBy="scoring-rollup"
          testId="scoring-rollup-modes"
          head={[
            { key: "mode", label: L.rollup.column },
            { key: "meaning", label: L.rollup.meaning },
          ]}
          rows={PROGRESS_ROLLUP_MODES.map((mode) => ({
            key: mode,
            name:
              mode === DEFAULT_ROLLUP_MODE
                ? `${keyDeliverables.schedule.rollupModes[mode]} (${L.rollup.isDefault})`
                : keyDeliverables.schedule.rollupModes[mode],
            cells: [L.rollup.modes[mode]],
          }))}
        />
        <p>{L.rollup.missing}</p>
      </Card>

      <div className="lg:col-span-2">
        <Card id="scoring-health" title={L.health.title}>
          <p>{L.health.intro}</p>
          <RuleTable
            labelledBy="scoring-health"
            testId="scoring-health-areas"
            head={[
              { key: "area", label: L.health.column },
              { key: "red", label: <RagPill rag="Red" /> },
              { key: "amber", label: <RagPill rag="Amber" /> },
            ]}
            rows={HEALTH_AREAS.map(({ area, red, amber }) => ({
              key: area,
              name: L.health.areas[area],
              cells: [<Causes key="red" kinds={red} />, <Causes key="amber" kinds={amber} />],
            }))}
          />
          <p>{L.health.hidden}</p>
          <p className="mt-1">{L.health.unrated}</p>
          <p className="mt-1">{L.health.pack}</p>
        </Card>
      </div>
    </div>
  );
}
