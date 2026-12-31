import { ipcRenderer } from "electron";
import { desktopLicence as M } from "../../src/lib/messages/licence";
import { LICENCE_APP_CHANNELS, LICENCE_CHANNELS } from "../ipc-channels";
import { consentChoices, nameAllowed } from "./consent";
import {
  helpText,
  reasonText,
  statusText,
  supportText,
  type LicenceProblemView,
  type LicenceView,
} from "./licence-text";

type Reply = { ok: true; status?: string } | { ok: false; reason: string };

const call = <T = Reply>(channel: string, input?: unknown): Promise<T> =>
  ipcRenderer.invoke(channel, input).catch(() => ({ ok: false, reason: "failed" }));

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const say = (text: string) => (byId("message").textContent = text);
const value = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
/** A code copied out of an email often brings spaces or a line break with it. */
const code = (data: FormData) => String(data.get("code") ?? "").replace(/\s+/g, "");

/** Licensing did not start: there is only the reason to show, and nothing to enter. */
function showProblem({ problem, version }: LicenceProblemView): void {
  byId("status").textContent = reasonText(problem);
  byId("support").textContent = supportText(version);
  for (const id of ["reconnect", "start", "buy", "code", "help", "notice"]) byId(id).hidden = true;
}

/** Both forms stay wired and only one is shown, so switching keeps what is typed in the other. */
function show(feedback: boolean): void {
  if (byId("feedback").hidden === !feedback) return;
  byId("activation").hidden = feedback;
  byId("feedback").hidden = !feedback;
  say("");
}

async function refresh(): Promise<void> {
  const view = await call<LicenceView | LicenceProblemView | Reply>(LICENCE_CHANNELS.state);
  if ("problem" in view) return showProblem(view);
  if (!view.ok || !("now" in view)) return void say(reasonText("failed"));
  byId("status").textContent = statusText(view);
  byId("help").textContent = helpText(view);
  byId("help").hidden = helpText(view) === null;
  byId("support").textContent = supportText(view.version ?? "", view.support);
  showParts(view);
}

/** Which parts of the activation view this licence calls for; focus never stays on a hidden one. */
function showParts(view: LicenceView): void {
  const paid = view.kind === "full";
  const focused = document.activeElement;
  byId("reconnect").hidden = !(view.status === "reconnect" || view.status === "expired");
  byId("buy").hidden = !view.canBuy || (paid && view.status === "active" && !view.kept);
  byId("start").hidden = view.kind !== null || view.kept === true;
  // Once on screen it stays until a licence is held, so that the forms do not move under a click.
  const notice = byId("notice");
  notice.hidden = view.kind !== null || (notice.hidden && view.internetNoticeAccepted === true);
  if (focused?.closest("[hidden]")) byId("status").focus();
}

/** Ignores a second press, without `disabled`, which would drop the keyboard focus from the button. */
function unlessBusy(button: Element | null, run: () => Promise<void>): void {
  if (button?.getAttribute("aria-disabled") === "true") return;
  button?.setAttribute("aria-disabled", "true");
  say("");
  run()
    .catch(() => say(reasonText("failed")))
    .finally(() => button?.removeAttribute("aria-disabled"));
}

/** The reasons that mean what was typed is wrong. */
const WRONG_VALUE: ReadonlySet<string> = new Set([
  "invalid",
  "invalid_input",
  "invalid_code",
  "invalid_email",
]);

/** Ties the message to the field it is about, until that form is sent again. */
function link(fieldId: string, reason: string): string {
  const field = byId(fieldId);
  field.setAttribute("aria-describedby", "message");
  if (WRONG_VALUE.has(reason)) field.setAttribute("aria-invalid", "true");
  return reasonText(reason);
}

function markNotice(missing: boolean): void {
  const box = byId("notice-box");
  const error = byId("notice-error");
  error.textContent = missing ? M.notice.required : "";
  error.hidden = !missing;
  if (missing) {
    box.setAttribute("aria-invalid", "true");
    box.setAttribute("aria-describedby", "notice-error");
  } else {
    box.removeAttribute("aria-invalid");
    box.removeAttribute("aria-describedby");
  }
}

/** An activation may go ahead when the notice is not on screen or its box is ticked. */
function noticeAllows(): boolean {
  if (byId("notice").hidden) return true;
  const box = byId<HTMLInputElement>("notice-box");
  if (!box.checked) {
    say("");
    markNotice(true);
    box.focus();
    return false;
  }
  // Not waited for: a date that cannot be saved must not hold up the activation.
  void call(LICENCE_CHANNELS.noticeAccepted);
  return true;
}

function wireNotice(): void {
  byId("notice-text").textContent = M.notice.internet;
  const box = byId<HTMLInputElement>("notice-box");
  box.addEventListener("change", () => {
    if (box.checked) markNotice(false);
  });
}

