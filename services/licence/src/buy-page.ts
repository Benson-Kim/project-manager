import type { PaddleEnvironment, Plan } from "./paddle";

export const buyCsp =
  "default-src 'none'; script-src 'self' https://*.paddle.com; style-src 'unsafe-inline' https://*.paddle.com; img-src data: https://*.paddle.com; font-src https://*.paddle.com; connect-src https://*.paddle.com; frame-src https://*.paddle.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export interface BuyConfig {
  environment: PaddleEnvironment;
  clientToken: string;
  /** The prices on sale now; earlier ones are never offered. */
  prices: Partial<Record<Plan, string>>;
}

const escapeAttribute = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const buyHtml = (config: BuyConfig) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Buy Modulus</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;padding:48px 20px;font:16px/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;color:#e2e8f0;background:#0f172a}
main{max-width:440px;margin:0 auto}
h1{margin:0 0 24px;font-size:26px;font-weight:600}
fieldset{margin:0 0 20px;padding:0;border:0}
legend,.field{display:block;margin:0 0 8px;color:#94a3b8}
.plan{display:flex;gap:12px;align-items:center;margin:0 0 8px;padding:14px 16px;border:1px solid #334155;border-radius:8px;background:#1e293b;cursor:pointer}
.plan:has(:checked){border-color:#38bdf8}
.plan span{flex:1}
#quantity{width:110px;padding:10px 12px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:inherit;font:inherit}
button{display:block;width:100%;margin:24px 0 16px;padding:12px;border:0;border-radius:8px;background:#38bdf8;color:#0f172a;font:inherit;font-weight:600;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
:focus-visible{outline:2px solid #38bdf8;outline-offset:2px}
</style>
</head>
<body>
<main>
<h1>Buy Modulus</h1>
<form id="buy" data-config="${escapeAttribute(JSON.stringify(config))}">
<fieldset id="plans"><legend>Licence</legend></fieldset>
<label class="field" for="quantity">Number of PCs</label>
<input id="quantity" type="number" min="1" max="100" step="1" value="1" required>
<button type="submit" disabled>Continue to payment</button>
</form>
<p id="status" role="status"></p>
</main>
<script src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>
<script src="/buy.js"></script>
</body>
</html>`;

interface PaddleJs {
  Environment: { set(name: "sandbox"): void };
  Initialize(options: { token: string; eventCallback(event: { name?: string }): void }): void;
  PricePreview(request: { items: { priceId: string; quantity: number }[] }): Promise<{
    data: { details: { lineItems: { formattedUnitTotals: { total: string } }[] } };
  }>;
  Checkout: { open(options: { items: { priceId: string; quantity: number }[] }): void };
}

/** Runs in the browser; sent as text, so it can use nothing from this module. */
export function buyScript(): void {
  const form = document.getElementById("buy") as HTMLFormElement;
  const plans = document.getElementById("plans") as HTMLElement;
  const status = document.getElementById("status") as HTMLElement;
  const quantity = document.getElementById("quantity") as HTMLInputElement;
  const button = form.querySelector("button") as HTMLButtonElement;
  const config = JSON.parse(form.dataset.config ?? "{}") as BuyConfig;
  const paddle = (window as unknown as { Paddle?: PaddleJs }).Paddle;
  if (!paddle) {
    status.textContent = "The payment page couldn't load. Check the connection and reload.";
    return;
  }
  const names = [
    ["perpetual", "One-off purchase", ""],
    ["monthly", "Monthly subscription", " a month"],
    ["yearly", "Yearly subscription", " a year"],
  ] as const;
  const costs = new Map<string, { element: HTMLElement; suffix: string }>();
  for (const [plan, name, suffix] of names) {
    const priceId = config.prices[plan];
    if (!priceId) continue;
    const label = document.createElement("label");
    label.className = "plan";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "price";
    radio.value = priceId;
    radio.checked = costs.size === 0;
    const text = document.createElement("span");
    text.textContent = name;
    const cost = document.createElement("strong");
    label.append(radio, text, cost);
    plans.append(label);
    costs.set(priceId, { element: cost, suffix });
  }

  if (config.environment === "sandbox") paddle.Environment.set("sandbox");
  paddle.Initialize({
    token: config.clientToken,
    eventCallback: (event) => {
      if (event.name === "checkout.completed") {
        status.textContent =
          "Thank you. Your licence codes are on their way to the email you entered.";
      } else if (event.name === "checkout.error") {
        status.textContent = "The payment couldn't be started. Try again in a few minutes.";
      }
    },
  });
  // Asked for one by one, because a checkout cannot mix monthly and yearly prices.
  for (const [priceId, { element, suffix }] of costs) {
    paddle.PricePreview({ items: [{ priceId, quantity: 1 }] }).then(
      (preview) => {
        const line = preview.data.details.lineItems[0];
        if (line) element.textContent = `${line.formattedUnitTotals.total}${suffix}`;
      },
      () => undefined,
    );
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const priceId = new FormData(form).get("price");
    if (typeof priceId !== "string") return;
    status.textContent = "";
    paddle.Checkout.open({ items: [{ priceId, quantity: quantity.valueAsNumber }] });
  });
  button.disabled = false;
}
