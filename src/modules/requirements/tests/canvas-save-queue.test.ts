import { describe, expect, it } from "vitest";
import { saveQueue } from "../canvas/save-queue";

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

describe("saveQueue", () => {
  it("starts a save only when the one before it has finished", async () => {
    const enqueue = saveQueue();
    const log: string[] = [];
    const slow = gate();
    const add = enqueue(async () => {
      log.push("add start");
      await slow.opened;
      log.push("add end");
      return "added";
    });
    const move = enqueue(async () => {
      log.push("move start");
      return "moved";
    });
    await Promise.resolve();
    expect(log).toEqual(["add start"]);
    slow.open();
    expect(await Promise.all([add, move])).toEqual(["added", "moved"]);
    expect(log).toEqual(["add start", "add end", "move start"]);
  });

  it("answers each save with its own result", async () => {
    const enqueue = saveQueue();
    const results = await Promise.all([1, 2, 3].map((n) => enqueue(async () => n * 10)));
    expect(results).toEqual([10, 20, 30]);
  });

  it("lets a failed save fail for its caller alone and still runs the next", async () => {
    const enqueue = saveQueue();
    const broken = enqueue(async () => {
      throw new Error("offline");
    });
    const next = enqueue(async () => "saved");
    await expect(broken).rejects.toThrow("offline");
    await expect(next).resolves.toBe("saved");
  });

  it("starts again at once when nothing is waiting", async () => {
    const enqueue = saveQueue();
    await enqueue(async () => 1);
    await expect(enqueue(async () => 2)).resolves.toBe(2);
  });

  it("keeps separate queues apart", async () => {
    const one = saveQueue();
    const other = saveQueue();
    const slow = gate();
    void one(() => slow.opened);
    await expect(other(async () => "free")).resolves.toBe("free");
    slow.open();
  });
});
