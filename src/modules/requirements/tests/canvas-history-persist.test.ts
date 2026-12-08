import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Placement } from "../canvas/board-model";
import { itemKey } from "../canvas/gaps";
import {
  HISTORY_MAX_AGE_MS,
  HISTORY_MAX_CHARS,
  readHistory,
  restoreHistory,
  serializeHistory,
  type Board,
  type Stacks,
} from "../canvas/history-persist";
import {
  clearCanvasHistories,
  HISTORY_KEY_PREFIX,
  historyKey,
  loadHistory,
  saveHistory,
  type HistoryStore,
} from "../canvas/history-store";
import { lookOf } from "../canvas/link-layout";
import type { SwimLanes } from "../canvas/swimlanes";
import { linkBack, undoApplies, unlinkBack, type CanvasUndo } from "../canvas/undo";
import type { CanvasItem, CanvasLink } from "../schemas/canvas";
import type { LinkRule } from "../schemas/link-rules";

const NOW = Date.UTC(2026, 11, 3, 10, 0, 0);

const item = (over: Partial<CanvasItem> & { ItemId: number }): CanvasItem => ({
  Kind: "Requirement",
  Ref: String(over.ItemId),
  Type: "FR",
  Title: "Title",
  Summary: null,
  Status: null,
  ParentId: null,
  OnCanvas: true,
  X: null,
  Y: null,
  IsCollapsed: false,
  ...over,
});

const link = (over: Partial<CanvasLink> = {}): CanvasLink => ({
  UpstreamKind: "Requirement",
  UpstreamId: 1,
  DownstreamId: 2,
  LinkStatus: "Active",
  RowVer: 1,
  ...over,
});

const at = (x: number | null, y: number | null, over: Partial<Placement> = {}): Placement => ({
  OnCanvas: true,
  X: x,
  Y: y,
  IsCollapsed: false,
  ...over,
});

const rules: LinkRule[] = [{ downstreamType: "FR", upstreamType: "BR" }];
const br = item({ ItemId: 1, Type: "BR", X: 0, Y: 0 });
const fr = item({ ItemId: 2, Type: "FR", X: 10, Y: 20 });
const key = (row: CanvasItem) => itemKey(row.Kind, row.ItemId);

const LANES: SwimLanes = {
  lanes: [
    { id: "lane-1", name: "Intake" },
    { id: "lane-2", name: "Build" },
  ],
  assignment: { [key(br)]: "lane-1", [key(fr)]: "lane-2" },
  issued: 2,
};

const board = (over: Partial<Board> = {}): Board => ({
  items: [br, fr],
  links: [],
  lanes: null,
  ...over,
});

const nodesStep: CanvasUndo = { kind: "nodes", before: new Map([[key(fr), at(10, 20)]]) };
const lanesStep: CanvasUndo = {
  kind: "lanes",
  before: new Map([[key(fr), at(10, 20)]]),
  lanes: LANES,
};
const unlinkStep = linkBack(br, fr);
const relinkStep = unlinkBack(link());
const styleStep: CanvasUndo = {
  kind: "style",
  upKey: key(br),
  downId: fr.ItemId,
  before: lookOf(link()),
};

const keep = (stacks: Stacks, current: Board, writtenOn = current, now = NOW) => {
  const text = serializeHistory(stacks, writtenOn, now);
  expect(text).not.toBeNull();
  const saved = readHistory(text!, now);
  expect(saved).not.toBeNull();
  return restoreHistory(saved!, current);
};

const memoryStore = (): HistoryStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    read: (k) => data.get(k) ?? null,
    write: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
    keys: () => [...data.keys()],
  };
};

const brokenStore: HistoryStore = {
  read: () => {
    throw new Error("blocked");
  },
  write: () => {
    throw new Error("full");
  },
  remove: () => {
    throw new Error("blocked");
  },
  keys: () => {
    throw new Error("blocked");
  },
};

const big = (from: number, count = 800): CanvasUndo => ({
  kind: "nodes",
  before: new Map(
    Array.from({ length: count }, (_, i): [string, Placement] => [
      `Requirement:${from + i}`,
      at(10, 20),
    ]),
  ),
});

const firstKey = (step: CanvasUndo) =>
  step.kind === "nodes" || step.kind === "lanes" ? [...step.before.keys()][0] : undefined;

