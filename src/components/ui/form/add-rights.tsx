"use client";

import { createContext, useContext } from "react";
import type { ActionResult } from "@/lib/action";

/**
 * What the viewer may add from a picker without leaving the form. The layouts say it once, so no
 * form between them and a picker has to pass it on. It only decides what is offered: the Server
 * Action behind each add checks the right again.
 */
const ProjectRight = createContext(false);
const DeliverableRight = createContext<number | null>(null);

type AddDeliverable = (deliverable: {
  projectId: number;
  name: string;
  parentId: number | null;
  afterId: number | null;
  start: string;
  end: string;
}) => Promise<ActionResult<{ id: number }>>;

const DeliverableAdd = createContext<AddDeliverable | null>(null);

/** How a picker saves a new deliverable; the app layout hands it in, as it knows every module. */
export function AddDeliverableWith({
  save,
  children,
}: {
  save: AddDeliverable;
  children: React.ReactNode;
}) {
  return <DeliverableAdd value={save}>{children}</DeliverableAdd>;
}

export function useAddDeliverable(): AddDeliverable {
  const save = useContext(DeliverableAdd);
  if (!save) throw new Error("A deliverable picker needs AddDeliverableWith above it.");
  return save;
}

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
