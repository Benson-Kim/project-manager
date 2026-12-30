import { HelpHint } from "@/components/ui/help-hint";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { buildHeatmap, workloadWindow } from "../heatmap";
import { getWorkload } from "../repository/assignments";
import { WorkloadHeatmap } from "./workload-heatmap";

const C = messages.capacity;

/**
 * The capacity heatmap for the weeks from the viewer's own week on: every person the reader
 * shares a project with, or one project's people when `projectId` is given. A failed read says
 * so rather than showing an empty grid that would read as nobody being busy.
 */
export async function CapacityReport({
  actorUserId,
  today,
  weeks,
  projectId = null,
  heading = C.heading,
  testId,
}: {
  actorUserId: number;
  /** The viewer's "YYYY-MM-DD". */
  today: string;
  weeks: number;
  projectId?: number | null;
  heading?: string;
  testId?: string;
}) {
  const window = workloadWindow(today, weeks);
  let grid: ReturnType<typeof buildHeatmap> | null = null;
  try {
    grid = buildHeatmap(await getWorkload({ ...window, projectId }, actorUserId), projectId);
  } catch (err) {
    console.error("[capacity.heatmap] failed:", safeErrorMeta(err));
  }
  const headingId = `${testId ?? "capacity"}-heading`;
  return (
    <section className="flex flex-col gap-3" aria-labelledby={headingId}>
      <div className="flex items-center gap-2">
        <h2 id={headingId} className="text-base font-semibold text-ink">
          {heading}
        </h2>
        <HelpHint label={C.help} />
      </div>
      <p className="text-sm text-ink-muted">{projectId === null ? C.intro : C.teamIntro}</p>
      {grid ? (
        <WorkloadHeatmap
          weeks={grid.weeks}
          rows={grid.rows}
          currentProjectId={projectId}
          testId={testId}
        />
      ) : (
        <p className="text-sm text-ink-muted" role="status">
          {C.unavailable}
        </p>
      )}
    </section>
  );
}
