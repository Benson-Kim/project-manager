import { describe, expect, it } from "vitest";
import type { RequirementEntry } from "../payload";
import { planRequirements, type LocalRequirement, type PlanInput } from "../planner";

const EXPORTED_AT = 5000;

const entry = (uid: string, over: Partial<RequirementEntry> = {}): RequirementEntry => ({
  uid,
  type: "BR",
  parentUid: null,
  requirement: `text ${uid}`,
  isMet: false,
  moscow: null,
  acceptanceCriteria: null,
  estimateDays: null,
  validatesUids: [],
  ...over,
});

let nextId = 1;
const local = (uid: string, over: Partial<LocalRequirement> = {}): LocalRequirement => ({
  id: nextId++,
  uid,
  parentUid: null,
  type: "BR",
  requirement: `text ${uid}`,
  isMet: false,
  moscow: null,
  acceptanceCriteria: null,
  estimateDays: null,
  isDeleted: false,
  updatedAtMs: 1000,
  rowVer: 7,
  ...over,
});

const plan = (over: Partial<PlanInput> = {}) =>
  planRequirements({
    local: [],
    localLinks: [],
    rules: [],
    entries: [],
    exportedAtMs: EXPORTED_AT,
    ...over,
  });

const FR_ON_BR = [{ downstreamType: "FR", upstreamType: "BR" }];

