import { describe, expect, it } from "vitest";
import {
  addCard,
  computeLanes,
  LANE_NAME_MAX,
  moveCard,
  NO_LANES,
  startLane,
  type SwimLanes,
} from "../canvas/swimlanes";
import {
  canvasSummarySchema,
  parseSwimLanes,
  SWIM_LANE_MAX,
  setCanvasLanesInput,
  swimLanesSchema,
  type CanvasItem,
  type CanvasLink,
} from "../schemas/canvas";

const item = (id: number, over: Partial<CanvasItem> = {}) =>
  ({
    Kind: "Requirement",
    ItemId: id,
    Ref: `FR-${id}`,
    Type: "FR",
    Title: `Item ${id}`,
    Summary: null,
    Status: null,
    ParentId: null,
    OnCanvas: true,
    X: 0,
    Y: 0,
    IsCollapsed: false,
    ...over,
  }) as CanvasItem;

const link = (up: number, down: number) =>
  ({
    UpstreamKind: "Requirement",
    UpstreamId: up,
    DownstreamId: down,
    LinkStatus: "Active",
    RowVer: 0,
  }) as CanvasLink;

const state = (over: Partial<SwimLanes> = {}): SwimLanes => ({
  lanes: [
    { id: "lane-1", name: "One" },
    { id: "lane-2", name: "Two" },
  ],
  assignment: { "Requirement:1": "lane-1", "Requirement:2": "lane-2" },
  issued: 2,
  ...over,
});

const accepts = (value: unknown) => swimLanesSchema.safeParse(value).success;

const omit = (value: object, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

describe("swimLanesSchema", () => {
  it("accepts every state the model builds, so a save never fails on its own output", () => {
    const computed = computeLanes([item(1), item(2), item(3)], [link(1, 2)]);
    const split = startLane(computed, item(2));
    const merged = moveCard(split, "Requirement:3", split.lanes[0]!.id);
    const added = addCard(NO_LANES, item(9), []);
    for (const each of [NO_LANES, computed, split, merged, added]) {
      expect(accepts(each)).toBe(true);
    }
  });

  it("keeps a lane name at the model's own limit and trims it", () => {
    const lanes = [{ id: "lane-1", name: "  Billing  " }];
    expect(swimLanesSchema.parse(state({ lanes, assignment: {}, issued: 1 })).lanes[0]?.name).toBe(
      "Billing",
    );
    const at = (name: string) =>
      accepts(state({ lanes: [{ id: "lane-1", name }], assignment: {}, issued: 1 }));
    expect(at("x".repeat(LANE_NAME_MAX))).toBe(true);
    expect(at("x".repeat(LANE_NAME_MAX + 1))).toBe(false);
    expect(at("   ")).toBe(false);
  });

  it("refuses two lanes with one id", () => {
    const lanes = [
      { id: "lane-1", name: "A" },
      { id: "lane-1", name: "B" },
    ];
    expect(accepts(state({ lanes, assignment: {}, issued: 2 }))).toBe(false);
  });

  it("refuses a card in a lane that does not exist", () => {
    expect(accepts(state({ assignment: { "Requirement:1": "lane-7" } }))).toBe(false);
    expect(accepts(state({ assignment: { "Requirement:1": "lane-2" } }))).toBe(true);
  });

  it("refuses a counter behind the lanes or a lane id ahead of the counter", () => {
    expect(accepts(state({ issued: 1 }))).toBe(false);
    expect(accepts(state({ issued: 2 }))).toBe(true);
    const ahead = [
      { id: "lane-1", name: "A" },
      { id: "lane-9", name: "B" },
    ];
    expect(accepts(state({ lanes: ahead, assignment: {}, issued: 2 }))).toBe(false);
    expect(accepts(state({ lanes: ahead, assignment: {}, issued: 9 }))).toBe(true);
  });

  it("lets a lane id that is not a counted one through, as it can never be issued again", () => {
    const lanes = [{ id: "custom", name: "A" }];
    expect(accepts(state({ lanes, assignment: { "Wbs:4": "custom" }, issued: 1 }))).toBe(true);
  });

  it("takes only a requirement or a WBS card key, whole", () => {
    const keyed = (key: string) => accepts(state({ assignment: { [key]: "lane-1" } }));
    expect(keyed("Wbs:12")).toBe(true);
    for (const bad of ["Project:1", "Requirement:abc", "Requirement:", "requirement:1", "1"]) {
      expect(keyed(bad), bad).toBe(false);
    }
    expect(keyed("Requirement:12345678901")).toBe(false);
  });

  it("drops a __proto__ key instead of letting it reach the model", () => {
    const sent = JSON.parse(
      '{"lanes":[{"id":"lane-1","name":"A"}],"assignment":{"__proto__":"lane-1","Wbs:1":"lane-1"},"issued":1}',
    );
    const read = swimLanesSchema.parse(sent);
    expect(Object.getOwnPropertyNames(read.assignment)).toEqual(["Wbs:1"]);
  });

  it("refuses a missing part or a part of the wrong kind", () => {
    const whole = state();
    for (const part of ["lanes", "assignment", "issued"] as const) {
      expect(accepts(omit(whole, part)), part).toBe(false);
    }
    expect(accepts({ ...whole, issued: "2" })).toBe(false);
    expect(accepts({ ...whole, issued: 2.5 })).toBe(false);
    expect(accepts({ ...whole, issued: -1 })).toBe(false);
    expect(accepts({ ...whole, lanes: {} })).toBe(false);
    expect(accepts(null)).toBe(false);
    expect(accepts([])).toBe(false);
  });

  it("is bounded in lanes and in cards", () => {
    const lanes = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `lane-${i + 1}`, name: `L${i + 1}` }));
    expect(accepts({ lanes: lanes(SWIM_LANE_MAX), assignment: {}, issued: SWIM_LANE_MAX })).toBe(
      true,
    );
    expect(
      accepts({ lanes: lanes(SWIM_LANE_MAX + 1), assignment: {}, issued: SWIM_LANE_MAX + 1 }),
    ).toBe(false);
    const cards = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`Requirement:${i + 1}`, "lane-1"]));
    const one = { lanes: lanes(1), issued: 1 };
    expect(accepts({ ...one, assignment: cards(SWIM_LANE_MAX) })).toBe(true);
    expect(accepts({ ...one, assignment: cards(SWIM_LANE_MAX + 1) })).toBe(false);
  });
});

