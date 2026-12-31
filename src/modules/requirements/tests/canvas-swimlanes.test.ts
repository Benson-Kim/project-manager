import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import {
  addCard,
  computeLanes,
  lanesKey,
  laneCards,
  moveCard,
  reconcile,
  removeCard,
  renameLane,
  startLane,
  UNLINKED_LANE,
} from "../canvas/swimlanes";
import { laneBands, placeNewCards } from "../canvas/lane-bands";
import { LANE_HEADER_BLOCK, layoutLanes } from "../canvas/lane-layout";
import { NODE_HEIGHT, NODE_WIDTH } from "../canvas/layout";
import type { CanvasItem, CanvasLink } from "../schemas/canvas";

const item = (id: number, type: CanvasItem["Type"] = "FR", over: Partial<CanvasItem> = {}) =>
  ({
    Kind: type === "WBS" ? "Wbs" : "Requirement",
    ItemId: id,
    Ref: `${type}-${id}`,
    Type: type,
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

const link = (up: number, down: number, kind: CanvasLink["UpstreamKind"] = "Requirement") =>
  ({
    UpstreamKind: kind,
    UpstreamId: up,
    DownstreamId: down,
    LinkStatus: "Active",
    RowVer: 0,
  }) as CanvasLink;

const shared = messages.requirements.canvas.swimLanes.unlinked;

const key = (id: number, kind = "Requirement") => `${kind}:${id}`;
const sizes = (state: ReturnType<typeof computeLanes>) =>
  state.lanes.map((lane) => Object.values(state.assignment).filter((id) => id === lane.id).length);

describe("computeLanes", () => {
  it("gathers the cards that link to nothing into one lane", () => {
    const state = computeLanes([item(1), item(2)], []);
    expect(state.lanes.map((lane) => lane.name)).toEqual([shared]);
    expect(state.assignment[key(1)]).toBe(UNLINKED_LANE);
    expect(state.assignment[key(2)]).toBe(UNLINKED_LANE);
  });

  it("keeps the shared lane last, after every lane of linked cards", () => {
    const state = computeLanes([item(1), item(2), item(7, "WBS"), item(5)], [link(1, 2)]);
    expect(state.lanes.map((lane) => lane.name)).toEqual(["FR-1 Item 1", shared]);
    expect(state.assignment[key(5)]).toBe(state.assignment[key(7, "Wbs")]);
  });

  it("puts everything linked together in one lane, however the links run", () => {
    const state = computeLanes(
      [item(1), item(2), item(3), item(4), item(5)],
      [link(1, 2), link(3, 2), link(4, 5)],
    );
    expect(sizes(state)).toEqual([3, 2]);
    expect(state.assignment[key(1)]).toBe(state.assignment[key(3)]);
  });

  it("ignores links to cards off the canvas, self links and loops", () => {
    const state = computeLanes(
      [item(1), item(2), item(3, "FR", { OnCanvas: false })],
      [link(1, 3), link(2, 2), link(1, 2), link(2, 1), link(9, 1)],
    );
    expect(sizes(state)).toEqual([2]);
    expect(state.assignment[key(3)]).toBeUndefined();
  });

  it("names a lane after its WBS item and puts those lanes first", () => {
    const state = computeLanes([item(1), item(2), item(7, "WBS"), item(5)], [link(7, 2, "Wbs")]);
    expect(state.lanes.map((lane) => lane.name)).toEqual(["WBS-7 Item 7", shared]);
    expect(state.assignment[key(2)]).toBe(state.assignment[key(7, "Wbs")]);
    expect(state.assignment[key(1)]).not.toBe(state.assignment[key(2)]);
  });

  it("does not let a WBS item draw two unlinked requirements into one lane", () => {
    const state = computeLanes(
      [item(1), item(2), item(7, "WBS")],
      [link(7, 1, "Wbs"), link(7, 2, "Wbs")],
    );
    expect(state.assignment[key(7, "Wbs")]).toBe(state.assignment[key(1)]);
    expect(state.assignment[key(2)]).not.toBe(state.assignment[key(1)]);
    expect(sizes(state)).toEqual([2, 1]);
  });

  it("keeps many WBS items over many requirements from collapsing into one lane", () => {
    const requirements = [1, 2, 3, 4, 5, 6].map((id) => item(id));
    const wbs = [7, 8, 9].map((id) => item(id, "WBS"));
    const links = [
      link(1, 2),
      link(3, 4),
      link(5, 6),
      ...wbs.flatMap((each) => requirements.map((req) => link(each.ItemId, req.ItemId, "Wbs"))),
    ];
    const state = computeLanes([...requirements, ...wbs], links);
    expect(state.lanes).toHaveLength(3);
    expect(state.assignment[key(1)]).toBe(state.assignment[key(2)]);
    expect(state.assignment[key(3)]).not.toBe(state.assignment[key(1)]);
    expect(state.assignment[key(5)]).not.toBe(state.assignment[key(3)]);
    for (const each of wbs) {
      expect(state.assignment[key(each.ItemId, "Wbs")]).toBe(state.assignment[key(1)]);
    }
  });

  it("gathers WBS items with no requirement on the canvas into the shared lane", () => {
    const state = computeLanes(
      [item(1, "FR", { OnCanvas: false }), item(7, "WBS"), item(8, "WBS")],
      [link(7, 1, "Wbs")],
    );
    expect(state.lanes.map((lane) => lane.name)).toEqual([shared]);
    expect(sizes(state)).toEqual([2]);
  });

  it("orders lanes the same way for the same cards in any order", () => {
    const cards = [item(10), item(2), item(33)];
    expect(computeLanes([...cards].reverse(), []).lanes.map((lane) => lane.name)).toEqual(
      computeLanes(cards, []).lanes.map((lane) => lane.name),
    );
  });
});

describe("lane edits", () => {
  const start = computeLanes([item(1), item(2), item(3)], [link(1, 2)]);

  it("moves a card and drops the lane it emptied", () => {
    const alone = start.assignment[key(3)];
    const moved = moveCard(start, key(3), start.assignment[key(1)]);
    expect(moved.lanes.map((lane) => lane.id)).not.toContain(alone);
    expect(moved.assignment[key(3)]).toBe(start.assignment[key(1)]);
  });

  it("leaves things as they are when the move changes nothing or names no lane", () => {
    expect(moveCard(start, key(1), start.assignment[key(1)])).toBe(start);
    expect(moveCard(start, key(1), "lane-99")).toBe(start);
    expect(moveCard(start, key(99), start.assignment[key(1)])).toBe(start);
  });

  it("takes a card out into a new lane, but not one that is alone already", () => {
    const split = startLane(start, item(2));
    expect(sizes(split)).toEqual([1, 1, 1]);
    expect(split.lanes.at(-1)?.name).toBe("FR-2 Item 2");
    expect(startLane(start, item(3))).toBe(start);
  });

  it("renames a lane and ignores a blank name", () => {
    const id = start.lanes[0].id;
    expect(renameLane(start, id, "  Payments  ").lanes[0].name).toBe("Payments");
    expect(renameLane(start, id, "   ")).toBe(start);
    expect(renameLane(start, "lane-99", "x")).toBe(start);
  });

  it("never gives a new lane the id of one that was dropped", () => {
    const split = startLane(start, item(2));
    const dropped = split.lanes.at(-1)?.id;
    const emptied = moveCard(split, key(2), split.assignment[key(1)]);
    expect(emptied.lanes.map((lane) => lane.id)).not.toContain(dropped);
    const again = startLane(emptied, item(1));
    expect(again.lanes.at(-1)?.id).not.toBe(dropped);
    expect(new Set(again.lanes.map((lane) => lane.id)).size).toBe(again.lanes.length);
  });

  it("opens the shared lane again for a card that arrives linked to nothing", () => {
    const emptied = moveCard(start, key(3), start.assignment[key(1)]);
    expect(emptied.lanes).toHaveLength(1);
    const added = addCard(emptied, item(4), []);
    expect(added.lanes.map((lane) => lane.name)).toEqual(["FR-1 Item 1", shared]);
    expect(added.assignment[key(4)]).toBe(UNLINKED_LANE);
  });

  it("puts a new WBS item in the lane of a requirement it links to, never the reverse", () => {
    const withWbs = addCard(start, item(7, "WBS"), [link(7, 2, "Wbs")]);
    expect(withWbs.assignment[key(7, "Wbs")]).toBe(start.assignment[key(2)]);
    const loner = addCard(withWbs, item(4), [link(7, 4, "Wbs")]);
    expect(loner.assignment[key(4)]).not.toBe(start.assignment[key(2)]);
    expect(loner.assignment[key(4)]).toBe(start.assignment[key(3)]);
    expect(loner.lanes).toHaveLength(start.lanes.length);
  });

  it("removes a card and its lane when it was the last one", () => {
    const gone = removeCard(start, key(3));
    expect(gone.assignment[key(3)]).toBeUndefined();
    expect(gone.lanes).toHaveLength(1);
  });
});

describe("reconcile", () => {
  const items = [item(1), item(2), item(3)];
  const state = renameLane(computeLanes(items, [link(1, 2)]), "lane-1", "Mine");

  it("keeps lanes, names and moves for cards that are still there", () => {
    expect(reconcile(state, items, [link(1, 2)])).toEqual(state);
  });

  it("drops cards taken off the canvas", () => {
    const next = reconcile(state, [item(1), item(2), item(3, "FR", { OnCanvas: false })], []);
    expect(next.assignment[key(3)]).toBeUndefined();
    expect(next.lanes.map((lane) => lane.name)).toEqual(["Mine"]);
  });

  it("puts a new linked card in its neighbour's lane and a new loner in the shared one", () => {
    const next = reconcile(state, [...items, item(4), item(5)], [link(1, 2), link(2, 4)]);
    expect(next.assignment[key(4)]).toBe(state.assignment[key(1)]);
    expect(next.assignment[key(5)]).toBe(state.assignment[key(3)]);
    expect(next.lanes).toHaveLength(2);
  });
});

describe("laneCards", () => {
  it("lists the cards of each lane in lane order and skips cards off the canvas", () => {
    const items = [item(1), item(2), item(3), item(4, "FR", { OnCanvas: false })];
    const state = computeLanes(items, [link(1, 2)]);
    const cards = laneCards(state, items);
    expect(cards.map((entry) => entry.items.map((row) => row.ItemId))).toEqual([[1, 2], [3]]);
  });
});

describe("layoutLanes", () => {
  const items = [item(3), item(1), item(2), item(4, "FR", { OnCanvas: false })];
  const links = [link(1, 2)];
  const state = computeLanes(items, links);

  it("stacks the lanes top to bottom in lane order whatever order the cards come in", () => {
    const { bands } = layoutLanes(state, items, links);
    expect(bands.map((band) => band.cluster)).toEqual(state.lanes.map((lane) => lane.id));
    expect(bands[0].bottom).toBeLessThan(bands[1].top);
  });

  it("keeps every card inside the band of its own lane", () => {
    const { points, bands } = layoutLanes(state, items, links);
    for (const [cardKey, laneId] of Object.entries(state.assignment)) {
      const band = bands.find((entry) => entry.cluster === laneId);
      const y = points.get(cardKey)?.y ?? Number.NaN;
      expect(y).toBeGreaterThanOrEqual(band?.top ?? Number.NaN);
      expect(y).toBeLessThan(band?.bottom ?? Number.NaN);
    }
  });

  it("leaves out cards that are off the canvas or in no lane", () => {
    const { points } = layoutLanes(state, items, links);
    expect(points.has(key(4))).toBe(false);
    expect([...points.keys()].sort()).toEqual([key(1), key(2), key(3)]);
  });
});

describe("placeNewCards", () => {
  const unplaced = { X: null, Y: null };
  const placed = [
    item(1, "FR", { X: 0, Y: 0 }),
    item(2, "FR", { X: 300, Y: 0 }),
    item(3, "FR", { X: 0, Y: 300 }),
  ];
  const links = [link(1, 2)];
  const start = computeLanes(placed, links);
  const apply = (all: CanvasItem[], points: ReadonlyMap<string, { x: number; y: number }>) =>
    all.map((card) => {
      const point = points.get(key(card.ItemId));
      return point ? { ...card, X: point.x, Y: point.y } : card;
    });

  it("puts a new card beside the cards of its lane, level with the top of it", () => {
    const all = [...placed, item(4, "FR", unplaced)];
    const more = [...links, link(2, 4)];
    const points = placeNewCards(reconcile(start, all, more), all);
    expect([...points.keys()]).toEqual([key(4)]);
    expect(points.get(key(4))?.y).toBe(0);
    expect(points.get(key(4))?.x).toBeGreaterThanOrEqual(300 + NODE_WIDTH);
  });

  it("puts a new loner beside the cards of the shared lane, not in a band of its own", () => {
    const all = [...placed, item(5, "FR", unplaced)];
    const state = reconcile(start, all, links);
    const point = placeNewCards(state, all).get(key(5));
    expect(point?.y).toBe(300);
    expect(point?.x).toBeGreaterThanOrEqual(NODE_WIDTH);
    const bands = laneBands(state, apply(all, placeNewCards(state, all)));
    expect(bands).toHaveLength(2);
  });

  it("leaves every card that has a place where it is", () => {
    const all = [...placed, item(5, "FR", unplaced)];
    const points = placeNewCards(reconcile(start, all, links), all);
    expect([...points.keys()]).toEqual([key(5)]);
    expect(placeNewCards(start, placed).size).toBe(0);
  });

  it("spreads several new cards of one lane so that none lies on another", () => {
    const all = [...placed, item(4, "FR", unplaced), item(6, "FR", unplaced)];
    const more = [...links, link(2, 4), link(2, 6)];
    const points = placeNewCards(reconcile(start, all, more), all);
    const xs = [key(4), key(6)].map((each) => points.get(each)?.x ?? Number.NaN);
    expect(Math.abs(xs[0] - xs[1])).toBeGreaterThanOrEqual(NODE_WIDTH);
  });

  it("starts the first band below its header when nothing has a place yet", () => {
    const all = [item(1, "FR", unplaced), item(2, "FR", unplaced), item(3, "FR", unplaced)];
    const points = placeNewCards(computeLanes(all, links), all);
    const ys = [key(1), key(3)].map((each) => points.get(each)?.y ?? Number.NaN);
    expect(ys[0]).toBe(LANE_HEADER_BLOCK);
    expect(ys[1]).toBeGreaterThan(ys[0] + NODE_HEIGHT + LANE_HEADER_BLOCK);
  });
});

describe("lanesKey", () => {
  const lanes = {
    lanes: [{ id: "lane-1", name: "REQ-1 Scope " }],
    assignment: { "Requirement:1": "lane-1", "Requirement:2": "lane-1" },
    issued: 1,
  };

  it("is the same for the document as sent and as read back", () => {
    const readBack = {
      issued: 1,
      assignment: { "Requirement:2": "lane-1", "Requirement:1": "lane-1" },
      lanes: [{ name: "REQ-1 Scope", id: "lane-1" }],
    };
    expect(lanesKey(readBack)).toBe(lanesKey(lanes));
  });

  it("differs once a lane is renamed, and for the free layout", () => {
    expect(lanesKey({ ...lanes, lanes: [{ id: "lane-1", name: "Other" }] })).not.toBe(
      lanesKey(lanes),
    );
    expect(lanesKey(null)).toBeNull();
  });
});
