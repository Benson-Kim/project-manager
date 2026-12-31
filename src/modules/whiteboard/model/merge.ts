import type { BoardScene } from "./scene";

type Element = Readonly<Record<string, unknown>>;

const idOf = (element: Element) => String(element.id);
const versionOf = (element: Element) => Number(element.version) || 0;
const stampOf = (element: Element) => `${versionOf(element)}:${String(element.versionNonce)}`;
const orderOf = (element: Element) => (typeof element.index === "string" ? element.index : null);

const byId = (elements: readonly Element[]) =>
  new Map(elements.map((element) => [idOf(element), element]));

/** Elements in drawing order; left as they are if any has no place in it yet. */
function inDrawingOrder<T extends Element>(elements: T[], tie: (a: T, b: T) => number): T[] {
  if (!elements.every((element) => orderOf(element) !== null)) return elements;
  return elements.sort((a, b) => {
    const [left, right] = [orderOf(a)!, orderOf(b)!];
    return left < right ? -1 : left > right ? 1 : tie(a, b);
  });
}

/**
 * The merged elements as the editor takes them: its own object wherever the merge kept that version,
 * as it sets a new picture's size on that object once decoded; a copy otherwise, as it changes its
 * elements in place.
 */
export function forEditor<T extends Element>(merged: readonly Element[], live: readonly T[]): T[] {
  const held = new Map(live.map((element) => [idOf(element), element]));
  return merged.map((element) => {
    const own = held.get(idOf(element));
    return own && stampOf(own) === stampOf(element) ? own : ({ ...element } as T);
  });
}

/**
 * The merged drawing with what only this screen holds, each in its old place in the drawing order.
 * The same objects, as the editor goes on filling in a picture it is still storing. Where two share a
 * place, the one held here stays underneath.
 */
export function withLocalOnly<T extends Element>(
  merged: readonly T[],
  localOnly: readonly T[],
): T[] {
  return inDrawingOrder([...localOnly, ...merged], () => 0);
}

/**
 * Puts another screen's drawing together with this one, element by element, from the last drawing
 * both had. Each side keeps what it added, changed and deleted. Where both changed one element the
 * later version of it wins, and a change wins over a deletion, so nothing anyone drew is lost.
 * `busy` are the elements being drawn or typed in here at this moment: they stay as they are.
 */
export function mergeScenes(
  base: BoardScene,
  local: BoardScene,
  remote: BoardScene,
  busy: ReadonlySet<string> = new Set(),
): BoardScene {
  const was = byId(base.elements);
  const here = byId(local.elements);
  const there = byId(remote.elements);

  const keep = (id: string): Element | null => {
    const mine = here.get(id);
    const theirs = there.get(id);
    const before = was.get(id);
    if (mine && busy.has(id)) return mine;
    if (mine && theirs) {
      if (versionOf(mine) !== versionOf(theirs)) {
        return versionOf(mine) > versionOf(theirs) ? mine : theirs;
      }
      // The same count of changes on both: both screens must settle on the same one.
      return Number(mine.versionNonce) < Number(theirs.versionNonce) ? mine : theirs;
    }
    const only = mine ?? theirs;
    if (!only) return null;
    // Missing from one side: deleted there, unless it is new or was changed since on this one.
    return before && stampOf(before) === stampOf(only) ? null : only;
  };

  const elements: Element[] = [];
  for (const id of new Set([...there.keys(), ...here.keys()])) {
    const kept = keep(id);
    if (kept) elements.push(kept);
  }
  inDrawingOrder(elements, (a, b) => (idOf(a) < idOf(b) ? -1 : 1));

  const changedHere = JSON.stringify(local.appState) !== JSON.stringify(base.appState);
  return { ...remote, elements, appState: changedHere ? local.appState : remote.appState };
}
