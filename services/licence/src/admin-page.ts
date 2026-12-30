export const adminHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Modulus testers</title></head>
<body>
<h1>Modulus testers</h1>
<form id="auth"><label>Admin token <input id="token" type="password" autocomplete="off" required minlength="32"></label> <button>Load testers</button></form>
<p id="status" role="status"></p>
<p><button id="issue-free" type="button">Issue free licence code</button> <button id="issue-full" type="button">Issue full licence code</button> <output id="issued"></output></p>
<form id="resend"><label>Paddle transaction or subscription ID <input id="purchase" autocomplete="off" required pattern="(txn|sub)_[a-z0-9]{26}"></label> <button>Email the codes again</button></form>
<table><thead><tr><th>Email</th><th>Kind</th><th>Activation</th><th>Started</th><th>Expires</th><th>Feedback</th><th>Testimonial</th><th>Name</th><th>Actions</th></tr></thead><tbody id="rows"></tbody></table>
<h2 id="history-title"></h2><ul id="history"></ul>
<h2 id="feedback-title"></h2><ul id="feedback"></ul>
<script src="/admin.js"></script>
</body>
</html>`;

interface Consent {
  kind: "testimonial" | "name";
  granted: boolean;
  quote: string;
  displayName: string | null;
}

interface HistoryEvent {
  action: "activated" | "activated_again" | "refused" | "confirmed";
  machineHash: string;
  at: number;
}

interface Tester {
  licence: {
    licenceId: string;
    machineHash: string | null;
    kind: string;
    startsAt: number;
    expiresAt: number | null;
  };
  activation: { activatedAt: number | null; confirmedAt: number | null; refusals: number };
  purchaseId: string | null;
  email: string | null;
  feedbackCount: number;
  consents: Consent[];
}

export function adminScript(): void {
  let token = "";
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  const status = byId("status");
  const day = (ms: number | null) =>
    ms === null ? "never" : new Date(ms).toISOString().slice(0, 10);
  const minute = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const nameOf = (tester: Tester) =>
    tester.email ?? tester.purchaseId ?? `(redeem code ${tester.licence.licenceId.slice(0, 6)})`;
  const activationText = ({ licence, activation }: Tester) => {
    if (!licence.machineHash) return "not activated";
    const { activatedAt, confirmedAt, refusals } = activation;
    const parts = [activatedAt === null ? "activated" : `activated ${minute(activatedAt)}`];
    if (activatedAt !== null || confirmedAt !== null) {
      parts.push(confirmedAt === null ? "not yet confirmed by the PC" : "confirmed by the PC");
    }
    if (refusals > 0) parts.push(`refused on another PC: ${refusals}`);
    return parts.join(", ");
  };
  const say = (text: string) => {
    status.textContent = text;
  };
  const addCell = (row: HTMLTableRowElement, text: string) => {
    row.insertCell().textContent = text;
  };
  const makeButton = (label: string, onClick: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", onClick);
    return element;
  };
  const makeConfirmButton = (label: string, onConfirm: () => void) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const disarm = () => {
      clearTimeout(timer);
      timer = undefined;
      element.textContent = label;
    };
    const element = makeButton(label, () => {
      if (timer === undefined) {
        element.textContent = `${label}: click again to confirm`;
        timer = setTimeout(disarm, 5000);
        return;
      }
      disarm();
      onConfirm();
    });
    return element;
  };
  const consentText = (consents: Consent[], kind: Consent["kind"]) => {
    const consent = consents.find((c) => c.kind === kind);
    if (!consent || !consent.granted) return "no";
    return kind === "name" ? `yes: ${consent.displayName ?? ""}` : `yes: ${consent.quote}`;
  };

  async function post<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(path, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return (await response.json()) as T;
  }

  async function run(task: () => Promise<void>) {
    try {
      await task();
    } catch (error) {
      say(error instanceof Error ? error.message : "Request failed");
    }
  }

  async function showHistory(tester: Tester) {
    const { events } = await post<{ events: HistoryEvent[] }>("/v1/admin/history", {
      licenceId: tester.licence.licenceId,
    });
    const words: Record<HistoryEvent["action"], string> = {
      activated: "Activated on",
      activated_again: "Entered again on",
      refused: "Refused: tried on another PC,",
      confirmed: "Licence received and saved by",
    };
    byId("history-title").textContent = `Activation history of ${nameOf(tester)}`;
    byId("history").replaceChildren(
      ...(events.length > 0
        ? events.map((e) => `${minute(e.at)}: ${words[e.action]} PC ${e.machineHash.slice(0, 8)}`)
        : ["Nothing recorded"]
      ).map((text) => {
        const entry = document.createElement("li");
        entry.textContent = text;
        return entry;
      }),
    );
  }

  async function showFeedback(tester: Tester) {
    const { feedback } = await post<{
      feedback: { appVersion: string; body: string; at: number }[];
    }>("/v1/admin/feedback", { licenceId: tester.licence.licenceId });
    byId("feedback-title").textContent = `Feedback from ${nameOf(tester)}`;
    const list = byId("feedback");
    list.replaceChildren(
      ...feedback.map((item) => {
        const entry = document.createElement("li");
        entry.textContent = `${day(item.at)} (${item.appVersion}): ${item.body}`;
        return entry;
      }),
    );
  }

  async function load() {
    const { testers } = await post<{ testers: Tester[] }>("/v1/admin/testers", {});
    const body = byId("rows") as HTMLTableSectionElement;
    body.replaceChildren();
    for (const tester of testers) {
      const row = body.insertRow();
      addCell(row, nameOf(tester));
      addCell(row, tester.licence.kind);
      addCell(row, activationText(tester));
      addCell(row, day(tester.licence.startsAt));
      addCell(row, day(tester.licence.expiresAt));
      addCell(row, String(tester.feedbackCount));
      addCell(row, consentText(tester.consents, "testimonial"));
      addCell(row, consentText(tester.consents, "name"));
      const actions = row.insertCell();
      actions.append(
        makeButton("History", () => void run(() => showHistory(tester))),
        makeButton("Feedback", () => void run(() => showFeedback(tester))),
        makeConfirmButton("Make free", () => void run(() => convert(tester, "free"))),
        makeConfirmButton("Make full", () => void run(() => convert(tester, "full"))),
      );
    }
    say(`${testers.length} licences`);
  }

  async function convert(tester: Tester, kind: "free" | "full") {
    await post("/v1/admin/convert", { licenceId: tester.licence.licenceId, kind });
    await load();
  }

  async function issue(kind: "free" | "full") {
    const { code } = await post<{ code: string }>("/v1/admin/issue", { kind });
    byId("issued").textContent = `${kind} licence code: ${code}`;
  }

  byId("auth").addEventListener("submit", (event) => {
    event.preventDefault();
    token = (byId("token") as HTMLInputElement).value;
    void run(load);
  });
  byId("resend").addEventListener("submit", (event) => {
    event.preventDefault();
    const purchaseId = (byId("purchase") as HTMLInputElement).value.trim();
    void run(async () => {
      await post("/v1/admin/purchase/resend", { purchaseId });
      say("The codes were emailed to the buyer.");
    });
  });
  byId("issue-free").addEventListener("click", () => void run(() => issue("free")));
  byId("issue-full").addEventListener("click", () => void run(() => issue("full")));
}
