import type { IpcMainInvokeEvent } from "electron";
import { LICENCE_APP_CHANNELS } from "../ipc-channels";
import { mainFrameFromApp } from "../sender-gate";
import { badgeText, statusText, type LicenceSummary } from "./licence-text";
import { licenceView, type LicenceSource } from "./view";

export interface LicenceAppIpcDeps {
  handle(channel: string, handler: (event: IpcMainInvokeEvent) => unknown): void;
  serverUrl(): string | undefined;
  /** Null until licensing has started, and in a build that does not check its licence. */
  manager(): LicenceSource | null;
  openWindow(): void;
}

/** Lets the app's own pages show the licence and open its window; keys are only entered there. */
export function registerLicenceAppIpc(deps: LicenceAppIpcDeps): void {
  const on = (channel: string, run: (manager: LicenceSource) => LicenceSummary | null) =>
    deps.handle(channel, (event) => {
      if (!mainFrameFromApp(event, deps.serverUrl())) {
        throw new Error("The licence is only for the app's own pages.");
      }
      const manager = deps.manager();
      return manager ? run(manager) : null;
    });
  on(LICENCE_APP_CHANNELS.summary, (manager) => {
    const view = licenceView(manager);
    return { text: statusText(view), badge: badgeText(view) };
  });
  on(LICENCE_APP_CHANNELS.open, () => {
    deps.openWindow();
    return null;
  });
}
