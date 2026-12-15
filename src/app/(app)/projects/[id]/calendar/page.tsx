import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { messages } from "@/lib/messages";
import { parseProjectId } from "../project-id";
import { ProjectTodosScreen } from "../todos/project-todos-screen";
import { ProjectCalendarScreen, ProjectCalendarTabs } from "./project-calendar-screen";

export const metadata: Metadata = {
  title: `${messages.projects.calendarSection} — ${messages.app.name}`,
};

/**
 * The project's calendar section: its to-dos by month (and the planner), with a new to-do from
 * any day; or, with ?view=project, everything dated in the project.
 */
export default async function ProjectCalendarPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const projectId = parseProjectId(id);
  if (projectId === null) notFound();
  const raw = await searchParams;
  if (raw.view === "project") return <ProjectCalendarScreen projectId={projectId} raw={raw} />;
  return (
    <>
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6">
        <ProjectCalendarTabs projectId={projectId} current="todos" />
      </div>
      <ProjectTodosScreen projectId={projectId} raw={raw} calendarOnly />
    </>
  );
}
