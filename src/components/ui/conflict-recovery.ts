import type { ActionResult } from "@/lib/action";
import { sanitizeFileName } from "@/lib/file-names";
import { errors as errorsMessages } from "@/lib/messages/common";

/**
 * What a user can do when someone else saved first: keep what they typed as a file, save it as a
 * new record where the record has a create path, or let it go and load the newer version. Pure
 * helpers here; ConflictDialog renders them. Nothing the user typed is dropped without a choice.
 */

/** What was typed or drawn, as a file the browser can hand over. */
export interface UnsavedCopy {
  fileName: string;
  type: string;
  content: string;
}

export interface ConflictRecovery {
  /** What the user has now, read when they ask for it. */
  unsavedCopy: () => UnsavedCopy;
  /**
   * Saves what the user has as a new record. Left out where nothing can be created.
   * `report` says in the dialog what a long save is waiting for.
   */
  saveAsNew?: (report: (progress: string) => void) => Promise<SaveAsNewOutcome>;
  /** Drops what the user has and loads the newer version; a full reload when left out. */
  discard?: () => void;
}

/** Saved, or the reason it was not, shown in the dialog so the user can choose again. */
export type SaveAsNewOutcome = { ok: true } | { ok: false; message: string };

/**
 * Runs a save as a new copy and always answers: a save that throws (a dropped connection, a
 * server error) is refused with the general message, so the dialog never sits silent.
 */
export async function trySaveAsNew(
  save: NonNullable<ConflictRecovery["saveAsNew"]>,
  report: (progress: string) => void = () => {},
): Promise<SaveAsNewOutcome> {
  try {
    return await save(report);
  } catch {
    return { ok: false, message: errorsMessages.INTERNAL };
  }
}

/** The steps of a copy that is created empty and then filled with what the user has. */
export interface TwoStepCopy<T> {
  create: () => Promise<ActionResult<T>>;
  fill: (created: T) => Promise<ActionResult<unknown>>;
}

/**
 * Saves a copy in two steps. A copy created but not filled (the drawing was too large, the
 * connection dropped) is kept in `unfilled` and filled on the next try, so a retry never trips over
 * the name it took. A copy that is gone or was changed meanwhile is let go, and the next try
 * starts over.
 */
export async function saveTwoStepCopy<T>(
  unfilled: { current: T | null },
  steps: TwoStepCopy<T>,
): Promise<{ ok: true; created: T } | { ok: false; message: string }> {
  if (unfilled.current === null) {
    const created = await steps.create();
    if (!created.ok) return { ok: false, message: created.error.message };
    unfilled.current = created.data;
  }
  const copy = unfilled.current;
  const filled = await steps.fill(copy);
  if (!filled.ok) {
    if (filled.error.code === "NOT_FOUND" || filled.error.code === "CONFLICT") {
      unfilled.current = null;
    }
    return { ok: false, message: filled.error.message };
  }
  unfilled.current = null;
  return { ok: true, created: copy };
}

export type ConflictChoice = "download" | "saveAsNew" | "discard";

/** The choices on offer, in the order they are shown: "Save as new copy" only with a create path. */
export function conflictChoices(recovery: Pick<ConflictRecovery, "saveAsNew">): ConflictChoice[] {
  return recovery.saveAsNew ? ["download", "saveAsNew", "discard"] : ["download", "discard"];
}

/** A file name Windows accepts, ending in the given extension. */
export function copyFileName(name: string, extension: string): string {
  return `${sanitizeFileName(name) ?? "unsaved"}.${extension}`;
}

export interface TypedValue {
  label: string;
  value: string;
}

/** One block per field: its label on a line, then exactly what was typed. */
export function unsavedText(values: readonly TypedValue[]): string {
  return values.map(({ label, value }) => `${label}\n${value}`).join("\n\n") + "\n";
}

/**
 * The form's own values as typed, each under the label the form shows for it, without the hidden
 * bookkeeping (ids, versions, flags) and without files. The field name stands in for a label the
 * form does not show.
 */
export function formValues(form: HTMLFormElement): TypedValue[] {
  const values: TypedValue[] = [];
  for (const [name, value] of new FormData(form)) {
    if (typeof value !== "string") continue;
    const control = form.elements.namedItem(name);
    const element = control instanceof RadioNodeList ? control[0] : control;
    const label = labelOf(element);
    if (element instanceof HTMLInputElement && element.type === "hidden" && label === null) {
      continue;
    }
    values.push({ label: label ?? name, value });
  }
  return values;
}

/** The label the form shows for a control: its field's label, else one tied to it. */
function labelOf(element: Element | null | undefined): string | null {
  if (!(element instanceof HTMLElement)) return null;
  const field = element.closest("[data-field]")?.querySelector("label")?.textContent;
  const own =
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
      ? element.labels?.[0]?.textContent
      : null;
  const text = (field ?? own ?? "").trim();
  return text === "" ? null : text;
}

/** The form's data as a new record would take it: the record's id and version left out. */
export function withoutIdentity(data: FormData, identity: readonly string[]): FormData {
  const copy = new FormData();
  for (const [name, value] of data) if (!identity.includes(name)) copy.append(name, value);
  return copy;
}

export function downloadCopy(copy: UnsavedCopy): void {
  const url = URL.createObjectURL(new Blob([copy.content], { type: copy.type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = copy.fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
