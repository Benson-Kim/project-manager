import { expect, it, vi } from "vitest";
import { quotaNotice } from "../components/quota-notice";

const saved = { ok: true, data: {} } as const;
const full = { ok: false, error: { code: "QUOTA_EXCEEDED", message: "No room" } } as const;
const down = { ok: false, error: { code: "INTERNAL", message: "Down" } } as const;

it("says once that there is no room, until a save goes through", () => {
  const tell = vi.fn();
  const notice = quotaNotice(tell);
  for (const result of [down, full, full, down, full]) notice(result);
  expect(tell.mock.calls).toEqual([["No room"]]);

  notice(saved);
  notice(full);
  expect(tell).toHaveBeenCalledTimes(2);
});
