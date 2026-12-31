import { describe, expect, it } from "vitest";
import { forEditor, mergeScenes, withLocalOnly } from "../model/merge";
import type { BoardScene } from "../model/scene";

const el = (id: string, version = 1, over: Record<string, unknown> = {}) => ({
  id,
  version,
  versionNonce: version,
  index: `a${id}`,
  ...over,
});
const scene = (elements: Record<string, unknown>[], background = "#fff"): BoardScene => ({
  version: 1,
  elements,
  appState: { viewBackgroundColor: background, gridSize: null },
});
const ids = (merged: BoardScene) => merged.elements.map((each) => each.id);

describe("two screens on one whiteboard", () => {
  it("shows what the other screen drew, moved and deleted", () => {
    const base = scene([el("1"), el("2"), el("3")]);
    const merged = mergeScenes(base, base, scene([el("1", 4), el("3"), el("4")]));
    expect(ids(merged)).toEqual(["1", "3", "4"]);
    expect(merged.elements[0]).toMatchObject({ version: 4 });
  });

  it("keeps what this screen drew and deleted at the same time", () => {
    const base = scene([el("1"), el("2")]);
    const merged = mergeScenes(base, scene([el("2"), el("5")]), scene([el("1"), el("2"), el("4")]));
    expect(ids(merged)).toEqual(["2", "4", "5"]);
  });

  it("a change wins over a deletion, on either side", () => {
    const base = scene([el("1"), el("2")]);
    expect(ids(mergeScenes(base, scene([el("1", 2), el("2")]), scene([el("2")])))).toEqual([
      "1",
      "2",
    ]);
    expect(ids(mergeScenes(base, scene([el("2")]), scene([el("1", 2), el("2")])))).toEqual([
      "1",
      "2",
    ]);
  });

  it("both screens settle on the same version of one element", () => {
    const base = scene([el("1")]);
    const a = scene([el("1", 2, { versionNonce: 7, side: "a" })]);
    const b = scene([el("1", 2, { versionNonce: 3, side: "b" })]);
    expect(mergeScenes(base, a, b).elements).toEqual(mergeScenes(base, b, a).elements);
  });

  it("never touches the element being drawn here", () => {
    const base = scene([el("1")]);
    const merged = mergeScenes(base, scene([el("1", 2)]), scene([el("1", 9)]), new Set(["1"]));
    expect(merged.elements[0]).toMatchObject({ version: 2 });
  });

  it("keeps the order of the drawing, and takes the background from the side that changed it", () => {
    const base = scene([el("1"), el("3")]);
    const merged = mergeScenes(base, scene([el("1"), el("3")], "#eee"), scene([el("3"), el("2")]));
    expect(ids(merged)).toEqual(["2", "3"]);
    expect(merged.appState.viewBackgroundColor).toBe("#eee");
    expect(mergeScenes(base, base, scene([], "#000")).appState.viewBackgroundColor).toBe("#000");
  });
});

describe("what only this screen holds, after a merge", () => {
  const picture = el("2", 1, { type: "image", fileId: null });

  it("stays under what was drawn over it, and is the same object", () => {
    const elements = withLocalOnly([el("1"), el("3")], [picture]);
    expect(elements.map((each) => each.id)).toEqual(["1", "2", "3"]);
    expect(elements[1]).toBe(picture);
  });

  it("stays underneath what the other screen put in the same place", () => {
    const elements = withLocalOnly([el("9", 1, { index: "a2" })], [picture]);
    expect(elements.map((each) => each.id)).toEqual(["2", "9"]);
  });
});

describe("what the editor is given after a merge", () => {
  it("is its own object where nothing changed, so a picture still decoding gets its size", () => {
    const live: Record<string, unknown> = el("1", 3, { type: "image", width: 100 });
    const saved = scene([el("1", 3, { type: "image", width: 100 }), el("2")]);
    const merged = mergeScenes(scene([]), scene([{ ...live }]), saved);
    const given = forEditor<Record<string, unknown>>(merged.elements, [live]);
    live.width = 640;
    expect(given.find((each) => each.id === "1")).toBe(live);
    expect(given.find((each) => each.id === "1")!.width).toBe(640);
  });

  it("is a copy where the other screen's version won", () => {
    const theirs = el("1", 5);
    const [given] = forEditor<Record<string, unknown>>([theirs], [el("1", 3)]);
    expect(given).toEqual(theirs);
    expect(given).not.toBe(theirs);
  });
});
