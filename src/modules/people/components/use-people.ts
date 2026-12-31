"use client";

import { useEffect, useState } from "react";
import { listPersonChoicesAction } from "../actions";
import type { PersonOption } from "../schemas/person-ref";

let inFlight: Promise<PersonOption[] | null> | null = null;

/** One read for every picker that mounts together, so a form with two of them asks once. */
function readDirectory(): Promise<PersonOption[] | null> {
  inFlight ??= listPersonChoicesAction({})
    .then((result) => (result.ok ? result.data : null))
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The directory for a picker: null until it has loaded, or when it could not be read. */
export function usePeople(
  given?: readonly PersonOption[],
  wanted = true,
): {
  people: readonly PersonOption[] | null;
  failed: boolean;
} {
  const [read, setRead] = useState<readonly PersonOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (given || !wanted) return;
    let live = true;
    void readDirectory().then((people) => {
      if (!live) return;
      if (people) setRead(people);
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [given, wanted]);
  return { people: given ?? read, failed };
}