describe("canvas history: what is kept", () => {
  const whole: Stacks = {
    undos: [nodesStep, lanesStep, unlinkStep],
    redos: [relinkStep, styleStep],
  };
  const now = board({ links: [link({ LineShape: "curved" })], lanes: LANES });

  it("brings back every kind of step as it was", () => {
    expect(keep(whole, now)).toEqual(whole);
  });

  it("never stores the key the hook gives a step", () => {
    const keyed = {
      undos: [
        { ...nodesStep, key: 7 },
        { ...unlinkStep, key: 8 },
      ],
      redos: [],
    };
    const text = serializeHistory(keyed as unknown as Stacks, now, NOW)!;
    expect(text).not.toContain('"key"');
    expect(keep(keyed as unknown as Stacks, now)).toEqual({
      undos: [nodesStep, unlinkStep],
      redos: [],
    });
  });

  it("keeps nothing when there is no step", () => {
    expect(serializeHistory({ undos: [], redos: [] }, now, NOW)).toBeNull();
  });

  it("is a versioned document with the date it was written", () => {
    const parsed = JSON.parse(serializeHistory(whole, now, NOW)!);
    expect(parsed).toMatchObject({ v: 1, savedAt: NOW });
    expect(Object.keys(parsed).sort()).toEqual(["redos", "savedAt", "seen", "undos", "v"]);
  });

  it("refuses what this version did not write", () => {
    const text = serializeHistory(whole, now, NOW)!;
    const edit = (change: (doc: Record<string, unknown>) => void) => {
      const doc = JSON.parse(text);
      change(doc);
      return JSON.stringify(doc);
    };
    expect(readHistory(text, NOW)).not.toBeNull();
    expect(readHistory("{", NOW)).toBeNull();
    expect(readHistory("[]", NOW)).toBeNull();
    expect(
      readHistory(
        edit((doc) => (doc.v = 2)),
        NOW,
      ),
    ).toBeNull();
    expect(
      readHistory(
        edit((doc) => ((doc.undos as unknown[])[0] = { kind: "wipe" })),
        NOW,
      ),
    ).toBeNull();
    expect(
      readHistory(
        edit(
          (doc) =>
            ((doc.undos as { before: unknown[] }[])[0].before[0] = ["Requirement:2", { X: "a" }]),
        ),
        NOW,
      ),
    ).toBeNull();
    expect(
      readHistory(
        edit((doc) => (doc.extra = true)),
        NOW,
      ),
    ).toBeNull();
    expect(
      readHistory(
        edit((doc) => ((doc.undos as Record<string, unknown>[])[2].downId = -4)),
        NOW,
      ),
    ).toBeNull();
  });

  it("is too old after 12 hours and refuses a date from the future", () => {
    const text = serializeHistory(whole, now, NOW)!;
    expect(readHistory(text, NOW + HISTORY_MAX_AGE_MS)).not.toBeNull();
    expect(readHistory(text, NOW + HISTORY_MAX_AGE_MS + 1)).toBeNull();
    expect(readHistory(text, NOW - 1)).toBeNull();
  });
});

describe("canvas history: the size cap", () => {
  it("stays under the cap by dropping the oldest steps, keeping the newest", () => {
    const steps = [0, 1, 2, 3, 4].map((n) => big(n * 10_000));
    const text = serializeHistory({ undos: steps, redos: [] }, board(), NOW)!;
    expect(text.length).toBeLessThanOrEqual(HISTORY_MAX_CHARS);
    const kept = readHistory(text, NOW)!.undos;
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(5);
    expect(kept.map(firstKey)).toEqual(steps.slice(5 - kept.length).map(firstKey));
  });

  it("drops from one stack and then the other", () => {
    const [a, b, c, d, e, f] = [0, 1, 2, 3, 4, 5].map((n) => big(n * 10_000));
    const text = serializeHistory({ undos: [a, b, c], redos: [d, e, f] }, board(), NOW)!;
    const saved = readHistory(text, NOW)!;
    expect(saved.undos.map(firstKey)).toEqual([firstKey(c)]);
    expect(saved.redos.map(firstKey)).toEqual([firstKey(e), firstKey(f)]);
  });

  it("keeps nothing when one step alone is over the cap", () => {
    expect(serializeHistory({ undos: [big(0, 4000)], redos: [] }, board(), NOW)).toBeNull();
  });

  it("holds at most thirty steps a stack", () => {
    const many = Array.from({ length: 40 }, (_, n) => ({
      kind: "unlink" as const,
      upKey: key(br),
      downId: n + 2,
    }));
    const text = serializeHistory({ undos: many, redos: [] }, board(), NOW)!;
    expect(
      readHistory(text, NOW)!.undos.map((step) => step.kind === "unlink" && step.downId),
    ).toEqual(many.slice(10).map((step) => step.downId));
  });

  it("refuses a text over the cap without reading it", () => {
    expect(readHistory(" ".repeat(HISTORY_MAX_CHARS + 1), NOW)).toBeNull();
  });
});

