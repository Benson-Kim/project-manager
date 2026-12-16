import { describe, expect, it, vi } from "vitest";
import { AppError, DatabaseTimeoutError, DatabaseUnavailableError } from "../errors";
import { withNonOutageFallback } from "../fallback";

describe("withNonOutageFallback", () => {
  it("returns resolved values untouched", async () => {
    await expect(withNonOutageFallback(Promise.resolve(42), "test.ok", 0)).resolves.toBe(42);
  });

  it("rethrows DatabaseUnavailableError and DatabaseTimeoutError instead of masking outages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(
        withNonOutageFallback(Promise.reject(new DatabaseUnavailableError()), "test.unavail", []),
      ).rejects.toBeInstanceOf(DatabaseUnavailableError);
      await expect(
        withNonOutageFallback(Promise.reject(new DatabaseTimeoutError()), "test.timeout", []),
      ).rejects.toBeInstanceOf(DatabaseTimeoutError);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("logs a structured warning and returns fallback for non-outage errors", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const value = await withNonOutageFallback(
        Promise.reject(new AppError("NOT_FOUND", "missing row")),
        "test.pref",
        null,
      );
      expect(value).toBeNull();
      expect(warn).toHaveBeenCalledWith(
        "[fallback]",
        expect.objectContaining({
          scope: "test.pref",
          reason: "missing row",
          appCode: "NOT_FOUND",
        }),
      );
    } finally {
      warn.mockRestore();
    }
  });
});
