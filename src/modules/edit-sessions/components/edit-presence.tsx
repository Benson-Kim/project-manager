"use client";

import { createContext, useContext } from "react";
import { Button } from "@/components/ui/button";
import { editPresence as editPresenceMessages } from "@/lib/messages/common";
import type { EditSessionEntity } from "../schemas/edit-session";
import { useEditSession, type EditSession } from "./use-edit-session";

const M = editPresenceMessages;

function namesOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return M.and(names.slice(0, -1).join(", "), names[names.length - 1]);
}

/**
 * Who else has the record open, as pills with their names, and the notice that holds this editor
 * to viewing while someone else is editing, with the explicit way past it.
 */
export function EditPresence({ session }: { session: EditSession }) {
  const { others, viewOnly, editAnyway } = session;
  if (others.length === 0 && !viewOnly) return null;
  const editors = others.filter((other) => other.mode === "edit").map((other) => other.name);
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden" data-testid="edit-presence">
      {others.length > 0 ? (
        <ul aria-label={M.label} className="flex flex-wrap items-center gap-1">
          {others.map((other) => {
            const label = other.mode === "edit" ? M.editing(other.name) : M.viewing(other.name);
            return (
              <li
                key={other.userId}
                title={label}
                aria-label={label}
                data-testid="presence-pill"
                data-mode={other.mode}
                className={`inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-xs ${
                  other.mode === "edit"
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-line bg-surface text-ink-muted"
                }`}
              >
                {other.mode === "edit" ? (
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-accent" />
                ) : null}
                {other.name}
              </li>
            );
          })}
        </ul>
      ) : null}
      {viewOnly ? (
        <div
          role="status"
          data-testid="edit-advisory"
          className="flex flex-wrap items-center gap-2 rounded-md border border-accent bg-accent-soft px-3 py-1 text-sm text-ink"
        >
          <span>{M.someoneEditing(namesOf(editors))}</span>
          <Button
            type="button"
            size="compact"
            variant="secondary"
            data-testid="edit-anyway"
            onClick={editAnyway}
          >
            {M.editAnyway}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const ViewOnlyContext = createContext(false);

/**
 * Presence for a page whose editing is spread over several forms (the meeting workspace): one
 * session for the record, its pills above the forms, and the advisory view-only state handed to
 * every form inside through useEditGate.
 */
export function EditSessionScope({
  entity,
  entityId,
  canEdit,
  children,
}: {
  entity: EditSessionEntity;
  entityId: number;
  canEdit: boolean;
  children: React.ReactNode;
}) {
  const session = useEditSession({ entity, entityId, canEdit });
  return (
    <ViewOnlyContext.Provider value={session.viewOnly}>
      <div className="mb-4 empty:hidden">
        <EditPresence session={session} />
      </div>
      {children}
    </ViewOnlyContext.Provider>
  );
}

/** A form's permission to edit, held back while the page is advised to view only. */
export function useEditGate(canEdit: boolean): boolean {
  const viewOnly = useContext(ViewOnlyContext);
  return canEdit && !viewOnly;
}