describe("canvas history: steps that no longer hold", () => {
  const stacks: Stacks = { undos: [nodesStep, lanesStep, unlinkStep], redos: [relinkStep] };
  const written = board({ lanes: LANES, links: [link()] });

  it("drops every lanes step when the lanes changed, and nothing else", () => {
    const changed = { ...LANES, lanes: [LANES.lanes[0], { id: "lane-2", name: "Renamed" }] };
    expect(keep(stacks, { ...written, lanes: changed }, written)).toEqual({
      undos: [nodesStep, unlinkStep],
      redos: [relinkStep],
    });
  });

  it("treats lanes that were turned off, or on, as changed", () => {
    expect(keep(stacks, { ...written, lanes: null }, written).undos).not.toContainEqual(lanesStep);
    expect(keep(stacks, written, { ...written, lanes: null }).undos).not.toContainEqual(lanesStep);
  });

  it("takes a card somebody else moved out of every step, and drops a step left with no card", () => {
    const moved = { ...fr, X: 99 };
    const restored = keep(stacks, { ...written, items: [br, moved] }, written);
    expect(restored.undos).toEqual([{ ...lanesStep, before: new Map() }, unlinkStep]);
  });

  it("keeps the cards nobody touched in a step with a moved one", () => {
    const both: CanvasUndo = {
      kind: "nodes",
      before: new Map([
        [key(br), at(0, 0)],
        [key(fr), at(10, 20)],
      ]),
    };
    const moved = { ...fr, Y: 1 };
    const restored = keep({ undos: [both], redos: [] }, board({ items: [br, moved] }), board());
    expect(restored.undos).toEqual([{ kind: "nodes", before: new Map([[key(br), at(0, 0)]]) }]);
  });

  it("takes a card that is gone out of a step", () => {
    const restored = keep({ undos: [nodesStep], redos: [] }, board({ items: [br] }), board());
    expect(restored.undos).toEqual([]);
  });

  it("drops a link step when either end is gone", () => {
    const linkSteps: Stacks = { undos: [unlinkStep, styleStep], redos: [relinkStep] };
    const withLink = board({ links: [link()] });
    expect(keep(linkSteps, withLink)).toEqual(linkSteps);
    expect(keep(linkSteps, { ...withLink, items: [fr] }, withLink)).toEqual({
      undos: [],
      redos: [],
    });
    expect(keep(linkSteps, { ...withLink, items: [br] }, withLink)).toEqual({
      undos: [],
      redos: [],
    });
  });

  it("drops a style step when somebody else has drawn the link differently since", () => {
    const drawn = board({ links: [link({ LineShape: "curved" })] });
    const styled = { undos: [styleStep], redos: [] };
    expect(keep(styled, drawn)).toEqual(styled);
    expect(keep(styled, board({ links: [link({ LineShape: "straight" })] }), drawn).undos).toEqual(
      [],
    );
    expect(keep(styled, board({ links: [link({ BranchFromId: 3 })] }), drawn).undos).toEqual([]);
  });

  it("keeps a deeper step that only applies once a newer one is undone", () => {
    const gone = board();
    const chain: Stacks = { undos: [unlinkStep, relinkStep], redos: [] };
    const restored = keep(chain, gone);
    expect(restored.undos).toEqual(chain.undos);
    expect(undoApplies(restored.undos[0], gone.items, gone.links, rules)).toBe(false);
    expect(undoApplies(restored.undos[1], gone.items, gone.links, rules)).toBe(true);
  });

  it("leaves Undo off when no step that is left applies", () => {
    const moved = { ...fr, X: 99 };
    const restored = keep(
      { undos: [nodesStep], redos: [nodesStep] },
      board({ items: [br, moved] }),
      board(),
    );
    const applies = (step: CanvasUndo) => undoApplies(step, [br, moved], [], rules);
    expect(restored.undos.some(applies)).toBe(false);
    expect(restored.redos.some(applies)).toBe(false);
  });
});

