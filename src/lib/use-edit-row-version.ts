"use client";

import { useState } from "react";
import { editRowVer, followStored, sameBy } from "./edit-row-version";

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

/** `followStored` for a field that stays mounted after it saves. */
export function useFollowedRowVer<V, F>(rowVer: V, stored: F, typed: F): V {
  const [started, setStarted] = useState(() => ({ rowVer, value: stored }));
  const next = followStored(started, { rowVer, value: stored }, typed);
  const moved =
    next.rowVer !== started.rowVer || !sameBy((value: F) => value)(next.value, started.value);
  if (moved) setStarted(next);
  return next.rowVer;
}
