import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createLicenceGate, type GateEnv } from "@/lib/licence/gate";
import { sealMark, sealStateMac, sealUsage } from "@/lib/licence/policy";
import { parsePositiveInt32 } from "@/lib/parse-int32";
import { todoEvents } from "@/modules/calendar-sync/todo-events";
import { buildLocationHref, parseLocationFromHref } from "@/modules/cross-links/schemas/location";
import { centsFromDb, microsFromDb } from "@/modules/financials/calc/money";
import {
  businessCase,
  deliveryForecast,
  parseSeries,
} from "@/modules/financials/calc/project-analysis";
import { addWorkingDays, pert } from "@/modules/financials/calc/project-math";
import { daysBetween } from "@/modules/governance/domain/tolerance-calc";
import { scheduleAnalysis } from "@/modules/key-deliverables/schemas/critical-path";
import { buildWbs, type WbsItem } from "@/modules/key-deliverables/schemas/wbs";
import {
  cascadeScheduleChecked,
  hasCoupledCycle,
  linkRefusal,
  type WbsLink,
} from "@/modules/key-deliverables/schemas/wbs-dependencies";
import { planWbs } from "@/modules/key-deliverables/transfer/planner";
import { canvasGaps } from "@/modules/requirements/canvas/gaps";
import { bandsInView, type LaneBand } from "@/modules/requirements/canvas/lane-bands";
import { canvasClusters, focusTrace } from "@/modules/requirements/canvas/scale";
import type { CanvasItem, CanvasLink } from "@/modules/requirements/schemas/canvas";
import { planRequirements } from "@/modules/requirements/transfer/planner";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("parsePositiveInt32", () => {
  it("accepts strictly positive 32-bit integers and rejects overflows or junk", () => {
    expect(parsePositiveInt32("1")).toBe(1);
    expect(parsePositiveInt32("2147483647")).toBe(2_147_483_647);
    expect(parsePositiveInt32("0")).toBeNull();
    expect(parsePositiveInt32("-4")).toBeNull();
    expect(parsePositiveInt32("2147483648")).toBeNull();
    expect(parsePositiveInt32("9999999999")).toBeNull();
    expect(parsePositiveInt32("12abc")).toBeNull();
    expect(parsePositiveInt32("1.5")).toBeNull();
    expect(parsePositiveInt32("")).toBeNull();
    expect(parsePositiveInt32(null)).toBeNull();
  });
});

describe("WBS coupled cycle detection and critical path safety (REL-SQL-02)", () => {
  const item = (id: number, parentId: number | null, start: string, end: string): WbsItem => ({
    id,
    parentId,
    name: `Item ${id}`,
    sortOrder: id,
    start: d(start),
    end: d(end),
    requestedDate: null,
    actualDate: null,
    status: null,
    priority: null,
    color: null,
    isMilestone: false,
    assigneeNames: null,
    assignees: [],
    requirements: [],
    budget: null,
    note: null,
    rowVer: 1,
  });

  const link = (id: number, predecessorId: number, successorId: number): WbsLink => ({
    id,
    predecessorId,
    successorId,
    type: "FS",
    lagDays: 0,
    rowVer: 1,
  });

  it("refuses cross-branch cycles (A1 -> B with B1 -> A) while allowing sibling links", () => {
    const items = [
      item(1, null, "2026-01-01", "2026-01-10"), // A
      item(2, 1, "2026-01-01", "2026-01-05"), // A1
      item(3, 1, "2026-01-06", "2026-01-10"), // A2
      item(4, null, "2026-01-11", "2026-01-20"), // B
      item(5, 4, "2026-01-11", "2026-01-15"), // B1
    ];
    const wbs = buildWbs(items);
    const existing = [link(1, 2, 4)]; // A1 -> B

    // B1 -> A creates coupled cycle A1 -> B (down to B1) -> A (down to A1)
    expect(linkRefusal(wbs, existing, 5, 1)).toBe("cycle");
    expect(hasCoupledCycle(wbs, [...existing, link(2, 5, 1)])).toBe(true);

    // Sibling link A1 -> A2 stays legal
    expect(linkRefusal(wbs, existing, 2, 3)).toBeNull();
    expect(hasCoupledCycle(wbs, [...existing, link(2, 2, 3)])).toBe(false);
  });

  it("terminates with bounded floats on cyclic graphs in scheduleAnalysis and reports non-convergence in cascade (AUD-REL-H6, AUD-REL-L4)", () => {
    const items = [
      item(1, null, "2026-01-01", "2026-01-05"),
      item(2, null, "2026-01-06", "2026-01-10"),
      item(3, null, "2026-01-20", "2026-01-25"),
    ];
    const cyclic = [link(1, 1, 2), link(2, 2, 1)];
    const analysis = scheduleAnalysis(buildWbs(items), cyclic);
    expect(analysis.items.get(1)!.totalFloatDays).toBeGreaterThanOrEqual(-15);
    expect(analysis.items.get(2)!.totalFloatDays).toBeGreaterThanOrEqual(-15);
    expect(analysis.items.get(1)!.lateFinish.getUTCFullYear()).toBe(2026);
    expect(analysis.items.get(3)!.totalFloatDays).toBe(0);
    expect(cascadeScheduleChecked(items, cyclic).converged).toBe(false);
  });

  it("does not mark feasible SS cyclic loops critical when they have slack", () => {
    const items = [
      item(1, null, "2026-01-10", "2026-01-10"),
      item(2, null, "2026-01-10", "2026-01-10"),
      item(3, null, "2026-01-20", "2026-01-20"),
    ];
    const ssLoop: WbsLink[] = [
      { ...link(1, 1, 2), type: "SS" },
      { ...link(2, 2, 1), type: "SS" },
    ];
    const analysis = scheduleAnalysis(buildWbs(items), ssLoop);
    expect([...analysis.itemIds]).toEqual([3]);
    expect(analysis.linkIds.size).toBe(0);
  });
});

