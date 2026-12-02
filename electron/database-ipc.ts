import type { IpcMainInvokeEvent } from "electron";
import { DATABASE_READY_CHANNEL } from "./ipc-channels";
import type { Logger } from "./log";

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
  const cooldownMs = deps.cooldownMs ?? DATABASE_READY_COOLDOWN_MS;
  const now = deps.now ?? Date.now;
  let inFlight: Promise<boolean> | null = null;
  let lastCompletedAt = -Infinity;

  deps.handle(DATABASE_READY_CHANNEL, async (event, ...args) => {
    const frame = event.senderFrame;
    const serverUrl = deps.serverUrl();
    let allowed = false;
    try {
      if (serverUrl && frame && frame === event.sender.mainFrame) {
        allowed = new URL(frame.url).origin === new URL(serverUrl).origin;
      }
    } catch {
      allowed = false;
    }
    if (!allowed || args.length !== 0) {
      throw new Error("Database recovery is only for the app's own pages.");
    }
    if (inFlight) return inFlight;
    if (now() - lastCompletedAt < cooldownMs) {
      deps.log?.warn("[database] readiness request refused (cooldown)");
      return false;
    }
    inFlight = Promise.resolve(deps.ensureReady()).finally(() => {
      lastCompletedAt = now();
      inFlight = null;
    });
    return inFlight;
  });
}