describe("parseSwimLanes", () => {
  it("reads what was stored", () => {
    const stored = state();
    expect(parseSwimLanes(JSON.stringify(stored))).toEqual(stored);
  });

  it("reads no lanes as none", () => {
    expect(parseSwimLanes(null)).toBeNull();
  });

  it("answers null instead of throwing for a document it cannot trust", () => {
    const broken = [
      "",
      "{",
      "not json",
      "null",
      "[]",
      "42",
      '"lanes"',
      "{}",
      JSON.stringify({ ...state(), assignment: { "Requirement:1": "lane-8" } }),
      JSON.stringify({ ...state(), issued: 0 }),
    ];
    for (const json of broken) expect(() => parseSwimLanes(json), json).not.toThrow();
    for (const json of broken) expect(parseSwimLanes(json), json).toBeNull();
  });
});

describe("setCanvasLanesInput", () => {
  const base = { canvasId: 4, rowVer: 17, lanes: state() };

  it("takes the lanes, or an explicit null to leave swim lane mode", () => {
    expect(setCanvasLanesInput.safeParse(base).success).toBe(true);
    expect(setCanvasLanesInput.safeParse({ ...base, lanes: null }).success).toBe(true);
  });

  it("never reads an omitted lanes as leaving swim lane mode", () => {
    const without = omit(base, "lanes");
    expect(setCanvasLanesInput.safeParse(without).success).toBe(false);
    expect(setCanvasLanesInput.safeParse({ ...base, lanes: undefined }).success).toBe(false);
  });

  it("needs the canvas and the RowVer it was read at", () => {
    const withoutVer = omit(base, "rowVer");
    const withoutCanvas = omit(base, "canvasId");
    expect(setCanvasLanesInput.safeParse(withoutVer).success).toBe(false);
    expect(setCanvasLanesInput.safeParse(withoutCanvas).success).toBe(false);
    expect(setCanvasLanesInput.safeParse({ ...base, canvasId: 0 }).success).toBe(false);
    expect(setCanvasLanesInput.safeParse({ ...base, rowVer: -1 }).success).toBe(false);
  });

  it("refuses lanes that break the stored shape", () => {
    const lanes = state({ assignment: { "Requirement:1": "lane-9" } });
    expect(setCanvasLanesInput.safeParse({ ...base, lanes }).success).toBe(false);
  });

  it("drops a key the caller should not set, so it stays out of the stored document", () => {
    const parsed = setCanvasLanesInput.parse({
      ...base,
      projectId: 99,
      lanes: { ...base.lanes, extra: true },
    });
    expect(parsed).not.toHaveProperty("projectId");
    expect(parsed.lanes).not.toHaveProperty("extra");
  });
});

describe("canvasSummarySchema", () => {
  const row = {
    RequirementCanvasId: 8,
    Name: "A",
    KeyDeliverableId: null,
    NodeCount: 0,
    RowVer: "7",
    LanesJson: null,
  };

  it("carries the lanes document, or null when the canvas is not in swim lane mode", () => {
    expect(canvasSummarySchema.parse(row).LanesJson).toBeNull();
    const json = JSON.stringify(state());
    expect(canvasSummarySchema.parse({ ...row, LanesJson: json }).LanesJson).toBe(json);
  });

  it("refuses a row from a proc that does not answer LanesJson at all", () => {
    const old = omit(row, "LanesJson");
    expect(canvasSummarySchema.safeParse(old).success).toBe(false);
  });
});