describe("Canvas graph algorithms (REL-DOM-01)", () => {
  const mkItem = (id: number, type: CanvasItem["Type"] = "FR"): CanvasItem => ({
    Kind: "Requirement",
    ItemId: id,
    Ref: `R-${id}`,
    Title: `Req ${id}`,
    Summary: null,
    Type: type,
    ParentId: null,
    Status: null,
    OnCanvas: true,
    X: id * 10,
    Y: 0,
    IsCollapsed: false,
  });

  const mkLink = (up: number, down: number): CanvasLink => ({
    UpstreamKind: "Requirement",
    UpstreamId: up,
    DownstreamId: down,
    LinkStatus: "Active",
    RowVer: 1,
  });

  it("handles a 25-layer diamond DAG in linear time without exponential blowup", () => {
    const items: CanvasItem[] = [mkItem(1)];
    const links: CanvasLink[] = [];
    let prevA = 1;
    let prevB = 1;
    let nextId = 2;
    for (let layer = 0; layer < 25; layer += 1) {
      const a = nextId++;
      const b = nextId++;
      items.push(mkItem(a), mkItem(b));
      links.push(mkLink(prevA, a), mkLink(prevA, b));
      if (prevB !== prevA) links.push(mkLink(prevB, a), mkLink(prevB, b));
      prevA = a;
      prevB = b;
    }
    const start = performance.now();
    const trace = focusTrace("Requirement:1", links, Infinity);
    const clusters = canvasClusters(items, links);
    const elapsed = performance.now() - start;
    expect(trace.keys.size).toBe(items.length);
    expect(clusters.size).toBe(items.length);
    expect(elapsed).toBeLessThan(500);
  });

  it("computes canvasGaps accurately on cyclic links without premature false memoization", () => {
    const items = [mkItem(1, "FR"), mkItem(2, "FR"), mkItem(3, "TC")];
    // 1 <-> 2 cycle, and 2 -> 3 (TC); both 1 and 2 are covered by 3.
    const links = [mkLink(1, 2), mkLink(2, 1), mkLink(2, 3)];
    const gaps = canvasGaps(items, links);
    expect(gaps.get("Requirement:1")?.missingTest).toBe(false);
    expect(gaps.get("Requirement:2")?.missingTest).toBe(false);
    expect(gaps.get("Requirement:3")?.missingTest).toBe(false);
  });

  it("drives bandsInView from explicit node assignment when provided", () => {
    const bands: LaneBand[] = [
      { cluster: "lane-1", name: "First", top: 0, bottom: 100, left: 0, right: 200 },
      { cluster: "lane-2", name: "Second", top: 300, bottom: 400, left: 0, right: 200 },
    ];
    // Node physically sits at y = 5000 (outside band geometry) but is assigned to lane-2.
    const shown = bandsInView(bands, [{ id: "Requirement:9", x: 0, y: 5000 }], {
      "Requirement:9": "lane-2",
    });
    expect(shown.map((b) => b.cluster)).toEqual(["lane-2"]);
  });
});

