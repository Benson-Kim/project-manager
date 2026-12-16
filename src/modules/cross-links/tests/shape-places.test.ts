import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boardAnchorKey } from "@/modules/bpmn/components/board-model";
import { canvasAnchorKey } from "@/modules/requirements/canvas/gaps";

const read = (path: string) => readFileSync(path, "utf8");

describe("a link made on a drawn shape", () => {
  it("is kept under a key the shape can be found by", () => {
    expect(boardAnchorKey("shape", "Task 1")).toBe("shape:task_1");
    expect(canvasAnchorKey({ Kind: "Requirement", ItemId: 4 })).toBe("requirement:4");
    expect(canvasAnchorKey({ Kind: "Wbs", ItemId: 9 })).toBe("wbs:9");
  });

  it.each([
    ["src/modules/bpmn/components/shape-node.tsx", 'boardAnchorKey("shape", shape.id)'],
    ["src/modules/bpmn/components/pool-node.tsx", 'boardAnchorKey("pool", pool.id)'],
    ["src/modules/bpmn/components/flow-edge.tsx", 'boardAnchorKey("flow", flow.id)'],
    ["src/modules/requirements/components/canvas/item-node.tsx", "canvasAnchorKey(item)"],
    ["src/modules/key-deliverables/components/wbs-diagram.tsx", "`row:${id}`"],
  ])("%s marks where its note is drawn", (file, key) => {
    expect(read(file)).toContain(`data-cl-place={${key}}`);
  });
});
