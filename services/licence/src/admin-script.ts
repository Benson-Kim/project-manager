import type { ConsentRecord, FeedbackRecord, LicenceEvent, TesterSummary } from "./ports";

/** Runs in the browser; sent as text, so it can use nothing from this module. */
export function adminScript(): void {
  type Tone = "good" | "warn" | "bad" | "";
  type Filter = "all" | "active" | "unused" | "attention";

  class RequestError extends Error {
    constructor(readonly status: number) {
      super(
        status === 401
          ? "That password is not right."
          : status === 403
            ? "This password can only look. Sign in with the full admin password to do this."
            : status === 404
              ? "Nothing was found with that ID."
              : status === 429
                ? "Too many wrong passwords. Try again in an hour."
                : `The licence service could not do this (error ${status}). Try again.`,
      );
    }
  }

  let token = "";
  let testers: TesterSummary[] = [];
  let filter: Filter = "all";
  let shown: string | null = null;

  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const search = byId<HTMLInputElement>("search");
  const details = byId<HTMLDialogElement>("details");
  const issueDialog = byId<HTMLDialogElement>("issue");

  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className = "",
    ...children: (string | Node)[]
  ) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.append(...children);
    return element;
  };
  const makeButton = (label: string, onClick: () => void, className = "") => {
    const button = make("button", className, label);
    button.type = "button";
    button.addEventListener("click", onClick);
    return button;
  };
  const badge = (text: string, tone: Tone) => make("span", `badge ${tone}`.trim(), text);

  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { dateStyle: "medium" });
  const moment = (ms: number) =>
    new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const pc = (machineHash: string) => `PC ${machineHash.slice(0, 8)}`;

  const say = (id: string, text: string, isError = false) => {
    const target = byId(id);
    target.textContent = text;
    target.classList.toggle("error", isError);
  };

  async function post<T>(path: string, body: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      throw new Error("The licence service could not be reached. Check your connection.");
    }
    if (!response.ok) throw new RequestError(response.status);
    return (await response.json()) as T;
  }

  /** Runs one request at a time per button, and reports a failure where the person is looking. */
  async function run(
    statusId: string,
    button: HTMLButtonElement | null,
    task: () => Promise<void>,
  ) {
    if (button) button.disabled = true;
    say(statusId, "");
    try {
      await task();
    } catch (error) {
      say(statusId, error instanceof Error ? error.message : "Something went wrong.", true);
    } finally {
      if (button) button.disabled = false;
    }
  }

  const nameOf = (t: TesterSummary) =>
    t.email ?? (t.purchaseId ? "Paddle purchase" : "Licence code");
  const ended = (t: TesterSummary) =>
    t.licence.expiresAt !== null && t.licence.expiresAt <= Date.now();
  const unconfirmed = ({ licence, activation }: TesterSummary) =>
    licence.machineHash !== null &&
    activation.activatedAt !== null &&
    activation.confirmedAt === null;
  const matches: Record<Filter, (t: TesterSummary) => boolean> = {
    all: () => true,
    active: (t) => t.licence.machineHash !== null,
    unused: (t) => t.licence.machineHash === null,
    attention: (t) => t.activation.refusals > 0 || unconfirmed(t),
  };
  const filterNames: Record<Filter, string> = {
    all: "All",
    active: "Activated",
    unused: "Not activated",
    attention: "Needs a look",
  };

  function licenceCell(t: TesterSummary): Node[] {
    const kinds = { full: "Full", free: "Free", trial: "Trial" };
    const { expiresAt } = t.licence;
    const end =
      expiresAt === null ? "No end date" : `${ended(t) ? "Ended" : "Ends"} ${day(expiresAt)}`;
    return [
      badge(kinds[t.licence.kind], ""),
      ...(ended(t) ? [badge("Ended", "bad")] : []),
      make("span", "sub", end),
    ];
  }

  function activationCell(t: TesterSummary): Node[] {
    const { licence, activation } = t;
    const refused =
      activation.refusals > 0
        ? [badge(`Refused on another PC: ${activation.refusals}`, "bad")]
        : [];
    if (licence.machineHash === null) return [badge("Not activated", ""), ...refused];
    const since = licence.kind === "trial" ? licence.startsAt : activation.activatedAt;
    const when = since === null ? "Date not recorded" : moment(since);
    return [
      unconfirmed(t) ? badge("Waiting for the PC", "warn") : badge("Activated", "good"),
      ...refused,
      make("span", "sub", when),
    ];
  }

  function draw() {
    byId("filters").replaceChildren(
      ...(Object.keys(matches) as Filter[]).map((key) => {
        const button = makeButton(filterNames[key], () => {
          filter = key;
          draw();
          byId("filters").querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
        });
        button.setAttribute("aria-pressed", String(filter === key));
        button.append(make("span", "count", String(testers.filter(matches[key]).length)));
        return button;
      }),
    );
    const words = search.value.trim().toLowerCase();
    const visible = testers.filter(
      (t) =>
        matches[filter](t) &&
        [t.email, t.purchaseId, t.licence.licenceId].some((v) => v?.toLowerCase().includes(words)),
    );
    byId("rows").replaceChildren(
      ...visible.map((t) => {
        const open = makeButton("Details", () => void showDetails(t));
        open.setAttribute("aria-label", `Details of ${nameOf(t)}, licence ${t.licence.licenceId}`);
        return make(
          "tr",
          "",
          make(
            "td",
            "",
            nameOf(t),
            make("span", "sub", t.purchaseId ?? `Licence ${t.licence.licenceId.slice(0, 8)}`),
          ),
          make("td", "", ...licenceCell(t)),
          make("td", "", ...activationCell(t)),
          t.feedbackCount > 0
            ? make("td", "", `${t.feedbackCount} received`)
            : make("td", "feedback-empty", "None"),
          make("td", "", open),
        );
      }),
    );
    byId("empty").hidden = visible.length > 0;
    byId("empty").textContent =
      testers.length === 0
        ? "No licences yet."
        : "No licences match. Try another filter or search.";
  }

  async function load() {
    testers = (await post<{ testers: TesterSummary[] }>("/v1/admin/testers", {})).testers;
    draw();
  }

  function historyList(t: TesterSummary, events: LicenceEvent[]): HTMLElement {
    const lines: Record<LicenceEvent["action"], [(name: string) => string, Tone]> = {
      activated: [(name) => `Activated on ${name}`, "good"],
      activated_again: [(name) => `Code entered again on ${name}`, ""],
      refused: [(name) => `Refused: another computer tried the code, ${name}`, "bad"],
      confirmed: [(name) => `${name} received and saved the licence`, "good"],
    };
    if (events.length === 0) {
      return make(
        "p",
        "",
        t.licence.kind === "trial"
          ? "Trials have no activation history."
          : t.licence.machineHash === null
            ? "This code has not been used."
            : "Activated before the history was kept.",
      );
    }
    return make(
      "ol",
      "events",
      ...events.map((event) => {
        const [text, tone] = lines[event.action];
        return make("li", tone, text(pc(event.machineHash)), make("span", "sub", moment(event.at)));
      }),
    );
  }

  const consentLine = (label: string, consent: ConsentRecord | undefined, value?: string | null) =>
    make("li", "", `${label}: ${consent?.granted ? value || "yes" : "not given"}`);

  function changeKind(t: TesterSummary): HTMLElement {
    const area = make("div", "actions");
    const offers = [
      { kind: "full", label: "Change to full", effect: "no end date and all updates" },
      { kind: "free", label: "Change to free", effect: "no end date and updates for one year" },
    ] as const;
    const reset = () =>
      area.replaceChildren(
        ...offers
          .filter((o) => o.kind !== t.licence.kind || t.licence.expiresAt !== null)
          .map((o) => makeButton(o.label, () => ask(o))),
      );
    const ask = (offer: (typeof offers)[number]) => {
      const yes = makeButton(
        offer.label,
        () =>
          void run("details-status", yes, async () => {
            await post("/v1/admin/convert", { licenceId: t.licence.licenceId, kind: offer.kind });
            details.close();
            await load();
            say("status", `The licence is now ${offer.kind}.`);
          }),
        "danger",
      );
      const no = makeButton("Cancel", reset);
      area.replaceChildren(
        make(
          "div",
          "confirm",
          make(
            "p",
            "",
            `This licence will have ${offer.effect}. The PC picks it up when it is next online.`,
          ),
          make("div", "actions", yes, no),
        ),
      );
      no.focus();
    };
    reset();
    return area;
  }

  async function showDetails(t: TesterSummary) {
    const { licenceId } = t.licence;
    shown = licenceId;
    byId("details-title").textContent = nameOf(t);
    const status = make("p", "message", "Loading…");
    status.id = "details-status";
    status.setAttribute("role", "status");
    const facts = make(
      "ul",
      "plain",
      ...(t.purchaseId ? [make("li", "", `Purchase: ${t.purchaseId}`)] : []),
      make("li", "", `Licence ID: ${licenceId}`),
      ...(t.licence.machineHash ? [make("li", "", `In use on: ${pc(t.licence.machineHash)}`)] : []),
    );
    const body = byId("details-body");
    body.replaceChildren(facts, status);
    if (!details.open) details.showModal();
    await run("details-status", null, async () => {
      const [{ events }, { feedback }] = await Promise.all([
        post<{ events: LicenceEvent[] }>("/v1/admin/history", { licenceId }),
        post<{ feedback: FeedbackRecord[] }>("/v1/admin/feedback", { licenceId }),
      ]);
      if (shown !== licenceId) return;
      const quote = t.consents.find((c) => c.kind === "testimonial");
      const name = t.consents.find((c) => c.kind === "name");
      const spoke = feedback.length > 0 || t.consents.length > 0;
      body.replaceChildren(
        facts,
        make("h3", "", "Activation history"),
        historyList(t, events),
        ...(spoke
          ? [
              make("h3", "", "Feedback"),
              make(
                "ul",
                "plain",
                ...feedback.map((f) =>
                  make(
                    "li",
                    "",
                    f.body,
                    make("span", "sub", `${moment(f.at)}, version ${f.appVersion}`),
                  ),
                ),
                consentLine("May be quoted", quote, quote?.quote),
                consentLine("May be named", name, name?.displayName),
              ),
            ]
          : []),
        make("h3", "", "Change this licence"),
        changeKind(t),
        status,
      );
    });
  }

  function showIssue(code: string | null, kind = "") {
    byId("issue-choice").hidden = code !== null;
    byId("issue-result").hidden = code === null;
    byId("issued").textContent = code ?? "";
    byId("issue-kind").textContent = code === null ? "" : `Your new ${kind} licence code:`;
    say("issue-status", "");
  }

  const issue = (kind: "free" | "full") =>
    void run("issue-status", byId<HTMLButtonElement>(`issue-${kind}`), async () => {
      const { code } = await post<{ code: string }>("/v1/admin/issue", { kind });
      showIssue(code, kind);
      byId("copy-code").focus();
      // The code is already made and shown; a list that fails to refresh must not hide it.
      await load().catch(() => say("status", "The list could not be refreshed.", true));
    });

  function signOut() {
    token = "";
    testers = [];
    filter = "all";
    search.value = "";
    draw();
    for (const dialog of document.querySelectorAll("dialog")) dialog.close();
    byId("app").hidden = true;
    byId("signin").hidden = false;
    byId("token").focus();
  }

  byId("auth").addEventListener("submit", (event) => {
    event.preventDefault();
    const field = byId<HTMLInputElement>("token");
    const button = byId("auth").querySelector("button");
    void run("signin-status", button, async () => {
      token = field.value.trim();
      await load();
      field.value = "";
      byId("signin").hidden = true;
      byId("app").hidden = false;
      search.focus();
    });
  });
  byId("signout").addEventListener("click", signOut);
  byId("refresh").addEventListener(
    "click",
    () =>
      void run("status", byId<HTMLButtonElement>("refresh"), async () => {
        await load();
        say(
          "status",
          `Up to date at ${new Date().toLocaleTimeString(undefined, { timeStyle: "short" })}.`,
        );
      }),
  );
  search.addEventListener("input", draw);
  byId("open-issue").addEventListener("click", () => {
    showIssue(null);
    issueDialog.showModal();
  });
  byId("issue-full").addEventListener("click", () => issue("full"));
  byId("issue-free").addEventListener("click", () => issue("free"));
  byId("copy-code").addEventListener(
    "click",
    () =>
      void navigator.clipboard.writeText(byId("issued").textContent ?? "").then(
        () => say("issue-status", "Copied."),
        () => say("issue-status", "Could not copy. Select the code and copy it.", true),
      ),
  );
  issueDialog.addEventListener("cancel", (event) => {
    if (byId("issue-result").hidden) return;
    event.preventDefault();
    say("issue-status", "Copy the code first, then choose Close.", true);
  });
  issueDialog.addEventListener("close", () => showIssue(null));
  byId("open-resend").addEventListener("click", () => {
    say("resend-status", "");
    byId<HTMLDialogElement>("resend-dialog").showModal();
  });
  byId("resend").addEventListener("submit", (event) => {
    event.preventDefault();
    const field = byId<HTMLInputElement>("purchase");
    void run("resend-status", byId("resend").querySelector("button"), async () => {
      await post("/v1/admin/purchase/resend", { purchaseId: field.value.trim() });
      field.value = "";
      say("resend-status", "The codes were emailed to the buyer.");
    });
  });
  details.addEventListener("close", () => {
    shown = null;
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-close]")) {
    button.addEventListener("click", () => button.closest("dialog")?.close());
  }
}
