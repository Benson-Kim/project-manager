import { describe, expect, it, vi } from "vitest";
import {
  GrammarChecker,
  MAX_GRAMMAR_TEXT_LENGTH,
  MAX_PENDING_CHECKS,
  type WorkerLike,
} from "../grammar";

function harness(opts: { checkTimeoutMs?: number } = {}) {
  let onMessage!: (message: unknown) => void;
  let onExit!: (code: number) => void;
  const worker: WorkerLike = {
    postMessage: vi.fn(),
    kill: vi.fn(() => true),
    onMessage: (listener) => {
      onMessage = listener;
    },
    onExit: (listener) => {
      onExit = listener;
    },
  };
  const warn = vi.fn();
  const checker = new GrammarChecker({
    fork: () => worker,
    readWasm: async () => new Uint8Array([1, 2, 3]),
    dialect: "British",
    warn,
    checkTimeoutMs: opts.checkTimeoutMs ?? 50,
  });
  return {
    checker,
    worker,
    warn,
    ready: () => onMessage({ ready: true }),
    emit: (msg: unknown) => onMessage(msg),
    exit: (code: number) => onExit(code),
  };
}

describe("GrammarChecker", () => {
  it("refuses texts exceeding MAX_GRAMMAR_TEXT_LENGTH without sending to worker", async () => {
    const h = harness();
    h.checker.warm();
    h.ready();
    await expect(h.checker.check("a".repeat(MAX_GRAMMAR_TEXT_LENGTH + 1))).resolves.toBeNull();
    expect(h.worker.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.any(Number) }),
    );
  });

  it("bounds queued checks to MAX_PENDING_CHECKS", async () => {
    const h = harness({ checkTimeoutMs: 5_000 });
    h.checker.warm();
    h.ready();

    const pending = Array.from({ length: MAX_PENDING_CHECKS }, (_, i) =>
      h.checker.check(`Sentence ${i}`),
    );
    await expect(h.checker.check("One too many")).resolves.toBeNull();

    for (let id = 1; id <= MAX_PENDING_CHECKS; id++) {
      h.emit({ id, issues: [] });
    }
    await Promise.all(pending);
    h.checker.stop();
  });

  it("recycles a wedged worker on check timeout and sanitizes failed warnings", async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ checkTimeoutMs: 25 });
      h.checker.warm();
      h.ready();

      h.emit({ failed: "bad line\r\n\u001b[31mFAKE LOG\u001b[0m" });
      expect(h.warn).toHaveBeenCalledWith("[grammar] bad line FAKE LOG");

      const pending = h.checker.check("Hello world");
      await vi.advanceTimersByTimeAsync(25);
      await expect(pending).resolves.toBeNull();
      expect(h.worker.kill).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
