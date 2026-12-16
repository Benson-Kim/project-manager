import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      cookieStore.has(name) ? { name, value: cookieStore.get(name)! } : undefined,
  }),
}));

import { dayInZone, wallClockInZone } from "../local-time";
import { parseViewerTimeZone, viewerToday } from "../viewer-day";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR = 3_600_000;
const NOW = new Date("2026-12-01T12:00:00Z");
const SRC = join(__dirname, "..", "..");

function offsetMs(zone: string, at: Date): number {
  const shifted = wallClockInZone(zone, at);
  return shifted ? shifted.getTime() - Math.floor(at.getTime() / 1000) * 1000 : 0;
}

function referenceDay(zone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

describe("a viewer-tz cookie value shape", () => {
  const refused = [
    "UTC\n",
    "UTC\r\n",
    "UTC%0A",
    "UTC%00",
    "%00UTC",
    "UTC\u0000",
    "Europe/Zürich",
    "５０",
    "Africa/Nairobi,Europe/Paris",
    "Africa/Nairobi;path=/",
    'Africa/Nairobi"',
    "<script>alert(1)</script>",
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    "Factory",
    "Etc/GMT+14",
    "Etc/GMT+15",
    "Etc/Unknown",
    "GMT+5",
    "UTC+5",
    "a".repeat(64),
    "a".repeat(65),
    "Africa/" + "a".repeat(60),
    "%252B0530",
    "%2e%2e%2fUTC",
    "Africa//Nairobi",
    "/Africa/Nairobi",
    "Africa/Nairobi/",
    " Africa/Nairobi",
    "Africa/Nairobi ",
    "+05:30",
  ];

  for (const raw of refused) {
    it(`is not a zone: ${JSON.stringify(raw.slice(0, 30))}`, () => {
      expect(parseViewerTimeZone(raw)).toBeNull();
    });
  }

  it("is decoded exactly once", () => {
    expect(parseViewerTimeZone("Africa%252FNairobi")).toBeNull();
    expect(parseViewerTimeZone("Africa%2FNairobi")).toBe("Africa/Nairobi");
  });

  it("names the same calendar day whatever the case of a real zone", () => {
    const canonical = dayInZone("Pacific/Kiritimati", NOW);
    for (const spelling of ["pacific/kiritimati", "PACIFIC/KIRITIMATI", "Pacific/Kiritimati"]) {
      const zone = parseViewerTimeZone(spelling);
      expect(zone).not.toBeNull();
      expect(dayInZone(zone, NOW)).toBe(canonical);
    }
  });

  it("only ever yields a zone whose clock a real PC can show (UTC-12 to UTC+14)", () => {
    const attempts = [
      "+2359",
      "-2359",
      "+1500",
      "-1300",
      "+1400",
      "-1200",
      "+14",
      "-12",
      "+0530",
      "Pacific/Kiritimati",
      "Etc/GMT+12",
      "Etc/GMT-14",
      "Pacific/Pago_Pago",
    ];
    for (const raw of attempts) {
      const zone = parseViewerTimeZone(raw);
      if (zone === null) continue;
      const shift = offsetMs(zone, NOW);
      expect(shift, `${raw} is ${shift / HOUR} h from UTC`).toBeGreaterThanOrEqual(-12 * HOUR);
      expect(shift, `${raw} is ${shift / HOUR} h from UTC`).toBeLessThanOrEqual(14 * HOUR);
    }
  });

  it("refuses an offset that no real zone has", () => {
    for (const raw of ["+2359", "-2359", "+1500", "-1300", "+2300", "-2300"]) {
      expect(parseViewerTimeZone(raw), raw).toBeNull();
    }
  });
});

describe("viewerToday with a cookie the viewer chose", () => {
  beforeEach(() => cookieStore.clear());

  it("falls back to the UTC day for every hostile value and never throws", async () => {
    const utc = NOW.toISOString().slice(0, 10);
    for (const raw of [
      "%",
      "%zz",
      "<img src=x onerror=1>",
      "a".repeat(4096),
      "../../x",
      "Factory",
      "",
      "\u0000",
    ]) {
      cookieStore.set("viewer-tz", raw);
      await expect(viewerToday(NOW)).resolves.toBe(utc);
    }
  });

  it("always answers in the YYYY-MM-DD shape that later reaches queries and PDFs", async () => {
    const stamps = [
      NOW,
      new Date("2026-12-31T23:59:59Z"),
      new Date("2027-01-01T00:00:00Z"),
      new Date("2024-02-29T23:30:00Z"),
      new Date("2026-03-08T07:00:00Z"),
      new Date("2026-11-01T06:00:00Z"),
    ];
    for (const raw of [
      "Pacific/Kiritimati",
      "Etc/GMT+12",
      "Pacific/Pago_Pago",
      "Pacific/Chatham",
      "UTC",
      "Asia/Kolkata",
    ]) {
      cookieStore.set("viewer-tz", raw);
      for (const at of stamps) {
        const day = await viewerToday(at);
        expect(day).toMatch(DAY);
        expect(day).toBe(referenceDay(raw, at));
      }
    }
  });

  it("is never reflected as anything but a day", async () => {
    cookieStore.set("viewer-tz", encodeURIComponent("<script>alert(1)</script>"));
    const day = await viewerToday(NOW);
    expect(day).toMatch(DAY);
    expect(day).not.toContain("<");
  });
});

describe("dayInZone against an independent reading of the calendar", () => {
  const zones = Intl.supportedValuesOf("timeZone");
  const instants = [
    "1850-06-15T12:00:00Z",
    "1969-12-31T23:59:59Z",
    "1970-01-01T00:00:00Z",
    "2000-02-29T23:59:59Z",
    "2026-03-08T06:59:59Z",
    "2026-03-08T07:00:00Z",
    "2026-03-29T00:59:59Z",
    "2026-03-29T01:00:00Z",
    "2026-04-05T14:59:59Z",
    "2026-10-04T15:00:00Z",
    "2026-11-01T05:59:59Z",
    "2026-11-01T06:00:00Z",
    "2026-12-31T10:00:00Z",
    "2026-12-31T10:00:01Z",
    "2200-01-01T00:00:00Z",
  ].map((s) => new Date(s));

  it("agrees across every zone the runtime knows, at DST edges, the date line and far past or future", () => {
    const wrong: string[] = [];
    for (const zone of zones) {
      for (const at of instants) {
        const got = dayInZone(zone, at);
        const want = referenceDay(zone, at);
        if (got !== want) wrong.push(`${zone} @ ${at.toISOString()}: ${got} != ${want}`);
      }
    }
    expect(wrong.slice(0, 10)).toEqual([]);
  });
});

describe("the cost of reading the cookie", () => {
  it("builds no formatter for a value whose shape is already wrong", () => {
    const Original = Intl.DateTimeFormat;
    const spy = vi.fn(function (this: unknown, ...args: ConstructorParameters<typeof Original>) {
      return new Original(...args);
    });
    Intl.DateTimeFormat = spy as unknown as typeof Intl.DateTimeFormat;
    try {
      for (const raw of [
        "a".repeat(5000),
        "../x",
        "UTC\n",
        "%",
        "<x>",
        "+05:30",
        "Europe/Zürich",
      ]) {
        parseViewerTimeZone(raw);
      }
      expect(spy).not.toHaveBeenCalled();
    } finally {
      Intl.DateTimeFormat = Original;
    }
  });

  it("stays cheap for many distinct well-shaped but unknown names", () => {
    const rounds = 2000;
    const started = performance.now();
    for (let i = 0; i < rounds; i++) parseViewerTimeZone(`Area/Name_${i}`);
    expect((performance.now() - started) / rounds).toBeLessThan(2);
  });

  it("does not grow the heap with distinct hostile values", () => {
    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 20000; i++) parseViewerTimeZone(`Zone/Hostile_${i}`);
    gc?.();
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(64 * 1024 * 1024);
  });
});

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "tests" || name === "node_modules") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

