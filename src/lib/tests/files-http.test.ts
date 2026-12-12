import { afterEach, describe, expect, it } from "vitest";
import { downloadHeaders, isSameOrigin, json } from "../files/http";

const headers = (h: Record<string, string>) => new Headers(h);

describe("isSameOrigin (STANDARDS §4 CSRF for mutating Route Handlers)", () => {
  afterEach(() => {
    delete process.env.TRUSTED_PROXY_COUNT;
    delete process.env.AUTH_URL;
  });

  it.each([
    [{ origin: "https://pm.example", host: "pm.example", "sec-fetch-site": "same-origin" }],
    [{ origin: "https://pm.example", host: "pm.example" }],
    [{ origin: "https://PM.EXAMPLE:443", host: "pm.example" }],
    [{ origin: "http://127.0.0.1:51234", host: "127.0.0.1:51234" }],
    [{ host: "pm.example", "sec-fetch-site": "same-origin" }],
  ])("allows %j", (h) => {
    expect(isSameOrigin(headers(h))).toBe(true);
  });

  it("ignores x-forwarded-host unless TRUSTED_PROXY_COUNT is a strict positive integer", () => {
    const proxied = headers({
      origin: "https://pm.example",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "pm.example",
    });
    expect(isSameOrigin(proxied)).toBe(false);
    process.env.TRUSTED_PROXY_COUNT = "0";
    expect(isSameOrigin(proxied)).toBe(false);
    process.env.TRUSTED_PROXY_COUNT = "1abc";
    expect(isSameOrigin(proxied)).toBe(false);
    process.env.TRUSTED_PROXY_COUNT = "1";
    expect(isSameOrigin(proxied)).toBe(true);
  });

  it("handles multi-hop x-forwarded-host, empty headers, and scheme verification", () => {
    process.env.TRUSTED_PROXY_COUNT = "2";
    expect(
      isSameOrigin(
        headers({
          origin: "https://pm.example",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "evil.example, pm.example, pm.example",
          "x-forwarded-proto": "http, https, https",
        }),
      ),
    ).toBe(true);

    // Spoofed rightmost proxy-absent chain or empty segment fails closed
    expect(
      isSameOrigin(
        headers({
          origin: "https://pm.example",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "",
        }),
      ),
    ).toBe(false);
    expect(
      isSameOrigin(
        headers({
          origin: "https://pm.example",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "pm.example, ",
        }),
      ),
    ).toBe(false);

    // Scheme mismatch on x-forwarded-proto or AUTH_URL fails closed when Sec-Fetch-Site is absent
    expect(
      isSameOrigin(
        headers({
          origin: "http://pm.example",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "pm.example",
          "x-forwarded-proto": "https, https",
        }),
      ),
    ).toBe(false);

    process.env.AUTH_URL = "https://pm.example";
    expect(
      isSameOrigin(
        headers({
          origin: "http://pm.example",
          host: "127.0.0.1:3000",
          "x-forwarded-host": "pm.example",
        }),
      ),
    ).toBe(false);
  });

  it.each([
    [{ origin: "https://evil.example", host: "pm.example" }],
    [{ origin: "https://pm.example", host: "pm.example", "sec-fetch-site": "cross-site" }],
    [{ origin: "https://pm.example", host: "pm.example", "sec-fetch-site": "same-site" }],
    [{ origin: "https://pm.example.evil", host: "pm.example" }],
    [{ origin: "null", host: "pm.example" }],
    [{ origin: "https://pm.example" }],
    [{ host: "pm.example" }],
    [{ host: "pm.example", "sec-fetch-site": "none" }],
  ])("refuses %j", (h) => {
    expect(isSameOrigin(headers(h))).toBe(false);
  });
});

describe("response headers (ADR-0026 §3)", () => {
  it("answers JSON that is never cached or sniffed", async () => {
    const res = json({ ok: true }, 201);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("makes every stored file a sandboxed, uncached download", () => {
    const h = downloadHeaders({ fileName: "Plan.pdf", contentType: "application/pdf", size: 42 });
    expect(h).toMatchObject({
      "Content-Type": "application/pdf",
      "Content-Length": "42",
      "Accept-Ranges": "none",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
    });
    expect(h["Content-Disposition"]).toMatch(/^attachment; filename="Plan\.pdf"/);
  });
});
