import type { IpcMainInvokeEvent } from "electron";
import { createRefusalLog } from "../src/lib/refusal-log";
import { ADMIN_RECOVERY_CHANNEL } from "./ipc-channels";
import type { Logger } from "./log";
import { mainFrameFromApp } from "./sender-gate";

export interface AdminRecoveryDeps {
  confirm(): Promise<boolean>;
  databaseReady(): Promise<boolean>;
  /** Exit code of the step Windows runs as administrator; rejects when approval is declined. */
  approve(): Promise<number>;
  reset(): Promise<string>;
  show(password: string): Promise<void>;
}

/** Nothing changes until a Windows administrator has approved it. */
export async function recoverAdminPassword(deps: AdminRecoveryDeps): Promise<void> {
  if (!(await deps.confirm())) return;
  if (!(await deps.databaseReady())) return;
  const code = await deps.approve();
  if (code !== 0) throw new Error(`Administrator approval failed (code ${code}).`);
  await deps.show(await deps.reset());
}

interface AdminRecoveryIpcDeps {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<void>,
  ): void;
  serverUrl(): string | undefined;
  recover(): Promise<void>;
  log: Pick<Logger, "warn">;
}

/** The sign-in page may only ask; the account, the approval and the password stay in the host. */
export function registerAdminRecoveryIpc(deps: AdminRecoveryIpcDeps): void {
  const refuse = createRefusalLog((line) => deps.log.warn(line));
  let inFlight: Promise<void> | null = null;
  deps.handle(ADMIN_RECOVERY_CHANNEL, async (event, ...args) => {
    const fromApp = mainFrameFromApp(event, deps.serverUrl());
    if (!fromApp || args.length !== 0) {
      refuse("admin-recovery", fromApp ? "arguments" : "sender");
      throw new Error("Password recovery is only for the app's own pages.");
    }
    inFlight ??= deps.recover().finally(() => {
      inFlight = null;
    });
    return inFlight;
  });
}