const posix = (file: string) => relative(SRC, file).split(sep).join("/");

describe("what the viewer's day may decide", () => {
  const files = sourceFiles(SRC);

  it("is read by display and export code only, never by auth, licence, trial or expiry code", () => {
    const readers = files
      .filter((f) => /viewer-day|viewerToday/.test(readFileSync(f, "utf8")))
      .map(posix)
      .filter((f) => f !== "lib/viewer-day.ts")
      .sort();
    expect(readers).toEqual(
      [
        "app/(app)/layout.tsx",
        "app/(app)/page.tsx",
        "app/(app)/projects/[id]/calendar/project-calendar-screen.tsx",
        "app/(app)/projects/[id]/deliverables/gantt/page.tsx",
        "app/(app)/projects/[id]/financials/[financialId]/pdf/route.ts",
        "app/(app)/projects/[id]/financials/financial-view.tsx",
        "app/(app)/projects/[id]/financials/project-math/page.tsx",
        "app/(app)/projects/[id]/governance/lessons/page.tsx",
        "app/(app)/projects/[id]/governance/reports/page.tsx",
        "app/(app)/projects/[id]/meetings/[meetingId]/page.tsx",
        "app/(app)/projects/[id]/page.tsx",
        "app/(app)/projects/[id]/requirements/pdf/route.ts",
        "app/(app)/projects/[id]/todos/export/ics/route.ts",
        "app/(app)/projects/[id]/todos/project-todos-screen.tsx",
        "app/(app)/projects/new/template/page.tsx",
        "app/(app)/reports/page.tsx",
        "app/(app)/settings/audit/[id]/page.tsx",
        "app/(app)/settings/audit/page.tsx",
        "app/(app)/settings/backup/page.tsx",
        "app/(app)/todo/export/ics/route.ts",
        "app/(app)/todo/todo-screen.tsx",
        "app/(print)/projects/[id]/meetings/[meetingId]/print/page.tsx",
        "modules/boards/actions/index.ts",
        "modules/boards/components/board-page.tsx",
        "modules/calendar-sync/two-way/person-time-zone.ts",
        "modules/financials/actions/index.ts",
        "modules/governance/components/governance-reports-hub.tsx",
        "modules/governance/components/lessons-log-view.tsx",
        "modules/governance/repository/portfolio-health.ts",
        "modules/key-deliverables/actions/index.ts",
        "modules/notes/queries/load-notebook-page-data.ts",
        "modules/todo-items/queries/load-todo-calendar.ts",
        "modules/todo-items/queries/load-todo-planner.ts",
        "modules/todo-items/repository/todo-items.ts",
      ].sort(),
    );
    for (const reader of readers) {
      expect(reader).not.toMatch(/licen[cs]e|trial|expir|auth|rbac|session|beta/i);
    }
  });

  it("is read from the cookie in one place on the server", () => {
    const named = files
      .filter(
        (f) =>
          readFileSync(f, "utf8").includes("VIEWER_TIME_ZONE_COOKIE") ||
          readFileSync(f, "utf8").includes('"viewer-tz"'),
      )
      .map(posix)
      .sort();
    expect(named).toEqual([
      "components/shell/viewer-time-zone.tsx",
      "lib/local-time.ts",
      "lib/viewer-day.ts",
    ]);
  });

  it("is never concatenated into SQL text", () => {
    for (const file of files.filter((f) => /todo-items/.test(f) && /repository/.test(f))) {
      const text = readFileSync(file, "utf8");
      expect(text, posix(file)).not.toMatch(/(SELECT|EXEC|INSERT|UPDATE)[^"'`\n]*\$\{[^}]*today/i);
    }
  });
});

describe("the shell's time-zone writer", () => {
  type Jar = { cookie: string; writes: string[] };

  async function mount(options: {
    jar: Map<string, string>;
    zone?: string;
    accept?: boolean;
    protocol?: string;
  }) {
    vi.resetModules();
    const refresh = vi.fn();
    const writes: string[] = [];
    vi.doMock("react", () => ({ useEffect: (fn: () => void) => fn() }));
    vi.doMock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
    vi.doMock("@/lib/local-time", async (importOriginal) => {
      const real = await importOriginal<typeof import("../local-time")>();
      return { ...real, resolveTimeZone: () => options.zone ?? "Africa/Nairobi" };
    });
    const doc: Jar = {
      get cookie() {
        return [...options.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      },
      set cookie(line: string) {
        writes.push(line);
        if (options.accept === false) return;
        const [pair] = line.split(";");
        const eq = pair.indexOf("=");
        options.jar.set(pair.slice(0, eq), pair.slice(eq + 1));
      },
      writes,
    };
    vi.stubGlobal("document", doc);
    vi.stubGlobal("location", { protocol: options.protocol ?? "http:" });
    const { ViewerTimeZone } = await import("@/components/shell/viewer-time-zone");
    ViewerTimeZone();
    return { refresh, writes };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.doUnmock("react");
    vi.doUnmock("next/navigation");
    vi.doUnmock("@/lib/local-time");
    vi.resetModules();
  });

  it("writes once on a new browser, refreshes once, and is quiet on the next load", async () => {
    const jar = new Map<string, string>();
    const first = await mount({ jar });
    expect(first.writes).toHaveLength(1);
    expect(first.refresh).toHaveBeenCalledTimes(1);
    const second = await mount({ jar });
    expect(second.writes).toHaveLength(0);
    expect(second.refresh).not.toHaveBeenCalled();
  });

  it("replaces a value it did not write, once", async () => {
    const jar = new Map([["viewer-tz", "garbage%"]]);
    const first = await mount({ jar });
    expect(first.refresh).toHaveBeenCalledTimes(1);
    const second = await mount({ jar });
    expect(second.refresh).not.toHaveBeenCalled();
  });

  it("does not refresh again and again when the browser refuses cookies", async () => {
    const jar = new Map<string, string>();
    const a = await mount({ jar, accept: false });
    expect(a.refresh.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("scopes the cookie to the whole site for a year, same-site only", async () => {
    const { writes } = await mount({ jar: new Map() });
    expect(writes[0]).toMatch(/; path=\//);
    expect(writes[0]).toMatch(/; max-age=31536000/);
    expect(writes[0]).toMatch(/; samesite=(lax|strict)/i);
    expect(writes[0]).not.toMatch(/domain=/i);
  });

  it("is marked Secure when the page is served over https", async () => {
    const { writes } = await mount({ jar: new Map(), protocol: "https:" });
    expect(writes[0]).toMatch(/; secure/i);
  });
});

describe("the service worker and an authenticated page that carries the viewer's day", () => {
  function worker() {
    const listeners = new Map<string, (event: unknown) => void>();
    const stored: string[] = [];
    const self = {
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
      location: { origin: "http://localhost:3000" },
    };
    const caches = {
      match: async () => undefined,
      open: async () => ({
        put: async (request: { url: string }) => {
          stored.push(request.url);
        },
      }),
    };
    let nextResponse: unknown;
    const fetch = async () => nextResponse;
    runInNewContext(readFileSync(join(SRC, "..", "public", "sw.js"), "utf8"), {
      self,
      URL,
      caches,
      fetch,
    });
    return {
      stored,
      async navigate(path: string, headers: Record<string, string>) {
        const response = {
          ok: true,
          headers: { get: (name: string) => headers[name] ?? headers[name.toLowerCase()] ?? null },
          clone: () => ({}),
        };
        nextResponse = response;
        let answer: Promise<unknown> | undefined;
        listeners.get("fetch")?.({
          request: { url: `http://localhost:3000${path}`, mode: "navigate", method: "GET" },
          respondWith: (p: Promise<unknown>) => {
            answer = p;
          },
        });
        await answer;
        await new Promise((r) => setTimeout(r, 0));
      },
    };
  }

  it("does not keep a page the server marked no-store", async () => {
    const w = worker();
    await w.navigate("/todo?view=calendar", {
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      "Content-Type": "text/html",
    });
    expect(w.stored).toEqual([]);
  });

  it("does not keep a downloaded report", async () => {
    const w = worker();
    await w.navigate("/projects/2/financials/9/pdf", {
      "Cache-Control": "no-store",
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="financials-9.pdf"',
    });
    expect(w.stored).toEqual([]);
  });
});

describe("the date printed on a report", () => {
  it("cannot break out of the PDF string it is written into", async () => {
    const { pdfString } = await import("../pdf");
    expect(pdfString("2026-12-01) Tj 0 0 m (")).toBe("(2026-12-01\\) Tj 0 0 m \\()");
    expect(pdfString("a\u0000b\nc")).toBe("(a b c)");
  });
});
