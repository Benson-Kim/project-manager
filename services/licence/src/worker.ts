import { adminHtml, adminStyle } from "./admin-page";
import { adminScript } from "./admin-script";
import { buyHtml, buyScript } from "./buy-page";
import { ed25519Signer, fromBase64Url } from "./crypto";
import { D1Store, type D1Like } from "./d1-store";
import { createHandler, type HandlerDeps } from "./handler";
import { paddleApi, parsePrices } from "./paddle";
import type { Mailer, PurchaseMailer } from "./ports";
import { PurchaseService } from "./purchases";
import { CODE_LIFETIME, DEFAULT_TRIAL, LicenceService, type TrialTerms } from "./service";

export interface Env {
  DB: D1Like;
  SIGNING_KEY_PKCS8: string;
  SIGNING_KID: string;
  ADMIN_TOKEN: string;
  ADMIN_READ_TOKEN?: string;
  MAIL_API_KEY: string;
  MAIL_FROM: string;
  MAIL_ENDPOINT?: string;
  STRICT_CF_IP?: string;
  PADDLE_ENVIRONMENT?: string;
  PADDLE_PRICES?: string;
  PADDLE_CLIENT_TOKEN?: string;
  PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PURCHASE_CODE_KEY?: string;
  TRIAL_DAYS?: string;
  TRIAL_HOURS?: string;
}

type Handler = (request: Request) => Promise<Response>;

const MAIL_TIMEOUT = 8000;
const PRUNE_AFTER = 26 * 60 * 60 * 1000;

export function httpMailer(env: Env): Mailer & PurchaseMailer {
  const endpoint = env.MAIL_ENDPOINT ?? "https://api.resend.com/emails";
  if (!endpoint.startsWith("https://")) throw new Error("MAIL_ENDPOINT must use https");
  const send = async (email: string, subject: string, text: string) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.MAIL_API_KEY}`,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(MAIL_TIMEOUT),
      body: JSON.stringify({ from: env.MAIL_FROM, to: [email], subject, text }),
    });
    try {
      if (!response.ok) throw new Error(`mail ${response.status}`);
    } finally {
      await response.body?.cancel().catch(() => undefined);
    }
  };
  return {
    sendCode: (email, code) =>
      send(
        email,
        "Your Modulus trial code",
        `Your code is ${code}. It expires in ${CODE_LIFETIME / 60_000} minutes. If you did not ask for it, you can ignore this email.`,
      ),
    sendLicences: (email, kind, codes) =>
      send(
        email,
        codes.length === 1 ? "Your Modulus licence code" : "Your Modulus licence codes",
        [
          codes.length === 1
            ? "Thank you for buying Modulus. Your licence code is:"
            : `Thank you for buying Modulus. Here are your ${codes.length} licence codes, one for each PC:`,
          codes.join("\n"),
          "To activate a PC, open Licence in Modulus, enter a code and choose Activate.",
          kind === "subscription"
            ? "Each PC needs to go online from time to time so your subscription can renew on it."
            : "Keep this email: a code works again on the same PC if you reinstall Modulus.",
        ].join("\n\n"),
      ),
  };
}

const asScript = (run: () => void) => `{const __name=(f)=>f;(${run.toString()})();}`;

/** Selling is off until it is set up; half a setup is an error, not a quiet "off". */
export function paddleSetup(env: Env, mailer: PurchaseMailer): HandlerDeps["paddle"] {
  const environment = env.PADDLE_ENVIRONMENT;
  if (!environment) return undefined;
  if (environment !== "sandbox" && environment !== "live") {
    throw new Error("PADDLE_ENVIRONMENT must be sandbox or live");
  }
  const need = (value: string | undefined, name: string): string => {
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const codeKey = need(env.PURCHASE_CODE_KEY, "PURCHASE_CODE_KEY");
  if (codeKey.length < 32) throw new Error("PURCHASE_CODE_KEY is too short");
  const clientToken = need(env.PADDLE_CLIENT_TOKEN, "PADDLE_CLIENT_TOKEN");
  if (!clientToken.startsWith(environment === "live" ? "live_" : "test_")) {
    throw new Error("PADDLE_CLIENT_TOKEN is not for this environment");
  }
  const prices = parsePrices(need(env.PADDLE_PRICES, "PADDLE_PRICES"));
  return {
    purchases: new PurchaseService({
      store: new D1Store(env.DB),
      api: paddleApi(environment, need(env.PADDLE_API_KEY, "PADDLE_API_KEY")),
      mailer,
      prices,
      codeKey,
    }),
    webhookSecret: need(env.PADDLE_WEBHOOK_SECRET, "PADDLE_WEBHOOK_SECRET"),
    buyPage: {
      html: buyHtml({ environment, clientToken, prices }),
      script: asScript(buyScript),
    },
  };
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * The trial's calendar length and hours of use. Left out, 14 days and 112 hours; set them on a
 * separate test worker to try a short trial. A value that is not a positive number is an error.
 */
export function trialTerms(env: Pick<Env, "TRIAL_DAYS" | "TRIAL_HOURS">): TrialTerms {
  const read = (raw: string | undefined, name: string, unit: number, most: number) => {
    if (raw === undefined || raw.trim() === "") return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value > most) {
      throw new Error(`${name} must be a number above 0 and at most ${most}`);
    }
    return Math.round(value * unit);
  };
  return {
    lengthMs: read(env.TRIAL_DAYS, "TRIAL_DAYS", DAY, 365) ?? DEFAULT_TRIAL.lengthMs,
    usageLimitMs: read(env.TRIAL_HOURS, "TRIAL_HOURS", HOUR, 8760) ?? DEFAULT_TRIAL.usageLimitMs,
  };
}

async function build(env: Env): Promise<Handler> {
  const signer = await ed25519Signer(env.SIGNING_KID, fromBase64Url(env.SIGNING_KEY_PKCS8));
  const mailer = httpMailer(env);
  const service = new LicenceService({
    store: new D1Store(env.DB),
    mailer,
    clock: { now: () => Date.now() },
    signer,
    trial: trialTerms(env),
  });
  return createHandler({
    service,
    adminToken: env.ADMIN_TOKEN,
    readToken: env.ADMIN_READ_TOKEN,
    strictClientIp: env.STRICT_CF_IP === "1" || env.STRICT_CF_IP === "true",
    log: (event) => console.log(JSON.stringify(event)),
    adminPage: { html: adminHtml, style: adminStyle, script: asScript(adminScript) },
    paddle: paddleSetup(env, mailer),
  });
}

let ready: Promise<Handler> | undefined;

const worker = {
  async fetch(request: Request, env: Env): Promise<Response> {
    ready ??= build(env).catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
    return (await ready)(request);
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await new D1Store(env.DB).prune(Date.now() - PRUNE_AFTER);
  },
};

export default worker;
