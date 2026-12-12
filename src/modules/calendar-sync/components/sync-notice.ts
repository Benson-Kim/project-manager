import { messages } from "@/lib/messages";
import type { ConnectOutcome } from "../connect-outcome";
import type { SyncResult } from "../sync-connection";

const M = messages.calendarSync.twoWay;

export type SyncNotice =
  { tone: "success"; text: string; movedBack: number } | { tone: "error"; text: string };

/** What the person reads after a sync; "Moved back" counts the to-dos changed on both sides. */
export function syncNotice(result: SyncResult, reconnectText: string): SyncNotice {
  switch (result.state) {
    case "synced":
      return { tone: "success", text: M.synced, movedBack: result.movedBack.length };
    case "partial":
      return { tone: "success", text: M.partial, movedBack: result.movedBack.length };
    case "reconnect":
      return { tone: "error", text: reconnectText };
    case "not-set-up":
      return { tone: "error", text: M.notSetUp };
    case "elsewhere":
      return { tone: "error", text: M.elsewhere };
  }
}

export type ConnectNotice = { tone: "success" | "error"; text: string };

const CONNECT_NOTICES: Record<ConnectOutcome, ConnectNotice> = {
  connected: { tone: "success", text: M.connected },
  refused: { tone: "error", text: M.connectRefused },
  expired: { tone: "error", text: M.connectExpired },
  unavailable: { tone: "error", text: M.connectUnavailable },
  "not-set-up": { tone: "error", text: M.notSetUp },
};

/** What the person reads when the browser comes back from a Google or Outlook sign-in. */
export function connectNotice(outcome: ConnectOutcome | null): ConnectNotice | null {
  return outcome ? CONNECT_NOTICES[outcome] : null;
}
