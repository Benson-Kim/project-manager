import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import * as staticInfo from "next/dist/build/analysis/get-page-static-info";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { resetRateLimits } from "@/lib/rate-limit";

const mockGetSession = vi.hoisted(() => vi.fn());
const mockListCrossLinks = vi.hoisted(() => vi.fn());
const mockListPageNotes = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/provider", () => ({
  auth: { getSession: mockGetSession },
}));

vi.mock("@/modules/cross-links/repository/cross-links", () => ({
  listCrossLinksForLocation: mockListCrossLinks,
}));

vi.mock("@/modules/cross-links/repository/page-notes", () => ({
  listPageNotesForLocation: mockListPageNotes,
}));

import * as routeModule from "@/app/api/cross-links/stickies/route";
import { GET } from "@/app/api/cross-links/stickies/route";
import { listCrossLinksInput } from "@/modules/cross-links/schemas/cross-link";
import { config } from "@/proxy";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const get = (query: string, headers: Record<string, string> = {}) =>
  GET(new Request(`http://localhost:3000/api/cross-links/stickies?${query}`, { headers }));

const OK_QUERY = "moduleKey=board&projectId=9&entityId=5";

const user = { userId: 4, username: "contrib", role: "User" };

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  delete process.env.RATE_LIMIT_ACTIONS_PER_MINUTE;
  delete process.env.RATE_LIMIT_READS_PER_MINUTE;
  mockGetSession.mockResolvedValue(user);
  mockListCrossLinks.mockResolvedValue([]);
  mockListPageNotes.mockResolvedValue([]);
});

describe("method surface", () => {
  it("exports a GET handler and no other HTTP method", () => {
    const methods = Object.keys(routeModule).filter((key) => /^[A-Z]+$/.test(key));
    expect(methods).toEqual(["GET"]);
  });

  it("is rendered per request, never statically", () => {
    expect(routeModule.dynamic).toBe("force-dynamic");
  });
});

