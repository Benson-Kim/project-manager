import { HEARTBEAT_MS, type EditMode, type PresenceUser } from "../schemas/edit-session";

/** How an open editor talks to the server: a heartbeat that answers who else is on the record, and a release. */
export interface EditSessionTransport {
  /** Null when the heartbeat did not get through; the next one tries again. */
  beat: (mode: EditMode) => Promise<PresenceUser[] | null>;
  /** Must work while the page is going away (sendBeacon). */
  release: () => void;
}

/** The page's own events: `pagehide` as it goes (or into the back-forward cache), `pageshow` as it returns. */
export interface PageEvents {
  addEventListener: (type: "pagehide" | "pageshow", listener: (event: Event) => void) => void;
  removeEventListener: (type: "pagehide" | "pageshow", listener: (event: Event) => void) => void;
}

export interface EditSessionOptions {
  transport: EditSessionTransport;
  /** The mode to report at each beat, read when the beat goes. */
  mode: () => EditMode;
  onPresence: (others: PresenceUser[]) => void;
  events: PageEvents;
  intervalMs?: number;
}

export interface EditSessionHandle {
  /** Beats at once, e.g. when the mode changed, without moving the regular beat. */
  beatNow: () => void;
  /** The editor closed: no more beats, the session released, the page's events let go. */
  stop: () => void;
}

/**
 * The timing of one open editor, apart from React so it can be tested with fake timers: a beat
 * at once and every `intervalMs`, a release when the page goes away, a fresh beat when it comes
 * back, and on stop a release and silence. An answer that arrives after stop is dropped.
 */
export function startEditSession({
  transport,
  mode,
  onPresence,
  events,
  intervalMs = HEARTBEAT_MS,
}: EditSessionOptions): EditSessionHandle {
  let stopped = false;
  let away = false;

  const beat = () => {
    if (stopped || away) return;
    void transport
      .beat(mode())
      .then((others) => {
        if (!stopped && others) onPresence(others);
      })
      .catch(() => undefined);
  };

  const timer = setInterval(beat, intervalMs);

  const onHide = () => {
    if (stopped || away) return;
    away = true;
    transport.release();
  };
  const onShow = () => {
    if (stopped || !away) return;
    away = false;
    beat();
  };
  events.addEventListener("pagehide", onHide);
  events.addEventListener("pageshow", onShow);
  beat();

  return {
    beatNow: beat,
    stop: () => {
      if (stopped) return;
      clearInterval(timer);
      events.removeEventListener("pagehide", onHide);
      events.removeEventListener("pageshow", onShow);
      if (!away) transport.release();
      stopped = true;
    },
  };
}

/**
 * Whether the editor is held to viewing: only when the first answer found someone else editing,
 * until they leave or the user chooses to edit anyway. Someone arriving later never takes the
 * editor away from a user already editing.
 */
export type EditDecision = "pending" | "edit" | "advised";

export function nextDecision(current: EditDecision, others: readonly PresenceUser[]): EditDecision {
  const someoneEditing = others.some((other) => other.mode === "edit");
  if (current === "pending") return someoneEditing ? "advised" : "edit";
  if (current === "advised" && !someoneEditing) return "edit";
  return current;
}
