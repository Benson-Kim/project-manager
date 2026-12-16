"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useListUrlState } from "@/components/ui/data-view/use-list-url-state";
import { people as peopleMessages } from "@/lib/messages/projects";
import type { Person } from "../schemas/person";
import { MergePersonDialog } from "./merge-person-dialog";
import { OffboardWizard } from "./offboard-wizard";
import { PersonFormDialog } from "./person-form-dialog";

const P = peopleMessages;

type Open =
  | { kind: "add" }
  | { kind: "edit"; person: Person }
  | { kind: "merge"; person: Person }
  | { kind: "offboard"; person: Person };

/**
 * The directory as cards: who each person is, whether they can sign in, and what may be done with
 * them. Adding is for administrators and project managers; changing anyone but yourself, merging
 * and offboarding are for administrators. The procs hold every one of these rules again.
 */
export function PeopleDirectory({
  people,
  actorUserId,
  isAdmin,
  canAdd,
  showingLeft,
}: {
  people: readonly Person[];
  actorUserId: number;
  isAdmin: boolean;
  canAdd: boolean;
  showingLeft: boolean;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const { update } = useListUrlState();
  const close = () => setOpen(null);

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            checked={showingLeft}
            data-testid="people-show-left"
            onChange={(event) => update({ left: event.target.checked ? "1" : null })}
          />
          {P.showLeft}
        </label>
        {canAdd ? (
          <Button type="button" data-testid="person-add" onClick={() => setOpen({ kind: "add" })}>
            {P.add}
          </Button>
        ) : null}
      </div>

      {people.length === 0 ? (
        <p className="text-sm text-ink-muted" data-testid="people-empty">
          {P.empty}
        </p>
      ) : (
        <ul
          className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
          data-testid="people-list"
        >
          {people.map((person) => {
            const isSelf = person.userId === actorUserId;
            return (
              <li
                key={person.personId}
                data-testid="person-card"
                className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="min-w-0 truncate text-base font-semibold text-ink">
                    {person.displayName}
                    {isSelf ? (
                      <span className="ml-2 text-sm font-normal text-ink-muted">({P.you})</span>
                    ) : null}
                  </h2>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {person.isActive ? null : <Badge value={P.left} />}
                    {person.isExternal ? <Badge value={P.external} /> : null}
                  </div>
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                  {person.roleTitle ? (
                    <>
                      <dt className="text-ink-muted">{P.roleTitle}</dt>
                      <dd className="truncate text-ink">{person.roleTitle}</dd>
                    </>
                  ) : null}
                  {person.department ? (
                    <>
                      <dt className="text-ink-muted">{P.department}</dt>
                      <dd className="truncate text-ink">{person.department}</dd>
                    </>
                  ) : null}
                  {person.email ? (
                    <>
                      <dt className="text-ink-muted">{P.email}</dt>
                      <dd className="truncate text-ink">{person.email}</dd>
                    </>
                  ) : null}
                  <dt className="text-ink-muted">{P.weeklyHours}</dt>
                  <dd className="text-ink tabular-nums">{person.defaultWeeklyHours}</dd>
                  <dt className="sr-only">{P.canSignIn}</dt>
                  <dd className="col-span-2 text-xs text-ink-muted">
                    {person.userId === null ? P.noSignIn : P.canSignIn}
                  </dd>
                </dl>
                {isAdmin || isSelf ? (
                  <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      data-testid="person-edit"
                      onClick={() => setOpen({ kind: "edit", person })}
                    >
                      {P.edit}
                    </Button>
                    {isAdmin && person.isActive ? (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          data-testid="person-merge"
                          onClick={() => setOpen({ kind: "merge", person })}
                        >
                          {P.merge}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="compact"
                          data-testid="person-offboard"
                          onClick={() => setOpen({ kind: "offboard", person })}
                        >
                          {P.offboard}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {open?.kind === "add" ? (
        <PersonFormDialog person={null} canEditAll canSetRate={isAdmin} onClose={close} />
      ) : null}
      {open?.kind === "edit" ? (
        <PersonFormDialog
          person={open.person}
          canEditAll={isAdmin}
          canSetRate={isAdmin}
          onClose={close}
        />
      ) : null}
      {open?.kind === "merge" ? (
        <MergePersonDialog source={open.person} people={people} onClose={close} />
      ) : null}
      {open?.kind === "offboard" ? (
        <OffboardWizard person={open.person} people={people} onClose={close} />
      ) : null}
    </>
  );
}
