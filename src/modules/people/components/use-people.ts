"use client";

import { useEffect, useState } from "react";
import { listPeopleAction } from "../actions";
import type { Person } from "../schemas/person";

let inFlight: Promise<Person[] | null> | null = null;

/** One read for every picker that mounts together, so a form with two of them asks once. */
function readDirectory(): Promise<Person[] | null> {
  inFlight ??= listPeopleAction({ includeInactive: true })
    .then((result) => (result.ok ? result.data : null))
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The directory for a picker: null until it has loaded, or when it could not be read. */
export function usePeople(given?: readonly Person[]): {
  people: readonly Person[] | null;
  failed: boolean;
} {
  const [read, setRead] = useState<readonly Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (given) return;
    let live = true;
    void readDirectory().then((people) => {
      if (!live) return;
      if (people) setRead(people);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [given]);
  return { people: given ?? read, failed };
}