function onSubmit(
  id: string,
  run: (data: FormData, form: HTMLFormElement) => Promise<string | null>,
  fieldId?: string,
  allowed: () => boolean = () => true,
): void {
  const form = byId<HTMLFormElement>(id);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!allowed()) return;
    unlessBusy(form.querySelector("button"), async () => {
      if (fieldId) {
        byId(fieldId).removeAttribute("aria-describedby");
        byId(fieldId).removeAttribute("aria-invalid");
      }
      const text = await run(new FormData(form), form);
      if (text !== null) say(text);
    });
  });
}

/** A code can be accepted and still not let changes through; the status then says why. */
async function settled(reply: Reply, done: string, fieldId: string): Promise<string> {
  if (!reply.ok) return link(fieldId, reply.reason);
  await refresh();
  return reply.status === undefined || reply.status === "active"
    ? done
    : (byId("status").textContent ?? "");
}

function wireActivation(): void {
  onSubmit(
    "trial-email",
    async (data) => {
      const reply = await call(LICENCE_CHANNELS.trialRequest, { email: value(data, "email") });
      if (!reply.ok) {
        const reason = reply.reason === "invalid_input" ? "invalid_email" : reply.reason;
        return link("email", reason);
      }
      byId("trial-code").hidden = false;
      byId("trial-code-input").focus();
      return M.done.codeSent;
    },
    "email",
    noticeAllows,
  );
  onSubmit(
    "trial-code",
    async (data) => {
      const email = value(new FormData(byId<HTMLFormElement>("trial-email")), "email");
      const sent = code(data);
      const reply = await call(LICENCE_CHANNELS.trialVerify, { email, code: sent });
      // A code of six digits that is refused as input means the address was changed since.
      if (!reply.ok && reply.reason === "invalid_input" && /^\d{6}$/.test(sent)) {
        return link("email", "invalid_email");
      }
      return settled(reply, M.done.trialStarted, "trial-code-input");
    },
    "trial-code-input",
    noticeAllows,
  );
  onSubmit(
    "redeem",
    async (data) =>
      settled(
        await call(LICENCE_CHANNELS.redeem, { code: code(data) }),
        M.done.activated,
        "redeem-code",
      ),
    "redeem-code",
    noticeAllows,
  );
  wireReconnect();
}

function wireReconnect(): void {
  const button = byId("reconnect");
  button.addEventListener("click", () =>
    unlessBusy(button, async () => {
      const shown = byId("status").textContent;
      const reply = await call(LICENCE_CHANNELS.reconnect);
      await refresh();
      if (!reply.ok) return void say(reasonText(reply.reason));
      // The service answered and the licence still counts as unchecked: the PC clock is out.
      if (reply.status === "reconnect") return void say(M.done.checkClock);
      if (byId("status").textContent === shown) say(M.done.nothingChanged);
    }),
  );
}

function wireBuy(): void {
  byId("buy-button").addEventListener("click", () => {
    say("");
    void call(LICENCE_CHANNELS.buy).then((reply) => {
      if (!reply.ok) say(reasonText(reply.reason));
    });
  });
}

function wireFeedback(): void {
  onSubmit("feedback-form", async (data, form) => {
    const reply = await call(LICENCE_CHANNELS.feedbackSend, { body: value(data, "body") });
    if (!reply.ok) {
      return reasonText(reply.reason === "invalid_input" ? "empty_feedback" : reply.reason);
    }
    form.reset();
    return M.done.feedbackSent;
  });
  const consent = byId<HTMLFormElement>("consent");
  const nameTick = consent.elements.namedItem("name") as HTMLInputElement;
  const syncNameTick = () => {
    const data = new FormData(consent);
    nameTick.disabled = !nameAllowed({
      testimonial: data.get("testimonial") !== null,
      quote: value(data, "quote"),
    });
    if (nameTick.disabled) nameTick.checked = false;
  };
  consent.addEventListener("input", syncNameTick);
  syncNameTick();
  onSubmit("consent", async (data) => {
    const result = consentChoices({
      testimonial: data.get("testimonial") !== null,
      named: data.get("name") !== null,
      quote: value(data, "quote"),
      displayName: value(data, "displayName"),
    });
    if ("error" in result) return result.error;
    for (const choice of result.choices) {
      const reply = await call(LICENCE_CHANNELS.feedbackConsent, choice);
      if (!reply.ok) return reasonText(reply.reason);
    }
    return M.done.saved;
  });
}

window.addEventListener("DOMContentLoaded", () => {
  const feedback = new URLSearchParams(location.search).get("view") === "feedback";
  byId("activation").hidden = feedback;
  byId("feedback").hidden = !feedback;
  wireNotice();
  wireActivation();
  wireBuy();
  wireFeedback();
  ipcRenderer.on(LICENCE_APP_CHANNELS.view, (_event, next: boolean) => show(next));
  // The countdown moves on while the window is open. Neither of these clears what was typed.
  ipcRenderer.on(LICENCE_APP_CHANNELS.changed, () => void refresh());
  window.addEventListener("focus", () => void refresh());
  void refresh();
});
