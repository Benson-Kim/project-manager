import { afterEach, describe, expect, it } from "vitest";
import {
  acquireExportSlot,
  EXPORT_CONCURRENCY_RETRY_SECONDS,
  MAX_CONCURRENT_EXPORTS,
  MAX_CONCURRENT_EXPORTS_PER_USER,
  resetExportSlots,
} from "../export-limit";

describe("export concurrency semaphore", () => {
  afterEach(() => {
    resetExportSlots();
  });

  it("caps per-user and global concurrent exports and releases idempotently", () => {
    const u1a = acquireExportSlot(1);
    const u1b = acquireExportSlot(1);
    expect(u1a.acquired).toBe(true);
    expect(u1b.acquired).toBe(true);
    expect(MAX_CONCURRENT_EXPORTS_PER_USER).toBe(2);
    expect(acquireExportSlot(1)).toEqual({
      acquired: false,
      retryAfterSeconds: EXPORT_CONCURRENCY_RETRY_SECONDS,
    });

    const u2a = acquireExportSlot(2);
    const u2b = acquireExportSlot(2);
    expect(u2a.acquired).toBe(true);
    expect(u2b.acquired).toBe(true);
    expect(MAX_CONCURRENT_EXPORTS).toBe(4);
    expect(acquireExportSlot(3)).toEqual({
      acquired: false,
      retryAfterSeconds: EXPORT_CONCURRENCY_RETRY_SECONDS,
    });

    if (u1a.acquired) {
      u1a.release();
      u1a.release();
    }
    const u3a = acquireExportSlot(3);
    expect(u3a.acquired).toBe(true);
  });
});
