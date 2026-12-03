import Link from "next/link";
import { ProjectLink } from "@/components/ui/project-link";
import { messages } from "@/lib/messages";
import type { SearchHit } from "../schemas/search";

export function SearchHitList({ hits }: { hits: readonly SearchHit[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {hits.map((hit) => (
        <li
          key={`${hit.kind}-${hit.id}`}
          data-testid={`search-hit-${hit.kind}-${hit.id}`}
          className="flex flex-col justify-between gap-2 rounded-lg border border-line bg-surface p-3.5 transition-colors hover:bg-hover/40"
        >
          {hit.href !== null && hit.projectId !== null ? (
            <>
              <Link
                href={hit.href}
                data-testid={`search-hit-link-${hit.kind}-${hit.id}`}
                className="group flex flex-col gap-1 focus-visible:rounded-sm"
              >
                <span className="text-sm font-semibold text-ink group-hover:text-accent">
                  {hit.title}
                </span>
                {hit.snippet ? (
                  <span className="line-clamp-2 text-xs text-ink-muted">{hit.snippet}</span>
                ) : null}
              </Link>
              <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2 text-xs text-ink-muted">
                <ProjectLink
                  projectId={hit.projectId}
                  className="truncate font-medium text-accent hover:underline"
                >
                  {hit.projectName}
                </ProjectLink>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-ink">{hit.title}</span>
                {hit.snippet ? (
                  <span className="line-clamp-2 text-xs text-ink-muted">{hit.snippet}</span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-line/60 pt-2 text-xs text-ink-muted">
                <span className="inline-flex items-center rounded-full border border-line bg-surface-raised px-2 py-0.5 text-xs font-medium text-ink-muted">
                  <ProjectLink projectId={null}>{messages.search.noProject}</ProjectLink>
                </span>
              </div>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
