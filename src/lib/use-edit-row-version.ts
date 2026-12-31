"use client";

import { useState } from "react";
import { adoptSaved, editRowVer, followStored, sameBy, type Followed } from "./edit-row-version";

/**
 * `editRowVer` for a form that is mounted when editing begins: pass the live
 * version and the live values of the fields the form holds.
 */
export function useEditRowVer<V>(rowVer: V, fields: unknown): V {
  const [started] = useState(() => ({ rowVer, fields }));
  return editRowVer(
    started,
    { rowVer, fields },
    sameBy((row) => row.fields),
  );
}

/**
 * `followStored` for a field that stays mounted after it saves. `saved` is what its last save
 * wrote, held in state by the caller.
 */
export function useFollowedRowVer<V, F>(
  rowVer: V,
  stored: F,
  typed: F,
  saved: Followed<V, F> | null = null,
): V {
  const [started, setStarted] = useState(() => ({ rowVer, value: stored }));
  const [adopted, setAdopted] = useState(saved);
  const next = followStored(adoptSaved(started, saved, adopted), { rowVer, value: stored }, typed);
  const moved =
    next.rowVer !== started.rowVer || !sameBy((value: F) => value)(next.value, started.value);
  if (saved !== adopted) setAdopted(saved);
  if (moved) setStarted(next);
  return next.rowVer;
}
