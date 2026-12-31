import { describe, expect, it, vi } from "vitest";
import type { WithRowVer } from "../use-drawing-save";
import { renameFromOpened } from "../rename-from-opened";

const opened = { name: "Kick-off", rowVer: 10 };
const HELD = 25;

function setup() {
  const send = vi.fn(async (rowVer: number) => ({ ok: true as const, data: { RowVer: rowVer } }));
  const queued = vi.fn();
  const withRowVer: WithRowVer = (task) => {
    queued();
    return task(HELD);
  };
  return { send, queued, withRowVer };
}

describe("renameFromOpened", () => {
  it("renames between the board's own saves, under the version they left", async () => {
    const { send, queued, withRowVer } = setup();
    await renameFromOpened(opened, "Kick-off", withRowVer, send);
    expect(queued).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledExactlyOnceWith(HELD);
  });

  it("sends the opened version, outside the save queue, once the name changed elsewhere", async () => {
    const { send, queued, withRowVer } = setup();
    await renameFromOpened(opened, "Renamed by another", withRowVer, send);
    expect(queued).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledExactlyOnceWith(opened.rowVer);
  });
});
