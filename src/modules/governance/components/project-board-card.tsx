import { messages } from "@/lib/messages";
import { projectBoard } from "../domain/project-board";

const L = messages.governance.board;

/**
 * The project board and assurance, read live from the project team. It stores nothing of its own:
 * a title given on the team panel appears here, and a seat nobody holds is shown as unfilled so
 * the gap is visible rather than silent. Rendered only when the project runs under PRINCE2.
 */
export function ProjectBoardCard({
  assignees,
}: {
  assignees: readonly { Role: string; PersonName: string; UserId: number | null }[];
}) {
  const seats = projectBoard(assignees);

  return (
    <section
      data-testid="project-board-card"
      className="rounded-xl border border-line bg-surface p-pad shadow-sm"
    >
      <h2 className="text-heading font-semibold tracking-tight text-ink">{L.title}</h2>
      <p className="mt-1 text-xs text-ink-muted">{L.intro}</p>
      <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        {seats.map((seat) => (
          <div key={seat.role} className="min-w-0">
            <dt className="text-xs font-medium text-ink-muted">{seat.role}</dt>
            <dd className="truncate text-sm text-ink">
              {seat.members.length === 0 ? (
                <span className="text-ink-faint">{L.vacant}</span>
              ) : (
                seat.members.map((member) => member.personName).join(", ")
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