describe("canvas history: the store", () => {
  const stacks: Stacks = { undos: [nodesStep, unlinkStep], redos: [] };
  const now = board({ links: [link()] });
  const here = historyKey(7, 12);

  it("keeps a history under the person and the canvas, and gives it back", () => {
    const store = memoryStore();
    saveHistory(store, here, stacks, now, NOW);
    expect([...store.data.keys()]).toEqual(["pm:canvas-history:v1:7:12"]);
    expect(loadHistory(store, here, now, NOW + 1000)).toEqual(stacks);
  });

  it("does not give one person's history to another, or one canvas's to another", () => {
    const store = memoryStore();
    saveHistory(store, here, stacks, now, NOW);
    expect(loadHistory(store, historyKey(8, 12), now, NOW)).toBeNull();
    expect(loadHistory(store, historyKey(7, 13), now, NOW)).toBeNull();
  });

  it("forgets the history when there is none left", () => {
    const store = memoryStore();
    saveHistory(store, here, stacks, now, NOW);
    saveHistory(store, here, { undos: [], redos: [] }, now, NOW);
    expect(store.data.size).toBe(0);
  });

  it("removes an entry it cannot read, so it is not tried again", () => {
    const store = memoryStore();
    store.data.set(here, '{"v":9}');
    expect(loadHistory(store, here, now, NOW)).toBeNull();
    expect(store.data.size).toBe(0);
  });

  it("works as it did without storage when the storage throws", () => {
    expect(() => saveHistory(brokenStore, here, stacks, now, NOW)).not.toThrow();
    expect(loadHistory(brokenStore, here, now, NOW)).toBeNull();
    expect(() => clearCanvasHistories(brokenStore)).not.toThrow();
  });

  it("leaves no old copy behind when the new write fails", () => {
    const store = memoryStore();
    saveHistory(store, here, stacks, now, NOW);
    const full: HistoryStore = {
      ...store,
      write: () => {
        throw new Error("quota");
      },
    };
    saveHistory(full, here, { undos: [nodesStep], redos: [] }, now, NOW);
    expect(store.data.size).toBe(0);
  });

  it("clears every canvas history and nothing else", () => {
    const store = memoryStore();
    store.data.set(historyKey(7, 12), "a");
    store.data.set(historyKey(8, 3), "b");
    store.data.set(`${HISTORY_KEY_PREFIX}v2:1:1`, "c");
    store.data.set("pm:pending-cross-link:v1", "keep");
    store.data.set("pm:lastActivity", "keep");
    clearCanvasHistories(store);
    expect([...store.data.keys()].sort()).toEqual(["pm:lastActivity", "pm:pending-cross-link:v1"]);
  });
});

describe("canvas history: sign-out clears it", () => {
  const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

  it("the sign-out form, the idle sign-out and the login page all drop it", () => {
    expect(read("src/components/shell/sign-out-form.tsx")).toMatch(
      /const clearTabState = \(\) => \{[^}]*clearClientSessionState\(\);/,
    );
    const idle = read("src/modules/auth/components/idle-sign-out.tsx");
    expect(idle.indexOf("clearClientSessionState();")).toBeGreaterThan(-1);
    expect(idle.indexOf("idleSignOutAction()")).toBeGreaterThan(
      idle.indexOf("clearClientSessionState();"),
    );
    expect(read("src/app/login/clear-pending-link.tsx")).toContain("clearClientSessionState();");
    expect(read("src/lib/auth/client-storage.ts")).toContain("clearCanvasHistories();");
  });
});

describe("canvas history: when it is written", () => {
  const read = (file: string) =>
    readFileSync(join(process.cwd(), "src/modules/requirements/components/canvas", file), "utf8");

  it("only while the stacks hold the history of the canvas it is written under", () => {
    const persist = read("use-history-persistence.ts");
    expect(persist).toMatch(/if \(loadedFor !== key\) return;\s*saveHistory\(/);
    expect(persist).toContain("load(key, loadHistory(");
  });

  it("loading for a canvas with no saved history empties what the stacks held", () => {
    const undo = read("use-canvas-undo.ts");
    expect(undo).toContain("setUndos(saved ? saved.undos.map(key) : emptied);");
    expect(undo).toContain("setRedos(saved ? saved.redos.map(key) : emptied);");
  });
});
