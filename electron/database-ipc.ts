import type { IpcMainInvokeEvent } from "electron";
import { createRefusalLog } from "../src/lib/refusal-log";
import { DATABASE_READY_CHANNEL } from "./ipc-channels";
import type { Logger } from "./log";
import { mainFrameFromApp } from "./sender-gate";

export const DATABASE_READY_COOLDOWN_MS = 5_000;

interface DatabaseIpcDeps {
  handle(
    channel: string,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<boolean>,
  ): void;
  serverUrl(): string | undefined;
  ensureReady(): Promise<boolean>;
  cooldownMs?: number;
  now?: () => number;
  log?: Pick<Logger, "warn">;
}

/** The renderer may request readiness; only the host chooses the target and commands. */
export function registerDatabaseIpc(deps: DatabaseIpcDeps): void {
  const refuse = createRefusalLog((line) => deps.log?.warn(line));
  const cooldownMs = deps.cooldownMs ?? DATABASE_READY_COOLDOWN_MS;
  const now = deps.now ?? Date.now;
  let inFlight: Promise<boolean> | null = null;
  let lastCompletedAt = -Infinity;
  let lastOutcome: boolean | null = null;

  deps.handle(DATABASE_READY_CHANNEL, async (event, ...args) => {
    const fromApp = mainFrameFromApp(event, deps.serverUrl());
    if (!fromApp || args.length !== 0) {
      refuse("database", fromApp ? "arguments" : "sender");
      throw new Error("Database recovery is only for the app's own pages.");
    }
    if (inFlight) return inFlight;
    if (now() - lastCompletedAt < cooldownMs) {
      if (lastOutcome === true) return true;
      refuse("database", "cooldown");
      return false;
    }
    inFlight = Promise.resolve(deps.ensureReady())
      .then(
        (ready) => {
          lastOutcome = ready;
          return ready;
        },
        (err) => {
          lastOutcome = false;
          throw err;
        },
      )
      .finally(() => {
        lastCompletedAt = now();
        inFlight = null;
      });
    return inFlight;
  });
}
