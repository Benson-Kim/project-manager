import type { IpcMainInvokeEvent } from "electron";
import { LICENCE_APP_CHANNELS } from "../ipc-channels";
import { mainFrameFromApp } from "../sender-gate";
import {
  problemSummary,
  summaryOf,
  type LicenceProblem,
  type LicenceSummary,
} from "./licence-text";
import { licenceView, type LicenceSource } from "./view";

export interface LicenceAppIpcDeps {
  handle(channel: string, handler: (event: IpcMainInvokeEvent) => unknown): void;
  serverUrl(): string | undefined;
  /** Null until licensing has started, and in a build that does not check its licence. */
  manager(): LicenceSource | null;
  /** Why there is no manager in a build that does check its licence. */
  problem(): LicenceProblem | null;
  appVersion(): string;
  openWindow(): void;
}

/** Lets the app's own pages show the licence and open its window; keys are only entered there. */
export function registerLicenceAppIpc(deps: LicenceAppIpcDeps): void {
  const on = (channel: string, run: () => LicenceSummary | null) =>
    deps.handle(channel, (event) => {
      if (!mainFrameFromApp(event, deps.serverUrl())) {
        throw new Error("The licence is only for the app's own pages.");
      }
      return run();
    });
  on(LICENCE_APP_CHANNELS.summary, () => {
    const manager = deps.manager();
    if (manager) return summaryOf(licenceView(manager), deps.appVersion());
    const problem = deps.problem();
    return problem ? problemSummary(problem, deps.appVersion()) : null;
  });
  on(LICENCE_APP_CHANNELS.open, () => {
    if (deps.manager() || deps.problem()) deps.openWindow();
    return null;
  });
}
