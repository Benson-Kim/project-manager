import { LICENCE_APP_CHANNELS } from "../ipc-channels";
import type { LicenceStatus } from "./policy";

/** "due" is a reminder waiting for the main window to be opened. */
export type LicencePrompt = "starting" | "due" | "live";

const NEEDS_ACTION: ReadonlySet<LicenceStatus> = new Set(["unlicensed", "expired", "reconnect"]);

export function reminderAfter(
  status: LicenceStatus,
  prompt: LicencePrompt,
  main: { exists: boolean; atWork: boolean },
): { prompt: LicencePrompt; notice: boolean } {
  if (!NEEDS_ACTION.has(status)) {
    if (prompt !== "due") return { prompt, notice: false };
    return { prompt: main.exists ? "live" : "starting", notice: false };
  }
  if (prompt === "live" && main.atWork) return { prompt, notice: true };
  return { prompt: "due", notice: false };
}

interface LicencePage {
  isLoading(): boolean;
  on(event: "did-finish-load", listener: () => void): unknown;
  send(channel: string, feedback: boolean): void;
}

/**
 * Switches the open Licence window between its two forms. It never loads the page again, which
 * would wipe what is half typed, or end a load under way. A loading page is told once it has
 * loaded, and the last choice wins.
 */
export function viewChooser(page: LicencePage): (feedback: boolean) => void {
  let waiting: boolean | null = null;
  const send = (feedback: boolean) => page.send(LICENCE_APP_CHANNELS.view, feedback);
  page.on("did-finish-load", () => {
    if (waiting !== null) send(waiting);
    waiting = null;
  });
  return (feedback) => {
    if (page.isLoading()) waiting = feedback;
    else send(feedback);
  };
}
