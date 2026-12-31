import Link from "next/link";
import { PANEL_BODY, PANEL_SHELL } from "@/components/ui/panel-styles";
import { formatDate } from "@/lib/format";
import { safeErrorMeta } from "@/lib/log";
import { messages } from "@/lib/messages";
import { formatHours } from "../heatmap";
import { groupMyWork, plainTitle } from "../my-work";
import { listMyOpenWork } from "../repository/assignments";
import { assignedEntity, assignmentHref, type Assignment } from "../schemas/assignment";

const M = messages.assignments;

/** How many items a group shows on the dashboard before it says how many more there are. */
const SHOWN_PER_GROUP = 8;

const entityLabel = (assignment: Assignment) => {
  const entity = assignedEntity(assignment.entityName);
  return entity ? M.entities[entity] : M.otherRecord;
};

/**
 * Everything assigned to the signed-in person across their projects, by when it is due, each line
 * a way in to the record. Every row has passed the person's access, read permission and the
 * record's visibility in the proc. With nothing assigned the panel is not drawn at all.
 */
export async function MyWorkPanel({ userId, today }: { userId: number; today: string }) {
  let assignments: Assignment[];
  try {
    assignments = await listMyOpenWork(userId);
  } catch (err) {
    console.error("[home.my-work] failed:", safeErrorMeta(err));
    return null;
  }
  if (assignments.length === 0) return null;
  const groups = groupMyWork(assignments, today);

  return (
    <section aria-labelledby="my-work-heading" className={PANEL_SHELL} data-testid="my-work">
      <div className="border-b border-line px-4 py-2.5">
        <h2
          id="my-work-heading"
          className="text-xs font-semibold uppercase tracking-wide text-ink-muted"
        >
          {M.myWork}
        </h2>
      </div>
      <div className={`${PANEL_BODY} flex flex-col gap-4`}>
        {groups.map(({ group, items }) => (
          <section key={group} aria-labelledby={`my-work-${group}`} data-testid="my-work-group">
            <h3
              id={`my-work-${group}`}
              className={`text-sm font-semibold ${group === "overdue" ? "text-danger" : "text-ink"}`}
            >
              {M.groups[group]}
            </h3>
            <ul className="flex flex-col divide-y divide-line">
              {items.slice(0, SHOWN_PER_GROUP).map((item) => (
                <li key={item.assignmentId} className="py-1.5">
                  <Link
                    href={assignmentHref(item)}
                    className="flex min-h-control flex-col justify-center text-sm"
                    data-testid="my-work-row"
                  >
                    <span className="font-medium text-accent wrap-anywhere">
                      {plainTitle(item)}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {[
                        entityLabel(item),
                        item.projectName,
                        item.dueDate ? M.due(formatDate(item.dueDate)) : null,
                        item.status,
                        item.effortHours ? M.hours(formatHours(item.effortHours)) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {items.length > SHOWN_PER_GROUP ? (
              <p className="pt-1 text-xs text-ink-muted">
                {M.more(items.length - SHOWN_PER_GROUP)}
              </p>
            ) : null}
          </section>
        ))}
      </div>
    </section>
  );
}
