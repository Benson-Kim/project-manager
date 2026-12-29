import { hmacSha256Hex, sameSecret } from "./crypto";

const SIGNATURE_AGE = 60_000;
const API_TIMEOUT = 4000;

export type PaddleEnvironment = "sandbox" | "live";
export type Plan = "perpetual" | "monthly" | "yearly";
export type PaddlePrices = Partial<Record<Plan, string>>;

const PLANS: readonly Plan[] = ["perpetual", "monthly", "yearly"];
const PRICE_ID = /^pri_[a-z0-9]{26}$/;

/** Checks `ts=...;h1=...`, where h1 is an HMAC of `ts:body`; several h1 appear while a secret rotates. */
export async function verifyPaddleSignature(
  raw: string,
  header: string | null,
  secret: string,
  now: number,
): Promise<boolean> {
  if (!header || header.length > 1024 || !secret) return false;
  const parts = header.split(";").map((part) => part.trim().split("="));
  const ts = parts.find(([name]) => name === "ts")?.[1] ?? "";
  if (!/^\d{1,12}$/.test(ts) || Math.abs(now - Number(ts) * 1000) > SIGNATURE_AGE) return false;
  const expected = await hmacSha256Hex(secret, `${ts}:${raw}`);
  for (const [name, value] of parts) {
    if (name === "h1" && value && (await sameSecret(value, expected))) return true;
  }
  return false;
}

export function parsePrices(raw: string): PaddlePrices {
  const value = JSON.parse(raw) as unknown;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("PADDLE_PRICES must be a JSON object");
  }
  const entries = Object.entries(value);
  for (const [plan, id] of entries) {
    if (!PLANS.includes(plan as Plan) || typeof id !== "string" || !PRICE_ID.test(id)) {
      throw new Error(`PADDLE_PRICES has a bad entry: ${plan}`);
    }
  }
  if (entries.length === 0) throw new Error("PADDLE_PRICES is empty");
  return Object.fromEntries(entries) as PaddlePrices;
}

export interface PaddleApi {
  customerEmail(customerId: string): Promise<string>;
  /** The subscription as it is now, so late or reordered events cannot bring back an old state. */
  subscription(subscriptionId: string): Promise<unknown>;
}

export function paddleApi(environment: PaddleEnvironment, apiKey: string): PaddleApi {
  const base = environment === "live" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
  const get = async (path: string): Promise<unknown> => {
    const response = await fetch(`${base}${path}`, {
      headers: { authorization: `Bearer ${apiKey}`, "paddle-version": "1" },
      signal: AbortSignal.timeout(API_TIMEOUT),
    });
    if (!response.ok) throw new Error(`paddle ${response.status}`);
    return ((await response.json()) as { data?: unknown }).data;
  };
  return {
    async customerEmail(customerId) {
      const customer = (await get(`/customers/${encodeURIComponent(customerId)}`)) as {
        email?: unknown;
      } | null;
      if (typeof customer?.email !== "string") throw new Error("paddle customer has no email");
      return customer.email;
    },
    subscription: (id) => get(`/subscriptions/${encodeURIComponent(id)}`),
  };
}
