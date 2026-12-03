import { describe, expect, it } from "vitest";
import { LANE_PAD } from "../canvas/lane-bands";
import { LANE_HEADER_BLOCK } from "../canvas/lane-layout";
import { SHEET_HEIGHT, SHEET_WIDTH, laneSheets } from "../canvas/lane-sheets";
import { NODE_HEIGHT, NODE_WIDTH } from "../canvas/layout";
import type { SwimLanes } from "../canvas/swimlanes";
import type { CanvasItem } from "../schemas/canvas";

const card = (id: number, x: number | null, y: number | null, over: Partial<CanvasItem> = {}) =>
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
    X: x,
    Y: y,
    IsCollapsed: false,
    ...over,
  }) as CanvasItem;

const lanes = (...groups: number[][]): SwimLanes => ({
  lanes: groups.map((_, index) => ({ id: `lane-${index + 1}`, name: `Lane ${index + 1}` })),
  assignment: Object.fromEntries(
    groups.flatMap((ids, index) => ids.map((id) => [`Requirement:${id}`, `lane-${index + 1}`])),
  ),
  issued: groups.length,
});

describe("laneSheets", () => {
  it("is null when no lane has a card with a place, so the board prints as it is", () => {
    const items = [card(1, null, null), card(2, 0, 0, { OnCanvas: false })];
    expect(laneSheets(lanes([1], [2]), items)).toBeNull();
  });

  it("puts lanes that fit one after another on a sheet, headers first, at full size", () => {
    const items = [card(1, 0, 0), card(2, 300, 0), card(3, 0, 400)];
    const sheets = laneSheets(lanes([1, 2], [3]), items);
    expect(sheets?.scale).toBe(1);
    expect(sheets?.sheets).toHaveLength(1);
    const sheet = sheets!.sheets[0]!;
    expect(sheet.headers.map((h) => [h.name, h.top, h.continued])).toEqual([
      ["Lane 1", 0, false],
      ["Lane 2", LANE_HEADER_BLOCK + NODE_HEIGHT, false],
    ]);
    const at = (id: number) => sheet.cards.find((c) => c.item.ItemId === id);
    expect(at(1)).toMatchObject({ left: LANE_PAD, top: LANE_HEADER_BLOCK });
    expect(at(2)).toMatchObject({ left: 300 + LANE_PAD, top: LANE_HEADER_BLOCK });
    expect(at(3)).toMatchObject({
      left: LANE_PAD,
      top: LANE_HEADER_BLOCK + NODE_HEIGHT + LANE_HEADER_BLOCK,
    });
  });

  it("shrinks a canvas wider than a page to fit its width, and a page then holds more canvas", () => {
    const sheets = laneSheets(lanes([1, 2]), [card(1, 0, 0), card(2, 1824, 0)]);
    expect(sheets?.width).toBe(1824 + NODE_WIDTH + 2 * LANE_PAD);
    expect(sheets?.scale).toBeCloseTo(SHEET_WIDTH / sheets!.width);
    expect(sheets!.scale).toBeLessThan(1);
    expect(sheets?.sheets).toHaveLength(1);
  });

  it("carries a lane taller than a sheet over the next with its header again and splits no card", () => {
    const rows = [0, 1, 2, 3, 4, 5].map((n) => card(n + 1, 0, n * 200));
    const sheets = laneSheets(lanes([1, 2, 3, 4, 5, 6]), rows);
    expect(sheets!.sheets.length).toBeGreaterThan(1);
    const all = sheets!.sheets.flatMap((s) => s.cards);
    expect(all.map((c) => c.item.ItemId).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    for (const c of all) {
      expect(c.top).toBeGreaterThanOrEqual(LANE_HEADER_BLOCK);
      expect(c.top + NODE_HEIGHT).toBeLessThanOrEqual(SHEET_HEIGHT / sheets!.scale);
    }
    expect(sheets!.sheets[0]!.headers.map((h) => h.continued)).toEqual([false]);
    for (const later of sheets!.sheets.slice(1)) {
      expect(later.headers[0]).toMatchObject({ name: "Lane 1", continued: true, top: 0 });
    }
  });
});