describe("authentication and authorisation", () => {
  it("answers 401 to a caller with no session, before any quota or read", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await get(OK_QUERY);
    expect(res.status).toBe(401);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
    expect(mockListPageNotes).not.toHaveBeenCalled();
  });

  it("a request that fakes the prefetch headers still needs a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await get(OK_QUERY, { purpose: "prefetch", "next-router-prefetch": "1" });
    expect(res.status).toBe(401);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("answers 403 to a role the policy does not know, and reads nothing", async () => {
    mockGetSession.mockResolvedValue({ userId: 4, username: "x", role: "Retired" });
    const res = await get(OK_QUERY);
    expect(res.status).toBe(403);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("does not spend quota for a caller who is not signed in", async () => {
    mockGetSession.mockResolvedValue(null);
    process.env.RATE_LIMIT_READS_PER_MINUTE = "1";
    await get(OK_QUERY);
    await get(OK_QUERY);
    mockGetSession.mockResolvedValue(user);
    expect((await get(OK_QUERY)).status).toBe(200);
  });

  it("takes the actor from the session, never from the request", async () => {
    const res = await get(`${OK_QUERY}&userId=99&actorUserId=99&createdBy=99&role=Admin`, {
      "x-user-id": "99",
      "x-forwarded-user": "99",
    });
    expect(res.status).toBe(200);
    const location = { moduleKey: "board", projectId: 9, entityId: 5 };
    expect(mockListCrossLinks).toHaveBeenCalledWith(location, 4);
    expect(mockListPageNotes).toHaveBeenCalledWith(location, 4);
  });

  it("answers a project the actor cannot open exactly like an empty location", async () => {
    const empty = await get("moduleKey=board&projectId=1&entityId=1");
    const alsoEmpty = await get("moduleKey=board&projectId=2147483647&entityId=2147483647");
    expect(alsoEmpty.status).toBe(empty.status);
    expect(await alsoEmpty.json()).toEqual(await empty.json());
  });
});

describe("rate limiting", () => {
  it("answers 429 over the quota, never reads, and says when to retry", async () => {
    process.env.RATE_LIMIT_READS_PER_MINUTE = "2";
    expect((await get(OK_QUERY)).status).toBe(200);
    expect((await get(OK_QUERY)).status).toBe(200);
    mockListCrossLinks.mockClear();
    const res = await get(OK_QUERY);
    expect(res.status).toBe(429);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
    const retryAfter = Number(res.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60).toBe(true);
  });

  it("keeps one user's quota apart from another's", async () => {
    process.env.RATE_LIMIT_READS_PER_MINUTE = "1";
    expect((await get(OK_QUERY)).status).toBe(200);
    expect((await get(OK_QUERY)).status).toBe(429);
    mockGetSession.mockResolvedValue({ ...user, userId: 5 });
    expect((await get(OK_QUERY)).status).toBe(200);
  });

  it("does not let page-load reads spend the budget that saves need", async () => {
    process.env.RATE_LIMIT_ACTIONS_PER_MINUTE = "3";
    const { takeUserSlot } = await import("@/lib/rate-limit");
    for (let i = 0; i < 10; i++) await get(OK_QUERY);
    expect(takeUserSlot("actions", user.userId).allowed).toBe(true);
  });
});

describe("response headers", () => {
  const cases: Array<[string, () => Promise<Response>]> = [
    ["200", () => get(OK_QUERY)],
    ["400", () => get("moduleKey=nope")],
    [
      "401",
      () => {
        mockGetSession.mockResolvedValue(null);
        return get(OK_QUERY);
      },
    ],
    [
      "403",
      () => {
        mockGetSession.mockResolvedValue({ userId: 4, username: "x", role: "Retired" });
        return get(OK_QUERY);
      },
    ],
  ];

  it.each(cases)("a %s answer is JSON and never cacheable", async (_label, run) => {
    const res = await run();
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("cache-control") ?? "absent").toMatch(/no-store/);
  });

  it("sends no CORS grant", async () => {
    const res = await get(OK_QUERY, { origin: "https://evil.example" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });
});

describe("error bodies", () => {
  it("never echoes the offending input", async () => {
    const res = await get("moduleKey=%3Cscript%3Ealert(1)%3C%2Fscript%3E&projectId=1%27--");
    const text = await res.text();
    expect(res.status).toBe(400);
    expect(text).not.toMatch(/script|alert|--|issues|path|zod/i);
  });

  it("turns a failing database read into a JSON refusal without internals", async () => {
    mockListCrossLinks.mockRejectedValue(
      new Error("Login failed for user 'sa' on SQLSERVER01\\SQLEXPRESS at C:\\app\\db.ts:44"),
    );
    const res = await get(OK_QUERY).catch((error: unknown) => error);
    expect(res).toBeInstanceOf(Response);
    const response = res as Response;
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toMatch(/sa'|SQLSERVER|SQLEXPRESS|db\.ts|stack/i);
    expect(JSON.parse(text)).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
  });

  it("maps a proc's row-access refusal to a 403, not a framework 500", async () => {
    mockListPageNotes.mockRejectedValue(new AppError("FORBIDDEN_ROW", "no access to row 77"));
    const res = await get(OK_QUERY).catch((error: unknown) => error);
    expect(res).toBeInstanceOf(Response);
    const response = res as Response;
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain("77");
  });
});

describe("query fuzz corpus", () => {
  const rejected: Array<[string, string]> = [
    ["empty module", "moduleKey="],
    ["missing module", "projectId=1"],
    ["case-folded module", "moduleKey=BOARD"],
    ["padded module", "moduleKey=board%20"],
    ["nul in module", "moduleKey=board%00"],
    ["path in module", "moduleKey=../board"],
    ["query char in module", "moduleKey=board%26projectId%3D1"],
    ["cyrillic o in module", "moduleKey=b%D0%BEard"],
    ["quote in module", "moduleKey=board%27--"],
    ["semicolon in module", "moduleKey=board%3B"],
    ["proto key", "moduleKey=__proto__"],
    ["constructor key", "moduleKey=constructor"],
    ["toString key", "moduleKey=toString"],
    ["hasOwnProperty key", "moduleKey=hasOwnProperty"],
    ["array syntax module", "moduleKey[]=board"],
    ["json module", "moduleKey=%7B%22a%22%3A1%7D"],
    ["very long module", `moduleKey=${"a".repeat(100_000)}`],
    ["whitespace id", "moduleKey=board&projectId=%20"],
    ["zero project", "moduleKey=board&projectId=0"],
    ["negative project", "moduleKey=board&projectId=-1"],
    ["negative zero project", "moduleKey=board&projectId=-0"],
    ["fraction project", "moduleKey=board&projectId=1.5"],
    ["Infinity project", "moduleKey=board&projectId=Infinity"],
    ["negative Infinity project", "moduleKey=board&projectId=-Infinity"],
    ["NaN project", "moduleKey=board&projectId=NaN"],
    ["overflow to Infinity", "moduleKey=board&projectId=1e400"],
    ["unsafe integer", "moduleKey=board&projectId=9007199254740993"],
    ["huge integer", "moduleKey=board&projectId=99999999999999999999"],
    ["null word", "moduleKey=board&projectId=null"],
    ["undefined word", "moduleKey=board&projectId=undefined"],
    ["list id", "moduleKey=board&projectId=1,2"],
    ["sql in id", "moduleKey=board&projectId=1%20OR%201%3D1"],
    ["zero entity", "moduleKey=board&entityId=0"],
    ["negative entity", "moduleKey=board&entityId=-5"],
    ["nan entity", "moduleKey=board&entityId=abc"],
  ];

  it.each(rejected)("rejects %s with 400 and reads nothing", async (_label, query) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
    expect(mockListPageNotes).not.toHaveBeenCalled();
  });

  const beyondSqlInt: Array<[string, string]> = [
    ["project just over INT", "moduleKey=board&projectId=2147483648"],
    ["entity just over INT", "moduleKey=board&entityId=2147483648"],
    ["project 3e9", "moduleKey=board&projectId=3000000000"],
    ["largest safe integer", `moduleKey=board&projectId=${Number.MAX_SAFE_INTEGER}`],
  ];

  it.each(beyondSqlInt)("rejects %s before it reaches the proc parameter", async (_l, query) => {
    const res = await get(query);
    expect(res.status).toBe(400);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it("the schema itself bounds ids to SQL INT", () => {
    const parsed = listCrossLinksInput.safeParse({
      moduleKey: "board",
      projectId: 3_000_000_000,
      entityId: null,
    });
    expect(parsed.success).toBe(false);
  });

  const accepted: Array<[string, string, unknown]> = [
    ["canonical ids", OK_QUERY, { moduleKey: "board", projectId: 9, entityId: 5 }],
    [
      "page level",
      "moduleKey=dashboard",
      { moduleKey: "dashboard", projectId: null, entityId: null },
    ],
    [
      "empty ids mean page level",
      "moduleKey=board&projectId=&entityId=",
      { moduleKey: "board", projectId: null, entityId: null },
    ],
    [
      "INT maximum",
      "moduleKey=board&projectId=2147483647",
      { moduleKey: "board", projectId: 2147483647, entityId: null },
    ],
    [
      "unknown params ignored",
      `${OK_QUERY}&__proto__=x&constructor=y&extra[]=1`,
      { moduleKey: "board", projectId: 9, entityId: 5 },
    ],
  ];

  it.each(accepted)("accepts %s", async (_label, query, expected) => {
    const res = await get(query);
    expect(res.status).toBe(200);
    expect(mockListCrossLinks).toHaveBeenCalledWith(expected, 4);
  });

  const nonCanonical: Array<[string, string]> = [
    ["exponent", "moduleKey=board&projectId=1e3"],
    ["hex", "moduleKey=board&projectId=0x10"],
    ["binary", "moduleKey=board&projectId=0b11"],
    ["plus sign", "moduleKey=board&projectId=%2B7"],
    ["padded", "moduleKey=board&projectId=%207%20"],
    ["trailing zero fraction", "moduleKey=board&projectId=7.0"],
    ["leading zeros", "moduleKey=board&projectId=007"],
  ];

  it.each(nonCanonical)("rejects the non-canonical numeral: %s", async (_label, query) => {
    expect((await get(query)).status).toBe(400);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });

  it.each([
    ["duplicate project", "moduleKey=board&projectId=1&projectId=2"],
    ["duplicate module", "moduleKey=board&moduleKey=dashboard"],
    ["duplicate entity", "moduleKey=board&entityId=1&entityId=2"],
  ])("rejects a repeated key (%s) instead of silently taking the first", async (_l, query) => {
    expect((await get(query)).status).toBe(400);
    expect(mockListCrossLinks).not.toHaveBeenCalled();
  });
});

describe("proxy and edge", () => {
  const [matcher] = (
    staticInfo as unknown as {
      getMiddlewareMatchers(m: unknown, c: object): Array<{ regexp: string }>;
    }
  ).getMiddlewareMatchers(config.matcher, {});
  const proxied = (path: string) => new RegExp(matcher!.regexp).test(path);

  it("covers the stickies route, the due-alerts route and the Auth.js routes", () => {
    expect(proxied("/api/cross-links/stickies")).toBe(true);
    expect(proxied("/api/due-alerts")).toBe(true);
    expect(proxied("/api/auth/session")).toBe(true);
  });

  it("opens without a session only the sign-in, the two calendar feeds and the app shell files", () => {
    const proxy = read("src/proxy.ts");
    const list = proxy.match(/const PUBLIC_PATHS = \[([^\]]*)\]/);
    const paths = [...(list?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toEqual([
      "/login",
      "/api/auth",
      "/api/calendar-feed",
      "/api/health",
      "/calendar/feed",
      "/manifest.webmanifest",
      "/sw.js",
      "/favicon.ico",
    ]);
    expect(proxied("/api/calendar-feed/abc")).toBe(true);
    expect(proxied("/calendar/feed/abc")).toBe(true);
  });

  it("lets a client skip the gate with no header it can set", () => {
    const entry = (config.matcher as Array<{ missing?: Array<{ key: string }> }>)[0]!;
    const skippable = (entry.missing ?? []).map((m) => m.key.toLowerCase());
    expect(skippable).not.toContain("purpose");
    expect(skippable).not.toContain("next-router-prefetch");
  });

  it("keeps framing, scripts and connections locked down", () => {
    const proxy = read("src/proxy.ts");
    expect(proxy).toContain("frame-ancestors 'none'");
    expect(proxy).toContain("connect-src 'self'");
    expect(proxy).toContain("object-src 'none'");
    expect(proxy).not.toMatch(/script-src[^\n]*unsafe-inline/);
    const next = read("next.config.ts");
    expect(next).toContain('"X-Frame-Options", value: "DENY"');
    expect(next).toContain('"X-Content-Type-Options", value: "nosniff"');
    expect(next).not.toMatch(/Access-Control-Allow/i);
  });

  it("emits no CORS grant anywhere in the app's own source", () => {
    const offenders = walk(join(ROOT, "src"), (file) => /\.(ts|tsx)$/.test(file))
      .filter((file) => !file.includes(`${join("src", "tests")}`) && !/\.test\.tsx?$/.test(file))
      .filter((file) => /Access-Control-Allow/i.test(readFileSync(file, "utf8")))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it("the service worker never answers or stores an /api request", () => {
    const sw = read("public/sw.js");
    const guard = sw.indexOf('url.pathname.startsWith("/api/")');
    const firstRespond = sw.indexOf("respondWith");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(firstRespond);
    expect(sw).not.toMatch(/PRECACHE_URLS = \[[^\]]*api/);
  });
});

describe("route inventory", () => {
  const apiRoot = join(ROOT, "src", "app", "api");
  const routes = walk(apiRoot, (file) => /route\.ts$/.test(file));

  const GATES = [
    "auth.getSession",
    "fileRoute",
    "hasDispatchToken",
    "hasSweepToken",
    "resolveCalendarFeedToken(token)",
    "export const { GET, POST } = handlers",
  ];

  it("finds the routes this audit knows about", () => {
    expect(routes.map((r) => relative(apiRoot, r).split("\\").join("/")).sort()).toEqual([
      "auth/[...nextauth]/route.ts",
      "calendar-feed/[token]/route.ts",
      "calendar-sync/callback/route.ts",
      "cross-links/stickies/route.ts",
      "due-alerts/route.ts",
      "edit-sessions/release/route.ts",
      "files/[id]/route.ts",
      "files/route.ts",
      "health/route.ts",
      "internal/calendar-sync/run/route.ts",
      "internal/files/sweep/route.ts",
      "internal/todo-alerts/dispatch/route.ts",
      "projects/[id]/calendar.ics/route.ts",
      "projects/[id]/governance/reports/[reportId]/docx/route.ts",
      "projects/[id]/governance/reports/[reportId]/pdf/route.ts",
      "projects/[id]/section-markers/route.ts",
      "projects/[id]/transfer/[module]/route.ts",
    ]);
  });

  it.each(
    routes
      .filter((r) => relative(apiRoot, r).split("\\").join("/") !== "health/route.ts")
      .map((r) => [relative(ROOT, r).split("\\").join("/"), r]),
  )("%s authenticates inside its own handler", (_name, file) => {
    const source = readFileSync(file as string, "utf8");
    expect(GATES.some((gate) => source.includes(gate))).toBe(true);
  });

  it("every GET handler that returns per-user JSON from /api sets no-store", () => {
    const feedAnswers = read("src/modules/calendar-sync/feed-route.ts");
    expect(feedAnswers.match(/new Response\(/g)).toHaveLength(1);
    expect(feedAnswers).toMatch(
      /new Response\("Not found", \{\s*status: 404,\s*headers: \{ \.\.\.NO_STORE/,
    );
    expect(feedAnswers).toMatch(/import \{[^}]*\bNO_STORE\b[^}]*\} from "@\/lib\/http-replies"/);
    const missing = routes
      .filter((file) =>
        /cross-links|due-alerts|calendar-feed|calendar-sync|calendar\.ics|edit-sessions/.test(file),
      )
      .filter((file) => {
        const source = readFileSync(file, "utf8");
        const shared =
          /import \{[^}]*\bNO_STORE\b[^}]*\} from "@\/lib\/http-replies"/.test(source) &&
          /headers: NO_STORE\b/.test(source);
        const feed = /\banswerFeed\(request,/.test(source) && !/new Response\(/.test(source);
        return !shared && !feed && !/no-store/.test(source) && !/files\/http/.test(source);
      })
      .map((file) => relative(ROOT, file).split("\\").join("/"));
    expect(missing).toEqual([]);
  });
});

describe("client host", () => {
  const host =
    read("src/modules/cross-links/components/cross-link-context-host.tsx") +
    "\n" +
    read("src/modules/cross-links/components/use-cross-link-location.ts");

  it("builds the query with URLSearchParams and never concatenates raw values", () => {
    expect(host).toContain("new URLSearchParams({ moduleKey: query.moduleKey })");
    expect(host).not.toMatch(/stickies\?[^`'"]*\$\{(?!params\.toString\(\))/);
  });

  it("reads with credentials-default same-origin fetch and no-store", () => {
    expect(host).toContain('cache: "no-store"');
    expect(host).not.toMatch(/credentials:\s*"include"/);
    expect(host).not.toMatch(/mode:\s*"no-cors"/);
  });

  it("does not render page-note or link text through raw HTML", () => {
    expect(host).not.toContain("dangerouslySetInnerHTML");
  });
});

function walk(dir: string, keep: (file: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, keep));
    else if (keep(full)) out.push(full);
  }
  return out;
}
