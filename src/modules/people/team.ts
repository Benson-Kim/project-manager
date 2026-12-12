import type { Person } from "./schemas/person";

export interface TeamSeat {
  userId: number | null;
  personId?: number | null;
}

/**
 * The people a manager may record leave for: the active people on the team, found by their person
 * link or their sign-in account, never by name, and never the manager themselves, whose own days
 * are recorded as their own. With no team given, an administrator's whole directory.
 */
export function leaveTargets(
  people: readonly Person[],
  team: readonly TeamSeat[] | null,
  actorUserId: number,
): { personId: number; name: string }[] {
  const personIds = new Set(team?.flatMap((seat) => (seat.personId ? [seat.personId] : [])));
  const userIds = new Set(team?.flatMap((seat) => (seat.userId ? [seat.userId] : [])));
  return people
    .filter(
      (person) =>
        person.isActive &&
        person.userId !== actorUserId &&
        (team === null ||
          personIds.has(person.personId) ||
          (person.userId !== null && userIds.has(person.userId))),
    )
    .map((person) => ({ personId: person.personId, name: person.displayName }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.personId - b.personId);
}
