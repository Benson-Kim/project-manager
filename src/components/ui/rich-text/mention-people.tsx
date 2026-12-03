"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { MentionPerson } from "./mention-extensions";

const MentionPeopleContext = createContext<readonly MentionPerson[]>([]);

export function useMentionPeople(): readonly MentionPerson[] {
  return useContext(MentionPeopleContext);
}

/**
 * Who `@` may name on this page. A page reads its own people once — the
 * project's stakeholders and, in a meeting, its guests — and every rich-text
 * box inside offers exactly those, so no box can name somebody the page has
 * no business naming.
 */
export function MentionPeopleScope({
  people,
  children,
}: {
  people: readonly MentionPerson[];
  children: ReactNode;
}) {
  const value = useMemo(() => people, [people]);
  return <MentionPeopleContext.Provider value={value}>{children}</MentionPeopleContext.Provider>;
}
