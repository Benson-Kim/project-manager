"use client";

import { createContext, useContext } from "react";

/**
 * What the viewer may add from a picker without leaving the form. The layouts say it once, so no
 * form between them and a picker has to pass it on. It only decides what is offered: the Server
 * Action behind each add checks the right again.
 */
const ProjectRight = createContext(false);
const DeliverableRight = createContext<number | null>(null);

export function AddProjectRight({
  allowed,
  children,
}: {
  allowed: boolean;
  children: React.ReactNode;
}) {
  return <ProjectRight value={allowed}>{children}</ProjectRight>;
}

/** Deliverables are added to one project, so the right names it. */
export function AddDeliverableRight({
  projectId,
  allowed,
  children,
}: {
  projectId: number | null;
  allowed: boolean;
  children: React.ReactNode;
}) {
  return <DeliverableRight value={allowed ? projectId : null}>{children}</DeliverableRight>;
}

export function useCanAddProject(): boolean {
  return useContext(ProjectRight);
}

export function useCanAddDeliverable(projectId: number): boolean {
  return useContext(DeliverableRight) === projectId;
}
