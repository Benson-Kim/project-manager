import { onThisWindowSaved } from "@/lib/cross-window";

/** Runs `run` once, `waitMs` after the last of a burst of calls. */
export function debounced(run: () => void, waitMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule: () => {
      clearTimeout(timer);
      timer = setTimeout(run, waitMs);
    },
    cancel: () => clearTimeout(timer),
  };
}

/**
 * Reloads the menu after this window's own saves. An autosave repeats while someone types, so it
 * counts only while the open page still shows as empty.
 */
export function watchOwnSaves({
  projectId,
  openShowsEmpty,
  reload,
}: {
  projectId: number;
  openShowsEmpty: () => boolean;
  reload: () => void;
}): () => void {
  return onThisWindowSaved((event) => {
    if (event.projectId !== null && event.projectId !== projectId) return;
    if (event.source === "autosave" && !openShowsEmpty()) return;
    reload();
  });
}
