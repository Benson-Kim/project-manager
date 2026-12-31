type Versioned = { RowVer: unknown } | { rowVer: unknown };

type VersionOf<T> = T extends { RowVer: infer V } ? V : T extends { rowVer: infer V } ? V : never;

/**
 * The row version an edit saves with. A change elsewhere that left the fields
 * being edited as they were (a reorder renumbers the siblings) moves to the
 * newer version; any other change keeps the one the edit started from, so the
 * save is a CONFLICT instead of overwriting it.
 */
export function editRowVer<T extends Versioned>(
  started: T,
  current: T | undefined,
  same: (a: T, b: T) => boolean,
): VersionOf<T> {
  const row: Versioned = current && same(started, current) ? current : started;
  return ("RowVer" in row ? row.RowVer : row.rowVer) as VersionOf<T>;
}

/** Two rows are the same edit when the fields the form holds are. */
export function sameBy<T>(fieldsOf: (row: T) => unknown) {
  return (a: T, b: T) => JSON.stringify(fieldsOf(a)) === JSON.stringify(fieldsOf(b));
}

/** What a field's edit started from: the stored value and the version it was stored under. */
export interface Followed<V, F> {
  rowVer: V;
  value: F;
}

/**
 * For a field that stays open after its own save. The start moves to what is stored while nothing
 * typed would be written over someone else's: the field is as it started, or says what is stored,
 * or the stored value did not change.
 */
export function followStored<V, F>(
  started: Followed<V, F>,
  stored: Followed<V, F>,
  typed: F,
): Followed<V, F> {
  const same = sameBy((value: F) => value);
  return same(typed, started.value) ||
    same(typed, stored.value) ||
    same(stored.value, started.value)
    ? stored
    : started;
}

/** A field's own save, not yet adopted, is where its next edit starts. */
export function adoptSaved<V, F>(
  started: Followed<V, F>,
  saved: Followed<V, F> | null,
  adopted: Followed<V, F> | null,
): Followed<V, F> {
  return saved && saved !== adopted ? saved : started;
}

/**
 * Whether a form's fields may take what is now stored: they are as they were last filled, or
 * already say the same.
 */
export function mayRefill<F>(filled: F, stored: F, typed: F): boolean {
  const same = sameBy((value: F) => value);
  return same(typed, filled) || same(typed, stored);
}

export const sameText = sameBy((edit: Followed<unknown, string | null>) => edit.value?.trim());

/**
 * For a whole document saved over and over from one page. The held version moves to a newer served
 * one only while that shows what is held, or what the reader now has on screen.
 */
export function followServed<F>(
  held: Followed<number, F>,
  served: Followed<number, F>,
  shown?: F,
): Followed<number, F> {
  const newer = served.rowVer > held.rowVer;
  return newer && (served.value === held.value || served.value === shown) ? served : held;
}
