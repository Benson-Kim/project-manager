import { formatDateTime } from "@/lib/format";
import { messages } from "@/lib/messages";
import { calendarConnect, calendarSyncFaults } from "@/lib/messages/calendar";
import { CONNECT_OUTCOME_TEXT, type ConnectOutcome } from "../connect-outcome";
import type { ReachableConnection } from "../connection-reach";
import type { SyncResult } from "../sync-connection";
import type { CalendarProvider } from "../two-way/providers";

const M = messages.calendarSync.twoWay;

export type SyncNotice =
  | { tone: "success"; text: string; movedBack: number }
  | { tone: "error"; text: string; movedBack?: number };

const faultText = (fault: keyof typeof calendarSyncFaults, provider: CalendarProvider) => {
  const sentence = calendarSyncFaults[fault];
  return typeof sentence === "string" ? sentence : sentence(M.providers[provider]);
};

/** What the person reads after a sync; "Moved back" counts the to-dos changed on both sides. */
export function syncNotice(result: SyncResult, reconnectText: string): SyncNotice {
  switch (result.state) {
    case "synced":
      return { tone: "success", text: M.synced, movedBack: result.movedBack.length };
    case "partial":
      if (result.left) {
        const text = faultText(result.left.why, result.left.provider);
        return { tone: "error", text, movedBack: result.movedBack.length };
      }
      return { tone: "success", text: M.partial, movedBack: result.movedBack.length };
    case "reconnect":
      return { tone: "error", text: reconnectText };
    case "not-set-up":
      return { tone: "error", text: M.notSetUp };
    case "elsewhere":
      return { tone: "error", text: calendarConnect.setUpElsewhere };
    default:
      return { tone: "error", text: faultText(result.state, result.provider) };
  }
}

export type ConnectionLine = {
  tone: "muted" | "error";
  text: string;
  /** The button beside the line, which has to agree with it. */
  action: "connectAgain" | "syncNow";
};

/** One connection in Settings: when it last synced or what is wrong, and what to press. */
export function connectionLine(
  connection: Pick<
    ReachableConnection,
    "provider" | "status" | "lastErrorKind" | "lastSync" | "reachable"
  >,
  ready: boolean,
): ConnectionLine {
  const lastSync = connection.lastSync ? formatDateTime(connection.lastSync) : null;
  const kind = connection.lastErrorKind;
  const signIn = connection.status === "reconnect" || kind === "signin";
  const action = signIn || !connection.reachable ? "connectAgain" : "syncNow";
  const wrong = (text: string): ConnectionLine => ({ tone: "error", text, action });
  if (!ready) return wrong(M.notSetUp);
  if (!connection.reachable) return wrong(calendarConnect.setUpElsewhere);
  if (signIn) return wrong(M.reconnect);
  if (kind) return wrong(faultText(kind, connection.provider));
  if (connection.status === "error") return wrong(M.failing(lastSync));
  return { tone: "muted", text: lastSync ? M.lastSync(lastSync) : M.neverSynced, action };
}

export type ConnectNotice = { tone: "success" | "error"; text: string };

/** What the person reads when the browser comes back from a Google or Outlook sign-in. */
export function connectNotice(outcome: ConnectOutcome | null): ConnectNotice | null {
  if (!outcome) return null;
  const tone = outcome === "connected" || outcome === "connected-other" ? "success" : "error";
  return { tone, text: CONNECT_OUTCOME_TEXT[outcome] };
}
