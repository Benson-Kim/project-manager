import { LICENCE_CHANNELS } from "../ipc-channels";
import type { ConsentChoice } from "./consent";
import type { InternetNotice } from "./internet-notice";
import type { LicenceProblem, LicenceProblemView } from "./licence-text";
import type { LicenceManager, LicenceReply } from "./manager";
import type { LicenceStatus } from "./policy";
import { licenceView } from "./view";

type Handler = (event: { sender: unknown }, input?: unknown) => Promise<unknown>;

export interface LicenceIpcDeps {
  handle(channel: string, handler: Handler): void;
  manager: Pick<
    LicenceManager,
    | "status"
    | "licence"
    | "now"
    | "requestTrial"
    | "verifyTrial"
    | "redeem"
    | "checkIn"
    | "sendFeedback"
    | "setConsent"
    | "allowance"
    | "reference"
  >;
  isLicenceWindow(sender: unknown): boolean;
  notice: InternetNotice;
  appVersion: string;
  logError(message: string, error: unknown): void;
  /** Told the new status once a licence is installed, or Try again finds it active. */
  onChanged(status: LicenceStatus): void;
  /** Told when Try again leaves the app without a working licence: to show it, not to remind. */
  onRechecked(status: LicenceStatus): void;
  /** Opens the buy page in the browser; left out when this build has no licence service. */
  openBuyPage?: () => Promise<void>;
  /** Minimum interval between mutating/network IPC requests per channel (default 1000ms). */
  cooldownMs?: number;
  now?: () => number;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const TRIAL_CODE = /^\d{6}$/;
const REDEEM_CODE = /^[A-Za-z0-9_-]{22}$/;

function field(input: unknown, name: string): unknown {
  return typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[name]
    : undefined;
}

function text(value: unknown, max: number, min = 0): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function matching(value: unknown, pattern: RegExp, max = 254): string | null {
  const trimmed = text(value, max, 1);
  return trimmed !== null && pattern.test(trimmed) ? trimmed : null;
}

function consentChoice(input: unknown): ConsentChoice | null {
  const kind = field(input, "kind");
  const granted = field(input, "granted");
  const quote = text(field(input, "quote") ?? "", 2000);
  const name = field(input, "displayName") ?? null;
  const displayName = name === null ? null : text(name, 120, 1);
  if (kind !== "testimonial" && kind !== "name") return null;
  if (typeof granted !== "boolean" || quote === null || (name !== null && displayName === null))
    return null;
  return { kind, granted, quote, displayName };
}

const DEFAULT_LICENCE_IPC_COOLDOWN_MS = 1_000;

/** Lets the Licence window say why licensing did not start; there is nothing to enter then. */
export function registerLicenceProblemIpc(
  deps: Pick<LicenceIpcDeps, "handle" | "isLicenceWindow" | "appVersion"> & {
    problem: LicenceProblem;
  },
): void {
  deps.handle(LICENCE_CHANNELS.state, async (event) => {
    if (!deps.isLicenceWindow(event.sender)) return { ok: false, reason: "forbidden" };
    const view: LicenceProblemView = { ok: true, problem: deps.problem, version: deps.appVersion };
    return view;
  });
}

/** Serves the licence and feedback windows; every input is checked here before it reaches the manager. */
export function registerLicenceIpc(deps: LicenceIpcDeps): void {
  const { manager } = deps;
  const cooldownMs = deps.cooldownMs ?? DEFAULT_LICENCE_IPC_COOLDOWN_MS;
  const now = deps.now ?? Date.now;
  const lastCalledAt = new Map<string, number>();
  let mutationChain: Promise<unknown> = Promise.resolve();

  const serialize = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = mutationChain.then(fn, fn);
    mutationChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const on = <T>(
    channel: string,
    prepare: (input: unknown) => { exec: () => Promise<T> } | null,
    opts: { throttle?: boolean } = {},
  ) =>
    deps.handle(channel, async (event, input) => {
      if (!deps.isLicenceWindow(event.sender)) return { ok: false, reason: "forbidden" };
      const prepared = prepare(input);
      if (!prepared) return { ok: false, reason: "invalid_input" };
      if (opts.throttle) {
        const previous = lastCalledAt.get(channel) ?? -Infinity;
        const ts = now();
        if (ts - previous < cooldownMs) {
          return { ok: false, reason: "too_soon" };
        }
        lastCalledAt.set(channel, ts);
      }
      try {
        return opts.throttle ? await serialize(prepared.exec) : await prepared.exec();
      } catch (error) {
        deps.logError(`${channel} failed`, error);
        return { ok: false, reason: "failed" };
      }
    });
  const tell = (listener: (status: LicenceStatus) => void, status: LicenceStatus): void => {
    try {
      listener(status);
    } catch (error) {
      deps.logError("licence change notice failed", error);
    }
  };
  const announce = (status: LicenceStatus) => tell(deps.onChanged, status);
  const installs = async (reply: Promise<LicenceReply>): Promise<LicenceReply> => {
    const result = await reply;
    if (result.ok) announce(result.status);
    return result;
  };

  on(LICENCE_CHANNELS.state, () => ({
    exec: async () => ({
      ...licenceView(manager),
      version: deps.appVersion,
      canBuy: deps.openBuyPage !== undefined,
      internetNoticeAccepted: deps.notice.accepted(),
    }),
  }));
  on(LICENCE_CHANNELS.noticeAccepted, () => ({
    exec: async () => {
      deps.notice.accept();
      return { ok: true };
    },
  }));
  on(
    LICENCE_CHANNELS.trialRequest,
    (input) => {
      const email = matching(field(input, "email"), EMAIL);
      return email ? { exec: () => manager.requestTrial(email) } : null;
    },
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.trialVerify,
    (input) => {
      const email = matching(field(input, "email"), EMAIL);
      const code = matching(field(input, "code"), TRIAL_CODE);
      return email && code ? { exec: () => installs(manager.verifyTrial(email, code)) } : null;
    },
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.redeem,
    (input) => {
      const code = matching(field(input, "code"), REDEEM_CODE);
      return code ? { exec: () => installs(manager.redeem(code)) } : null;
    },
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.reconnect,
    () => ({
      exec: async () => {
        const failure: { reason?: string } = {};
        const status = await manager.checkIn((reason) => (failure.reason = reason));
        // Only a licence that works again: announcing any other state raises the reminder again.
        if (status !== "active") tell(deps.onRechecked, status);
        else if (!failure.reason) announce(status);
        return failure.reason ? { ok: false, reason: failure.reason } : { ok: true, status };
      },
    }),
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.buy,
    () => ({
      exec: async () => {
        if (!deps.openBuyPage) return { ok: false, reason: "offline" };
        await deps.openBuyPage();
        return { ok: true };
      },
    }),
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.feedbackSend,
    (input) => {
      const body = text(field(input, "body"), 5000, 1);
      return body ? { exec: () => manager.sendFeedback(body, deps.appVersion) } : null;
    },
    { throttle: true },
  );
  on(
    LICENCE_CHANNELS.feedbackConsent,
    (input) => {
      const choice = consentChoice(input);
      return choice ? { exec: () => manager.setConsent(choice) } : null;
    },
    { throttle: true },
  );
}
