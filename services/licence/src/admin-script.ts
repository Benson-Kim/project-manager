import type { ConsentRecord, FeedbackRecord, LicenceEvent, TesterSummary } from "./ports";

/** Runs in the browser; sent as text, so it can use nothing from this module. */
export function adminScript(): void {
  type Tone = "good" | "warn" | "bad" | "";
  type SortKey = "customer" | "kind" | "activation" | "feedback";

  class RequestError extends Error {
    constructor(readonly status: number) {
      super(
        status === 401
          ? "That password is not right."
          : status === 403
            ? "This password can only look. Sign in with the full admin password to do this."
            : status === 404
              ? "Nothing was found with that ID."
              : status === 409
                ? "This licence can't become a trial. Refresh the list to see what changed."
                : status === 429
                  ? "Too many wrong passwords. Try again in an hour."
                  : `The licence service could not do this (error ${status}). Try again.`,
      );
    }
  }

  let token = "";
  let testers: TesterSummary[] = [];
  let trial = { lengthMs: 0, usageLimitMs: 0 };
  let sort: { key: SortKey; dir: "asc" | "desc" } | null = null;
  let page = 1;
  let shown: string | null = null;

  const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const search = byId<HTMLInputElement>("search");
  const activationFilter = byId<HTMLSelectElement>("filter-activation");
  const kindFilter = byId<HTMLSelectElement>("filter-kind");
  const pageSize = byId<HTMLSelectElement>("page-size");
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
  const icon = (name: string) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  };
  const pill = (text: string, tone: Tone) => make("span", `pill ${tone}`.trim(), text);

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
  const matches: Record<string, (t: TesterSummary) => boolean> = {
    all: () => true,
    activated: (t) => t.licence.machineHash !== null,
    unused: (t) => t.licence.machineHash === null,
    attention: (t) => t.activation.refusals > 0 || unconfirmed(t),
  };
  const kinds = { full: "Full", free: "Free", trial: "Trial" };
  const startedAsTrial = (t: TesterSummary) => t.licence.kind === "trial" && t.email !== null;
  const activatedAt = (t: TesterSummary) =>
    t.activation.activatedAt ?? (startedAsTrial(t) ? t.licence.startsAt : null);

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const sortValues: Record<SortKey, (t: TesterSummary) => string | number | null> = {
    customer: nameOf,
    kind: (t) => kinds[t.licence.kind],
    activation: (t) => (t.licence.machineHash === null ? null : activatedAt(t)),
    feedback: (t) => t.feedbackCount,
  };
  /** Blanks always go last; ties keep the list's own order, newest first. */
  function sorted(list: TesterSummary[]): TesterSummary[] {
    if (!sort) return list;
    const value = sortValues[sort.key];
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...list].sort((x, y) => {
      const a = value(x);
      const b = value(y);
      if (a === null || b === null) return Number(a === null) - Number(b === null);
      return sign * (typeof a === "number" ? a - Number(b) : collator.compare(a, String(b)));
    });
  }

  function licenceCell(t: TesterSummary): Node[] {
    const { expiresAt } = t.licence;
    const end =
      expiresAt === null ? "No end date" : `${ended(t) ? "Ended" : "Ends"} ${day(expiresAt)}`;
    return [
      ended(t)
        ? pill(`${kinds[t.licence.kind]}, ended`, "bad")
        : make("span", "main", kinds[t.licence.kind]),
      make("span", "sub", end),
    ];
  }

  function activationCell(t: TesterSummary): Node[] {
    const { licence, activation } = t;
    const pills = make("span", "pills");
    if (licence.machineHash === null) pills.append(pill("Not activated", ""));
    else
      pills.append(unconfirmed(t) ? pill("Waiting for the PC", "warn") : pill("Activated", "good"));
    if (activation.refusals > 0) {
      pills.append(pill(`Refused on another PC: ${activation.refusals}`, "bad"));
    }
    if (licence.machineHash === null) return [pills];
    const since = activatedAt(t);
    return [pills, make("span", "sub", since === null ? "Date not recorded" : moment(since))];
  }

  function makeRow(t: TesterSummary): HTMLTableRowElement {
    const open = makeButton("Details", () => void showDetails(t), "ghost small");
    open.setAttribute("aria-label", `Details of ${nameOf(t)}, licence ${t.licence.licenceId}`);
    const row = make(
      "tr",
      "",
      make(
        "td",
        "",
        make("span", "main", nameOf(t)),
        make("span", "sub", t.purchaseId ?? `Licence ${t.licence.licenceId.slice(0, 8)}`),
      ),
      make("td", "", ...licenceCell(t)),
      make("td", "", ...activationCell(t)),
      make("td", "", t.feedbackCount > 0 ? `${t.feedbackCount} received` : "None"),
      make("td", "", open),
    );
    row.dataset.key = t.licence.licenceId;
    row.tabIndex = 0;
    row.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest("button")) return;
      if (window.getSelection()?.toString()) return;
      void showDetails(t);
    });
    row.addEventListener("keydown", (event) => {
      if (event.target !== row || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      void showDetails(t);
    });
    return row;
  }

  const box = byId("table-box");
  const rows = byId("rows");
  const rowTops = () =>
    new Map(
      [...rows.querySelectorAll<HTMLElement>("tr[data-key]")].map((r) => [
        r.dataset.key,
        r.offsetTop,
      ]),
    );

  /** Rows that stay slide to their new place, new rows drop in, and the table eases to its new height. */
  function replaceRows(next: HTMLElement[]) {
    const before = rowTops();
    const oldHeight = box.offsetHeight;
    rows.replaceChildren(...next);
    if (before.size === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const newHeight = box.offsetHeight;
    const growing = newHeight > oldHeight;
    if (Math.abs(newHeight - oldHeight) >= 2) {
      box.animate([{ height: `${oldHeight}px` }, { height: `${newHeight}px` }], {
        duration: growing ? 440 : 280,
        easing: growing ? "cubic-bezier(0.34, 1.56, 0.64, 1)" : "cubic-bezier(0.22, 1, 0.36, 1)",
      });
    }
    let entered = 0;
    for (const row of next) {
      const top = before.get(row.dataset.key);
      if (top !== undefined && top !== row.offsetTop) {
        row.animate(
          [{ transform: `translateY(${top - row.offsetTop}px)` }, { transform: "none" }],
          {
            duration: 240,
            easing: "cubic-bezier(0.2, 0, 0, 1)",
          },
        );
      } else if (top === undefined && growing) {
        row.style.setProperty("--row-delay", `${Math.min(entered++, 8) * 18}ms`);
        row.classList.add("row-in");
      }
    }
  }

  function measureTable() {
    box.classList.toggle("wide", byId("table").scrollWidth > box.clientWidth + 1);
  }

  /** A number whose changing digits roll into place; screen readers get the plain value. */
  function makeCounter() {
    const spoken = make("span", "spoken");
    const element = make("span", "digits", spoken);
    const show = (value: number) => {
      const text = String(value);
      spoken.textContent = text;
      while (element.children.length - 1 > text.length) element.children[1]?.remove();
      while (element.children.length - 1 < text.length) {
        const digit = make(
          "span",
          "digit",
          make("span", "", ...[..."0123456789"].map((n) => make("span", "", n))),
        );
        digit.setAttribute("aria-hidden", "true");
        spoken.after(digit);
      }
      [...text].forEach((n, i) => {
        const strip = element.children[i + 1]?.firstElementChild as HTMLElement;
        strip.style.transform = `translateY(${Number(n) * -10}%)`;
      });
    };
    return { element, show };
  }
  const from = makeCounter();
  const to = makeCounter();
  const upTo = make("span", "", " to ", to.element);
  const total = make("strong");
  byId("range").append("Showing ", from.element, upTo, " of ", total, " licences");

  function pageList(current: number, count: number): (number | "gap")[] {
    const near = [...new Set([1, current - 1, current, current + 1, count])]
      .filter((p) => p >= 1 && p <= count)
      .sort((a, b) => a - b);
    return near.flatMap((p, i) =>
      i > 0 && p - (near[i - 1] ?? 0) > 1 ? ["gap" as const, p] : [p],
    );
  }

  function goTo(next: number) {
    page = next;
    draw();
  }

  function drawPager(count: number, pageCount: number) {
    const size = Number(pageSize.value);
    byId("pager").hidden = count <= 10;
    if (count <= 10) return;
    const first = (page - 1) * size + 1;
    const last = Math.min(page * size, count);
    from.show(first);
    to.show(last);
    upTo.hidden = first === last;
    total.textContent = String(count);
    byId<HTMLButtonElement>("previous").disabled = page <= 1;
    byId<HTMLButtonElement>("next").disabled = page >= pageCount;
    const pages = byId("pages");
    const marker = byId("page-marker");
    const hadFocus = pages.contains(document.activeElement);
    let current: HTMLButtonElement | undefined;
    const items = pageList(page, pageCount).map((p) => {
      if (p === "gap") {
        const gap = make("span", "gap", "…");
        gap.setAttribute("aria-hidden", "true");
        return gap;
      }
      const button = makeButton(String(p), () => {
        if (p !== page) goTo(p);
      });
      button.setAttribute("aria-label", `Page ${p}`);
      button.tabIndex = p === page ? 0 : -1;
      if (p === page) {
        button.setAttribute("aria-current", "page");
        current = button;
      }
      return button;
    });
    while (marker.nextSibling) marker.nextSibling.remove();
    marker.after(...items);
    if (!current) return;
    marker.style.width = `${current.offsetWidth}px`;
    marker.style.transform = `translateX(${current.offsetLeft}px)`;
    if (hadFocus) current.focus();
  }

  function draw() {
    const words = search.value.trim().toLowerCase();
    const matching = sorted(
      testers.filter(
        (t) =>
          matches[activationFilter.value]?.(t) &&
          (kindFilter.value === "all" || t.licence.kind === kindFilter.value) &&
          [nameOf(t), t.purchaseId, t.licence.licenceId].some((v) =>
            v?.toLowerCase().includes(words),
          ),
      ),
    );
    const size = Number(pageSize.value);
    const pageCount = Math.max(1, Math.ceil(matching.length / size));
    page = Math.min(page, pageCount);
    const empty = make(
      "td",
      "empty",
      testers.length === 0 ? "No licences yet." : "No licences match these filters.",
    );
    empty.colSpan = 5;
    replaceRows(
      matching.length > 0
        ? matching.slice((page - 1) * size, page * size).map(makeRow)
        : [make("tr", "", empty)],
    );
    drawPager(matching.length, pageCount);
    byId<HTMLButtonElement>("clear-search").disabled = search.value === "";
    byId("clear-filters").hidden =
      words === "" && activationFilter.value === "all" && kindFilter.value === "all";
    for (const button of document.querySelectorAll<HTMLElement>("[data-sort]")) {
      const dir = sort?.key === button.dataset.sort ? sort?.dir : undefined;
      button
        .closest("th")
        ?.setAttribute("aria-sort", dir ? (dir === "asc" ? "ascending" : "descending") : "none");
      button.querySelector("svg")?.replaceWith(icon(dir ?? "sort"));
    }
    measureTable();
  }

  function drawFirstPage() {
    page = 1;
    draw();
  }

  function clearFilters() {
    search.value = "";
    activationFilter.value = "all";
    kindFilter.value = "all";
  }

  async function load() {
    const listed = await post<{
      testers: TesterSummary[];
      trial: typeof trial;
      warnings: string[];
    }>("/v1/admin/testers", {});
    ({ testers, trial } = listed);
    byId("warnings").textContent = listed.warnings.join(" ");
    const capped = testers.length >= 1000;
    byId("capped").hidden = !capped;
    byId("capped").textContent = capped ? "Only the newest 1,000 licences are listed." : "";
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
        startedAsTrial(t)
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
    const hours = Math.round(trial.usageLimitMs / 3_600_000);
    const days = Math.round(trial.lengthMs / 86_400_000);
    const { licence } = t;
    const canBeTrial =
      t.purchaseId === null &&
      licence.kind !== "trial" &&
      licence.machineHash !== null &&
      licence.expiresAt === null;
    const offers = [
      { kind: "full", label: "Change to full", effect: "no end date and all updates" },
      { kind: "free", label: "Change to free", effect: "no end date and updates for one year" },
      {
        kind: "trial",
        label: "Change to trial",
        effect: `${days} days and ${hours} hours of use, starting now`,
      },
    ] as const;
    const reset = () =>
      area.replaceChildren(
        ...offers
          .filter((o) =>
            o.kind === "trial" ? canBeTrial : o.kind !== licence.kind || licence.expiresAt !== null,
          )
          .map((o) => makeButton(o.label, () => ask(o))),
      );
    /** For a trial, `yes` stays off until the licence's own ID has been typed. */
    const typedId = (yes: HTMLButtonElement) => {
      const input = make("input", "field");
      input.id = "confirm-id";
      input.autocomplete = "off";
      input.spellcheck = false;
      const label = make("label", "", "Type the licence ID to confirm");
      label.htmlFor = input.id;
      const check = () => {
        yes.disabled = input.value.trim() !== licence.licenceId;
      };
      check();
      input.addEventListener("input", check);
      return { input, label, check };
    };
    const warning = (effect: string) =>
      `This is a ${licence.kind} licence with no end date. As a trial it will have ${effect}. When those run out, its PC can only view and export.`;
    const ask = (offer: (typeof offers)[number]) => {
      const yes = makeButton(
        offer.label,
        () =>
          void run("details-status", yes, async () => {
            await post("/v1/admin/convert", {
              licenceId: licence.licenceId,
              kind: offer.kind,
              ...(typed ? { confirm: typed.input.value.trim() } : {}),
            });
            details.close();
            await load();
            say("status", `The licence is now ${offer.kind === "trial" ? "a trial" : offer.kind}.`);
          }).then(() => typed?.check()),
        "danger",
      );
      const no = makeButton("Cancel", reset);
      const typed = offer.kind === "trial" ? typedId(yes) : null;
      area.replaceChildren(
        make(
          "div",
          "confirm",
          make(
            "p",
            "",
            `${typed ? warning(offer.effect) : `This licence will have ${offer.effect}.`} The app picks it up when it next starts online, or within 6 hours.`,
          ),
          ...(typed ? [typed.label, typed.input] : []),
          make("div", "actions", yes, no),
        ),
      );
      (typed?.input ?? no).focus();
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
    sort = null;
    clearFilters();
    drawFirstPage();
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
      draw();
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
  search.addEventListener("input", drawFirstPage);
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || search.value === "") return;
    event.preventDefault();
    search.value = "";
    drawFirstPage();
  });
  byId("clear-search").addEventListener("click", () => {
    search.value = "";
    drawFirstPage();
    search.focus();
  });
  byId("clear-filters").addEventListener("click", () => {
    clearFilters();
    drawFirstPage();
    search.focus();
  });
  for (const select of [activationFilter, kindFilter, pageSize]) {
    select.addEventListener("change", drawFirstPage);
  }
  for (const button of document.querySelectorAll<HTMLElement>("[data-sort]")) {
    button.addEventListener("click", () => {
      const key = button.dataset.sort as SortKey;
      if (sort?.key !== key) sort = { key, dir: "asc" };
      else sort = sort.dir === "asc" ? { key, dir: "desc" } : null;
      drawFirstPage();
    });
  }
  byId("previous").addEventListener("click", () => goTo(page - 1));
  byId("next").addEventListener("click", () => goTo(page + 1));
  byId("pages").addEventListener("keydown", (event) => {
    const buttons = [...byId("pages").querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const targets: Record<string, number> = {
      ArrowLeft: (at - 1 + buttons.length) % buttons.length,
      ArrowRight: (at + 1) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    };
    const target = targets[event.key];
    if (at < 0 || target === undefined) return;
    event.preventDefault();
    buttons[target]?.click();
  });
  window.addEventListener("resize", measureTable);
  window.addEventListener(
    "scroll",
    () => {
      const head = byId("table").querySelector("th") as HTMLElement;
      const offset = head.getBoundingClientRect().top - byId("table").getBoundingClientRect().top;
      box.classList.toggle("stuck", offset > 0.5);
    },
    { passive: true },
  );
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
    say("issue-status", "Copy the code first, then close this window.", true);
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
