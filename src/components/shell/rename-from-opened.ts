import type { WithRowVer } from "./use-drawing-save";
import type { ActionResult } from "@/lib/action";

/**
 * Renames a drawing under the editor's latest version while the name is the one the dialog opened on, so the
 * drawing's own saves raise no conflict. Once someone else renamed it, the opened version is sent so
 * the server refuses it, outside `withRowVer` so that refusal does not stop the drawing's saves.
 */
export function renameFromOpened<T>(
  opened: { name: string; rowVer: number },
  currentName: string,
  withRowVer: WithRowVer,
  send: (rowVer: number) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  return currentName === opened.name ? withRowVer<T>(send) : send(opened.rowVer);
}
