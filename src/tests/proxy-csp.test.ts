import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Guardrail (docs/SECURITY.md, STANDARDS §4): React's development build needs
 * eval(), so the CSP allows 'unsafe-eval' in development ONLY. Shipping it to
 * production would defeat nonce + strict-dynamic, so that must fail loudly.
 */
async function scriptSrcFor(nodeEnv: string): Promise<string> {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.resetModules();
  const { proxy } = await import("../proxy");
  const response = await proxy(new NextRequest("https://example.test/"));
  const csp = response.headers.get("content-security-policy") ?? "";
  const directive = csp
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("script-src"));
  expect(directive, `no script-src in CSP: ${csp}`).toBeDefined();
  return directive as string;
}

describe("proxy CSP", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("allows unsafe-eval in development (React dev build requires it)", async () => {
    expect(await scriptSrcFor("development")).toContain("'unsafe-eval'");
  });

  it.each(["production", "test"])("never allows unsafe-eval in %s", async (env) => {
    expect(await scriptSrcFor(env)).not.toContain("'unsafe-eval'");
  });

  it("keeps nonce and strict-dynamic in production", async () => {
    const directive = await scriptSrcFor("production");
    expect(directive).toMatch(/'nonce-[^']+'/);
    expect(directive).toContain("'strict-dynamic'");
  });

  it("never emits Strict-Transport-Security over local HTTP", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_URL", "http://127.0.0.1:3000");
    vi.resetModules();
    const { proxy } = await import("../proxy");
    const response = await proxy(new NextRequest("http://127.0.0.1:3000/login"));
    expect(response.headers.get("strict-transport-security")).toBeNull();
    expect(response.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9_.-]{8,64}$/);
  });

  it("echoes a valid caller correlation id on X-Request-Id", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { proxy } = await import("../proxy");
    const response = await proxy(
      new NextRequest("https://example.test/login", {
        headers: { "x-request-id": "corr-id-98765432" },
      }),
    );
    expect(response.headers.get("x-request-id")).toBe("corr-id-98765432");
  });
});