describe("planRequirements: matching", () => {
  it("adds a row the project does not have", () => {
    const result = plan({ entries: [entry("u1")] });
    expect(result.creates).toHaveLength(1);
    expect(result.report.added).toBe(1);
  });

  it("matches a row by key whatever the letter case", () => {
    const result = plan({
      local: [local("abc")],
      entries: [entry("ABC", { requirement: "text abc" })],
    });
    expect(result.creates).toHaveLength(0);
    expect(result.report.unchanged).toBe(1);
  });

  it("reports a row the file repeats once, keeping the first", () => {
    const result = plan({
      entries: [entry("u1", { requirement: "first" }), entry("u1", { requirement: "second" })],
    });
    expect(result.creates.map((op) => op.requirement)).toEqual(["first"]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("leaves a row alone when nothing in it differs", () => {
    const result = plan({
      local: [local("u1", { acceptanceCriteria: null })],
      entries: [entry("u1", { acceptanceCriteria: "  " })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.report.unchanged).toBe(1);
  });

  it("only lists the rows that are live here as writable", () => {
    const live = local("u1");
    const gone = local("u2", { isDeleted: true });
    const result = plan({ local: [live, gone] });
    expect([...result.localRows.keys()]).toEqual(["u1"]);
    expect(result.localRows.get("u1")).toEqual({ id: live.id, rowVer: 7 });
  });
});

describe("planRequirements: parents", () => {
  it("writes a parent before its child however the file orders them", () => {
    const result = plan({
      entries: [
        entry("child", { parentUid: "parent", type: "FR" }),
        entry("parent", { type: "FR" }),
      ],
    });
    expect(result.creates.map((op) => op.uid)).toEqual(["parent", "child"]);
    expect(result.creates[1]?.type).toBeNull();
    expect(result.creates[0]?.type).toBe("FR");
  });

  it("drops a row whose parent is not in the file or here", () => {
    const result = plan({ entries: [entry("child", { parentUid: "missing" })] });
    expect(result.creates).toHaveLength(0);
    expect(result.report.dropped.total).toBe(1);
  });

  it("drops two rows that are each other's parent", () => {
    const result = plan({
      entries: [entry("a", { parentUid: "b" }), entry("b", { parentUid: "a" })],
    });
    expect(result.creates).toHaveLength(0);
    expect(result.report.dropped.total).toBe(2);
  });

  it("hangs a new row under a parent that already exists here", () => {
    const result = plan({
      local: [local("p", { type: "FR" })],
      entries: [entry("p", { type: "FR" }), entry("c", { parentUid: "p", type: "FR" })],
    });
    expect(result.creates.map((op) => op.uid)).toEqual(["c"]);
    expect(result.creates[0]?.parentUid).toBe("p");
  });

  it("keeps the local type of a row that has a parent here", () => {
    const result = plan({
      local: [local("p", { type: "FR" }), local("c", { parentUid: "p", type: "FR" })],
      entries: [entry("p", { type: "FR" }), entry("c", { type: "TR", parentUid: "p" })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.report.unchanged).toBe(2);
  });

  it("keeps the local type of a row that gains a child in this import", () => {
    const result = plan({
      local: [local("p", { type: "FR" })],
      entries: [entry("p", { type: "TR" }), entry("c", { parentUid: "p", type: "TR" })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.creates.map((op) => op.uid)).toEqual(["c"]);
  });
});

describe("planRequirements: what stays as it is here", () => {
  it("does not bring back a row deleted here", () => {
    const result = plan({
      local: [local("u1", { isDeleted: true })],
      entries: [entry("u1")],
    });
    expect(result.creates).toHaveLength(0);
    expect(result.report.keptDeleted.total).toBe(1);
  });

  it("drops a child whose parent was deleted here", () => {
    const result = plan({
      local: [local("p", { isDeleted: true })],
      entries: [entry("p"), entry("c", { parentUid: "p" })],
    });
    expect(result.creates).toHaveLength(0);
    expect(result.report.keptDeleted.total).toBe(1);
    expect(result.report.dropped.total).toBe(1);
  });

  it("updates a row the file has newer text for", () => {
    const result = plan({
      local: [local("u1", { updatedAtMs: EXPORTED_AT - 1 })],
      entries: [entry("u1", { requirement: "better wording", isMet: true })],
    });
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0]).toMatchObject({
      uid: "u1",
      requirement: "better wording",
      isMet: true,
      rowChanged: true,
    });
    expect(result.report.updated).toBe(1);
  });

  it("keeps a row that was changed here after the file was made", () => {
    const result = plan({
      local: [local("u1", { updatedAtMs: EXPORTED_AT + 1 })],
      entries: [entry("u1", { requirement: "older wording" })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.report.keptLocal.total).toBe(1);
    expect(result.report.updated).toBe(0);
  });

  it("changes only the priority when only that differs", () => {
    const result = plan({
      local: [local("u1")],
      entries: [entry("u1", { moscow: "M" })],
    });
    expect(result.updates[0]).toMatchObject({
      rowChanged: false,
      moscow: { value: "M" },
      planning: null,
    });
  });

  it("changes only the planning fields when only they differ", () => {
    const result = plan({
      local: [local("u1")],
      entries: [entry("u1", { acceptanceCriteria: "done when green", estimateDays: 3 })],
    });
    expect(result.updates[0]).toMatchObject({
      rowChanged: false,
      moscow: null,
      planning: { acceptanceCriteria: "done when green", estimateDays: 3 },
    });
  });
});

describe("planRequirements: links", () => {
  it("links a new row when the rules allow it", () => {
    const result = plan({
      rules: FR_ON_BR,
      entries: [entry("b1"), entry("f1", { type: "FR", validatesUids: ["b1"] })],
    });
    expect(result.createdLinks).toEqual([{ uid: "f1", links: ["b1"] }]);
    expect(result.report.dropped.total).toBe(0);
  });

  it("drops a link the rules do not allow and says so", () => {
    const result = plan({
      rules: [],
      entries: [entry("b1"), entry("f1", { type: "FR", validatesUids: ["b1"] })],
    });
    expect(result.createdLinks).toEqual([]);
    expect(result.report.dropped.items).toEqual([{ uid: "f1", label: "text f1 > text b1" }]);
  });

  it("does not link a row to itself", () => {
    const result = plan({
      rules: [{ downstreamType: "FR", upstreamType: "FR" }],
      entries: [entry("f1", { type: "FR", validatesUids: ["f1"] })],
    });
    expect(result.createdLinks).toEqual([]);
    expect(result.report.dropped.total).toBe(1);
  });

  it("skips quietly a link to a row that is nowhere", () => {
    const result = plan({
      rules: FR_ON_BR,
      entries: [entry("f1", { type: "FR", validatesUids: ["ghost"] })],
    });
    expect(result.createdLinks).toEqual([]);
    expect(result.report.dropped.total).toBe(0);
  });

  it("adds new links to the ones already here and never takes one away", () => {
    const result = plan({
      rules: FR_ON_BR,
      local: [local("b1"), local("b2"), local("f1", { type: "FR" })],
      localLinks: [{ uid: "f1", validatesUid: "b1" }],
      entries: [entry("b1"), entry("b2"), entry("f1", { type: "FR", validatesUids: ["b2"] })],
    });
    expect(result.updates).toHaveLength(1);
    expect(result.updates[0]?.links).toEqual(["b1", "b2"]);
  });

  it("leaves a row unchanged when the file only lacks a link that exists here", () => {
    const result = plan({
      rules: FR_ON_BR,
      local: [local("b1"), local("f1", { type: "FR" })],
      localLinks: [{ uid: "f1", validatesUid: "b1" }],
      entries: [entry("b1"), entry("f1", { type: "FR", validatesUids: [] })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.report.unchanged).toBe(2);
  });

  it("does not add links to a row kept as changed here", () => {
    const result = plan({
      rules: FR_ON_BR,
      local: [local("b1"), local("f1", { type: "FR", updatedAtMs: EXPORTED_AT + 1 })],
      entries: [entry("b1"), entry("f1", { type: "FR", validatesUids: ["b1"] })],
    });
    expect(result.updates).toHaveLength(0);
    expect(result.report.keptLocal.total).toBe(1);
  });

  it("stops a row at the most links one may carry", () => {
    const targets = Array.from({ length: 201 }, (_, index) => `b${index}`);
    const result = plan({
      rules: FR_ON_BR,
      entries: [
        ...targets.map((uid) => entry(uid)),
        entry("f1", { type: "FR", validatesUids: targets }),
      ],
    });
    expect(result.createdLinks[0]?.links).toHaveLength(200);
    expect(result.report.dropped.total).toBe(1);
  });
});
