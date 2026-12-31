import { describe, expect, it, vi } from "vitest";
import { onlineRetry, retryWhenOnline } from "../retry-when-online";

describe("retrying when the connection returns", () => {
  it("retries once the connection is back, and not before", () => {
    const target = new EventTarget();
    const retry = vi.fn();
    retryWhenOnline(target, retry);
    target.dispatchEvent(new Event("offline"));
    expect(retry).not.toHaveBeenCalled();
    target.dispatchEvent(new Event("online"));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("does nothing after it is stopped", () => {
    const target = new EventTarget();
    const retry = vi.fn();
    retryWhenOnline(target, retry)();
    target.dispatchEvent(new Event("online"));
    expect(retry).not.toHaveBeenCalled();
  });
});

describe("a connection that returns while the save is still failing", () => {
  it("retries as soon as the failure is known, once", () => {
    const target = new EventTarget();
    const online = onlineRetry(target);
    const retry = vi.fn();
    online.watch();
    online.attempted();
    target.dispatchEvent(new Event("online"));
    online.afterFailure(retry)();
    expect(retry).toHaveBeenCalledTimes(1);
    online.afterFailure(retry)();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("waits when the connection has not returned since the save began", () => {
    const target = new EventTarget();
    const online = onlineRetry(target);
    const retry = vi.fn();
    online.watch();
    target.dispatchEvent(new Event("online"));
    online.attempted();
    online.afterFailure(retry)();
    expect(retry).not.toHaveBeenCalled();
  });
});
