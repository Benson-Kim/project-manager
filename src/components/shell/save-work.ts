interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}

/** Ctrl+S (Cmd+S on a Mac) saves the work on the page. */
export function isSaveShortcut(event: KeyLike): boolean {
  if (event.defaultPrevented || event.altKey || event.shiftKey) return false;
  return (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
}

export const DIALOG = '[role="dialog"], [role="alertdialog"], dialog[open]';

/** Work lives in the page's main area or an open dialog, never in the app's own menus (Sign out), and a search is not work. */
export function isWorkForm(form: Pick<Element, "closest" | "matches">): boolean {
  return form.closest(`main, ${DIALOG}`) !== null && !form.matches('[role="search"]');
}

/** Where the user is working: the form around them, the open dialogs (top last), and the page's own forms. */
export interface SaveCandidates<F> {
  around: F | null;
  dialogs: F[][];
  page: F[];
}

/** Saves work that is not a form, such as a notebook page or a drawing, and says how it went. */
export type SaveWork = () => void;

const registered: SaveWork[] = [];

/**
 * Lets work that is not a form take Ctrl+S and the desktop app's Save while it is open, so the
 * shortcut has one owner. The latest registration wins. Returns the call that takes it back.
 */
export function registerSaveWork(save: SaveWork): () => void {
  registered.push(save);
  return () => {
    const at = registered.lastIndexOf(save);
    if (at >= 0) registered.splice(at, 1);
  };
}

export function registeredSaveWork(): SaveWork | null {
  return registered.at(-1) ?? null;
}

export type SaveTarget<F> = { form: F } | { work: SaveWork } | null;

/**
 * What a save is meant for: the form the user is in, else the top dialog's only form, else the
 * registered work, else the page's only form. Null when it is not clear which, or a dialog without
 * a form covers the page.
 */
export function saveTarget<F>(c: SaveCandidates<F>, work: SaveWork | null): SaveTarget<F> {
  if (c.around) return { form: c.around };
  const top = c.dialogs.at(-1);
  if (top) return top.length === 1 ? { form: top[0] } : null;
  if (work) return { work };
  return c.page.length === 1 ? { form: c.page[0] } : null;
}

export function formToSave<F>(c: SaveCandidates<F>): F | null {
  const target = saveTarget(c, null);
  return target && "form" in target ? target.form : null;
}
