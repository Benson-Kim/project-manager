"use client";

import { useId, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { projects } from "@/lib/messages/projects";
import { rankByMatch } from "@/components/ui/form/rank-options";
import { askBeforeLeaving } from "@/components/ui/form/unsaved-guard";

export interface ProjectOption {
  id: number;
  name: string;
}

export function ProjectHeader({
  projectId,
  options,
}: {
  projectId: number;
  options: ProjectOption[];
}) {
  const listboxId = useId();
  const pathname = usePathname();
  const router = useRouter();
  const selectedProject = options.find((option) => option.id === projectId) ?? null;
  const [query, setQuery] = useState(selectedProject?.name ?? "");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(
    () => rankByMatch(options, query, (option) => option.name).map(({ option }) => option),
    [options, query],
  );

  function selectProject(nextProjectId: number) {
    const currentPrefix = `/projects/${projectId}`;
    const suffix = pathname.startsWith(`${currentPrefix}/`)
      ? pathname.slice(currentPrefix.length)
      : "";
    const segments = suffix.split("/").filter(Boolean);
    const firstId = segments.findIndex((segment) => /^\d+$/.test(segment));
    const targetSuffix =
      firstId === -1 ? suffix : firstId === 0 ? "" : `/${segments.slice(0, firstId).join("/")}`;
    const nextPath = `/projects/${nextProjectId}${targetSuffix}`;
    setOpen(false);
    setActiveIndex(0);
    const go = () => {
      setQuery(options.find((option) => option.id === nextProjectId)?.name ?? "");
      router.push(nextPath);
    };
    if (!askBeforeLeaving(go, { href: nextPath })) go();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter") {
      if (open && filtered[activeIndex]) {
        event.preventDefault();
        selectProject(filtered[activeIndex].id);
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.stopPropagation();
        setOpen(false);
        setActiveIndex(0);
      }
    }
  }

  return (
    <div data-testid="project-header" className="relative min-w-0 flex-1 max-w-xl">
      <label htmlFor="project-switcher" className="sr-only">
        {projects.jumpToProject}
      </label>
      <input
        id="project-switcher"
        role="combobox"
        aria-controls={listboxId}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-autocomplete="list"
        aria-activedescendant={
          open && filtered[activeIndex] ? `${listboxId}-${filtered[activeIndex].id}` : undefined
        }
        aria-label={projects.jumpToProject}
        autoComplete="off"
        className="min-h-control w-full rounded-full border border-line bg-surface pr-8.5 pl-2.5 sm:pr-11 sm:pl-3.5 text-base font-medium text-ink"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // Allow option mousedown to win over blur-close (same guard as Combobox).
          setTimeout(() => setOpen(false), 100);
        }}
        onKeyDown={onKeyDown}
      />
      <button
        type="button"
        aria-label={projects.jumpToProject}
        aria-expanded={open}
        tabIndex={-1}
        className="absolute top-1/2 right-1.5 flex size-mini -translate-y-1/2 items-center justify-center rounded-full text-ink-muted hover:bg-hover"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((current) => !current)}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden="true">
          <path
            d="m6 9 6 6 6-6"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <ul
        id={listboxId}
        role="listbox"
        hidden={!open}
        className="absolute z-(--z-dropdown) mt-1 max-h-60 w-full overflow-auto rounded-lg border border-line bg-surface-raised shadow-lg"
      >
        {filtered.map((option, index) => (
          <li
            key={option.id}
            id={`${listboxId}-${option.id}`}
            role="option"
            aria-selected={option.id === projectId}
            className={`flex min-h-control cursor-pointer items-center px-3 py-1 text-sm whitespace-nowrap first:rounded-t-lg last:rounded-b-lg transition-colors duration-(--duration-fast) ${
              index === activeIndex
                ? "bg-accent-soft text-ink"
                : "text-ink-muted hover:text-ink hover:bg-hover"
            }`}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setActiveIndex(index)}
            onClick={() => selectProject(option.id)}
          >
            {option.name}
          </li>
        ))}
      </ul>
    </div>
  );
}
