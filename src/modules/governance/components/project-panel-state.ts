/**
 * Whether the dashboard's project panel plays and whether it is hidden, kept per browser. Hidden
 * is also set on html[data-project-panel] before first paint (the `panel-off:` variant), so a
 * hidden panel never flashes open.
 */
export interface PanelChoice {
  play: boolean;
  hidden: boolean;
}

const KEY = "pm.projectPanel";
const ATTRIBUTE = "data-project-panel";
const DEFAULT: PanelChoice = { play: false, hidden: false };

export function panelChoiceOf(stored: string | null | undefined): PanelChoice {
  try {
    const value = JSON.parse(stored ?? "") as Partial<PanelChoice> | null;
    return { play: value?.play === true, hidden: value?.hidden === true };
  } catch {
    return DEFAULT;
  }
}

/** Pre-paint script source, run with the theme script (see theme-script.tsx). */
export const projectPanelInitScript = `(function(){try{var c=JSON.parse(localStorage.getItem("${KEY}"));if(c&&c.hidden===true)document.documentElement.setAttribute("${ATTRIBUTE}","hidden");}catch(e){}})();`;

export function applyPanelHidden(hidden: boolean) {
  if (hidden) document.documentElement.setAttribute(ATTRIBUTE, "hidden");
  else document.documentElement.removeAttribute(ATTRIBUTE);
}

let choice: PanelChoice | null = null;
let listeners: Array<() => void> = [];

export function panelChoice(): PanelChoice {
  if (choice) return choice;
  try {
    choice = panelChoiceOf(window.localStorage.getItem(KEY));
  } catch {
    choice = DEFAULT;
  }
  return choice;
}

export function savePanelChoice(change: Partial<PanelChoice>) {
  choice = { ...panelChoice(), ...change };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(choice));
  } catch {
    // Storage blocked (private window, policy): the choice lasts until reload.
  }
  for (const listener of listeners) listener();
}

export function subscribePanelChoice(listener: () => void): () => void {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}