describe("Projectless whiteboard cross-links (REL-DOM-02)", () => {
  it("parses and builds /whiteboard without a project id", () => {
    const parsed = parseLocationFromHref("/whiteboard", "?board=12");
    expect(parsed).toEqual({
      moduleKey: "whiteboard",
      projectId: null,
      entityId: 12,
      subEntityId: null,
      anchorKind: "page",
      anchorKey: null,
    });
    expect(buildLocationHref(parsed!)).toBe("/whiteboard?board=12");
  });
});

describe("Project math, money, and calendar calculations (REL-DOM-04 + PR #79/#81)", () => {
  it("solves high IRR (>1000%), long 100-period streams, and zero-outlay payback", () => {
    // -100 outlay returning 2000 in year 1 => IRR = 1900%
    const high = businessCase({ initial: 100, rate: 10, flows: [2000] });
    expect(high.irr).not.toBeNull();
    expect(high.irr!).toBeCloseTo(1900, 1);

    // 100-period stream without overflow at low negative grid points
    const longFlows = Array.from({ length: 100 }, () => 15);
    const longRes = businessCase({ initial: 100, rate: 10, flows: longFlows });
    expect(longRes.npv).not.toBeNull();
    expect(longRes.irr).not.toBeNull();
    expect(longRes.irr!).toBeCloseTo(15, 0);

    // Zero outlay is repaid immediately (0 years)
    expect(businessCase({ initial: 0, rate: 5, flows: [100] }).paybackYears).toBe(0);
  });

  it("handles reversed target dates and holidays in deliveryForecast", () => {
    const reversed = deliveryForecast({
      velocity: 20,
      backlog: 100,
      sprintWeeks: 2,
      start: "2026-11-20",
      target: "2026-11-01",
    });
    expect(reversed.weeksAvailable).toBeNull();
    expect(reversed.requiredVelocity).toBeNull();

    const withHoliday = deliveryForecast({
      velocity: 10,
      backlog: 10,
      sprintWeeks: 1,
      start: "2026-11-09", // Monday, 5 working days => normally Fri Nov 13
      holidayDates: ["2026-11-11"],
    });
    expect(new Date(withHoliday.finishMs!).toISOString().slice(0, 10)).toBe("2026-11-16");
  });

  it("rejects negative PERT sd, advances weekend days=0, and parses series strictly", () => {
    const inv = pert({ optimistic: 10, mostLikely: 8, pessimistic: 4 });
    expect(inv.inverted).toBe(true);
    expect(inv.sd).toBeNull();

    expect(addWorkingDays({ start: "2026-11-07", days: 0 }).date).toBe("2026-11-09");
    expect(parseSeries("6, --5, ., 4.5, -1, abc")).toEqual([6, 4.5, -1]);
  });

  it("converts large SQL decimals and scientific notation to bigint without float drift or recursion overflow (AUD-REL-C6, AUD-REL-L4)", () => {
    expect(centsFromDb("99999999999999.99")).toBe(9_999_999_999_999_999n);
    expect(centsFromDb("-1234.50")).toBe(-123_450n);
    expect(centsFromDb("1.005")).toBe(101n);
    expect(centsFromDb(1e21)).toBe(100_000_000_000_000_000_000_000n);
    expect(centsFromDb("1e21")).toBe(100_000_000_000_000_000_000_000n);
    expect(centsFromDb("-1.23e4")).toBe(-1_230_000n);
    expect(microsFromDb("0.056879")).toBe(56_879n);
    expect(microsFromDb("1.000000")).toBe(1_000_000n);
    expect(microsFromDb("5e-7")).toBe(1n);
    expect(() => centsFromDb("")).toThrow(RangeError);
    expect(() => centsFromDb("   ")).toThrow(RangeError);
    expect(() => microsFromDb("")).toThrow(RangeError);
    expect(() => centsFromDb(Number.NaN)).toThrow(RangeError);
    expect(() => centsFromDb(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => centsFromDb("1e9999")).toThrow(RangeError);
  });

  it("counts governance tolerance daysBetween in UTC calendar days", () => {
    expect(daysBetween(d("2026-03-07"), d("2026-03-10"))).toBe(3);
  });

  it("omits closed recurring parent to-dos from exported calendar events", () => {
    const events = todoEvents({
      todos: [
        {
          todoItemId: 42,
          projectId: null,
          title: "Done series",
          status: "Completed",
          priority: null,
          assignee: null,
          assigneePersonId: null,
          noteLine: null,
          rowVer: 1,
          actorAccess: "Manager",
          alertDay: null,
          projectName: null,
          startDate: "2026-06-01",
          dueDate: null,
          slot: null,
          rule: {
            unit: "Day",
            every: 1,
            startTime: null,
            weekdays: null,
            monthMode: null,
            ordinal: null,
            weekday: null,
            endsOn: null,
            endsAfter: null,
            monthDay: null,
            scheduleBasis: "scheduled",
            weekendHandling: "allow",
            yearMonth: null,
            yearDay: null,
          },
        },
      ],
      occurrences: [],
      window: { from: "2026-06-01", to: "2026-06-05" },
      today: "2026-06-01",
      notWorked: new Set(),
      origin: null,
    });
    expect(events).toEqual([]);
  });
});

describe("Transfer planners (REL-DOM-05)", () => {
  it("allows un-milestoning with a date range and drops cross-branch cyclic WBS links", () => {
    const plan = planWbs({
      local: [
        {
          id: 1,
          uid: "a",
          parentUid: null,
          title: "A",
          requestedDate: null,
          startDate: "2026-01-01",
          deadline: "2026-01-01",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: true,
          budget: null,
          note: null,
          hasChildren: false,
          assigneeIds: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
        {
          id: 2,
          uid: "a1",
          parentUid: "a",
          title: "A1",
          requestedDate: null,
          startDate: "2026-01-01",
          deadline: "2026-01-05",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
          hasChildren: false,
          assigneeIds: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
        {
          id: 3,
          uid: "b",
          parentUid: null,
          title: "B",
          requestedDate: null,
          startDate: "2026-01-06",
          deadline: "2026-01-10",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
          hasChildren: true,
          assigneeIds: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
        {
          id: 4,
          uid: "b1",
          parentUid: "b",
          title: "B1",
          requestedDate: null,
          startDate: "2026-01-06",
          deadline: "2026-01-10",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
          hasChildren: false,
          assigneeIds: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
      ],
      localDependencies: [{ predecessorUid: "a1", successorUid: "b" }],
      entries: [
        {
          uid: "a",
          parentUid: null,
          title: "A",
          requestedDate: null,
          startDate: "2026-01-01",
          deadline: "2026-01-10",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
        },
      ],
      dependencies: [{ predecessorUid: "b1", successorUid: "a", type: "FS", lagDays: 0 }],
      priorities: [],
      statuses: [],
      exportedAtMs: 200,
    });

    // Un-milestoning with a multi-day range keeps its dates
    expect(plan.updates[0]?.endMilestone).toBe(true);
    expect(plan.updates[0]?.dates).toEqual({ startDate: "2026-01-01", deadline: "2026-01-10" });
    // Cross-branch cycle B1 -> A is dropped
    expect(plan.links).toEqual([]);
    expect(plan.report.dropped.total).toBe(1);
  });

  it("emits endMilestone even when importing children under an existing local milestone (AUD-REL-H9)", () => {
    const plan = planWbs({
      local: [
        {
          id: 1,
          uid: "m",
          parentUid: null,
          title: "Milestone",
          requestedDate: null,
          startDate: "2026-02-01",
          deadline: "2026-02-01",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: true,
          budget: null,
          note: null,
          hasChildren: false,
          assigneeIds: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
      ],
      localDependencies: [],
      entries: [
        {
          uid: "m",
          parentUid: null,
          title: "Milestone",
          requestedDate: null,
          startDate: "2026-02-01",
          deadline: "2026-02-05",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
        },
        {
          uid: "c1",
          parentUid: "m",
          title: "Child 1",
          requestedDate: null,
          startDate: "2026-02-01",
          deadline: "2026-02-05",
          actualDate: null,
          priority: null,
          status: null,
          color: null,
          isMilestone: false,
          budget: null,
          note: null,
        },
      ],
      dependencies: [],
      priorities: [],
      statuses: [],
      exportedAtMs: 200,
    });

    expect(plan.creates).toHaveLength(1);
    expect(plan.creates[0]?.uid).toBe("c1");
    expect(plan.updates.find((u) => u.uid === "m")?.endMilestone).toBe(true);
  });

  it("drops cyclic requirement links and preserves type on keptLocal rows", () => {
    const plan = planRequirements({
      local: [
        {
          id: 1,
          uid: "r1",
          parentUid: null,
          type: "FR",
          requirement: "Local R1",
          isMet: false,
          moscow: null,
          acceptanceCriteria: null,
          estimateDays: null,
          isDeleted: false,
          updatedAtMs: 500, // newer than export => keptLocal
          rowVer: 1,
        },
        {
          id: 2,
          uid: "r2",
          parentUid: null,
          type: "FR",
          requirement: "R2",
          isMet: false,
          moscow: null,
          acceptanceCriteria: null,
          estimateDays: null,
          isDeleted: false,
          updatedAtMs: 100,
          rowVer: 1,
        },
      ],
      localLinks: [{ uid: "r1", validatesUid: "r2" }],
      rules: [{ downstreamType: "FR", upstreamType: "FR" }],
      entries: [
        {
          uid: "r1",
          parentUid: null,
          type: "TC", // must NOT overwrite typeOf because r1 is keptLocal
          requirement: "Old R1",
          isMet: false,
          moscow: null,
          acceptanceCriteria: null,
          estimateDays: null,
          validatesUids: [],
        },
        {
          uid: "r2",
          parentUid: null,
          type: "FR",
          requirement: "R2",
          isMet: false,
          moscow: null,
          acceptanceCriteria: null,
          estimateDays: null,
          validatesUids: ["r1"], // would form cycle r1 -> r2 -> r1
        },
      ],
      exportedAtMs: 200,
    });

    expect(plan.updates).toEqual([]);
    expect(plan.report.keptLocal.total).toBe(1);
  });
});

describe("Licence gate RTC clock-skew healing (REL-DESK-01)", () => {
  it("allows a newer signed server check-in to heal forward RTC clock skew in gate.ts", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    const MACHINE = "a".repeat(64);
    const START = Date.UTC(2026, 6, 1);
    const LIC_ID = "L".repeat(22);
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const keys = {
      k1: publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
    };
    const signDoc = (body: Record<string, unknown>) => {
      const claims = {
        typ: "nonce" in body ? "checkin" : "licence",
        aud: "modulus-desktop",
        iss: "modulus-licence-service",
      };
      const payload = Buffer.from(JSON.stringify({ v: 1, ...claims, ...body })).toString(
        "base64url",
      );
      return {
        kid: "k1",
        payload,
        sig: sign(null, Buffer.from(payload, "ascii"), privateKey).toString("base64url"),
      };
    };

    const markKey = randomBytes(32);
    const env: GateEnv = { enforce: true, machineHash: MACHINE, keys, markKey };
    const licence = signDoc({
      licenceId: LIC_ID,
      kind: "trial",
      machineHash: MACHINE,
      startsAt: START,
      expiresAt: START + 14 * DAY,
      updatesUntil: null,
      usageLimitMs: 112 * 3600_000,
    });
    const checkIn = (serverTime: number) =>
      signDoc({
        licenceId: LIC_ID,
        machineHash: MACHINE,
        nonce: "n1",
        serverTime,
        usedMs: 0,
        licence,
      });

    // Step 1: Forward RTC jump made local mark 30 days in the future (expired)
    const skewedMark = sealMark(START + 30 * DAY, markKey);
    const initialUsage = sealUsage(LIC_ID, 0, markKey);
    let stored = {
      licence,
      checkIn: checkIn(START + DAY),
      mark: skewedMark,
      usage: initialUsage,
      stateMac: sealStateMac(LIC_ID, skewedMark, initialUsage, markKey),
    };
    const gate = createLicenceGate({
      env: () => env,
      read: async () => stored,
      wall: () => START + 2 * DAY,
    });
    expect(await gate()).toBe("expired");

    // Step 2: Newer signed server check-in at START + 2*DAY heals mark to authoritative serverTime
    const healedMark = sealMark(START + 2 * DAY, markKey);
    const usage = sealUsage(LIC_ID, 0, markKey);
    stored = {
      licence,
      checkIn: checkIn(START + 2 * DAY),
      mark: healedMark,
      usage,
      stateMac: sealStateMac(LIC_ID, healedMark, usage, markKey),
    };
    expect(await gate()).toBe("active");
  });
});
