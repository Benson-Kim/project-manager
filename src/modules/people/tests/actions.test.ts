import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@/lib/auth/types";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));

let session: Session = { userId: 7, username: "pm", role: "User" };
vi.mock("@/lib/auth/provider", () => ({
  auth: {
    getSession: () => Promise.resolve(session),
    requireSession: () => Promise.resolve(session),
  },
}));

const execProc = vi.fn();
vi.mock("@/lib/db", () => ({
  execProc: (...args: unknown[]) => execProc(...args) as Promise<unknown[]>,
}));

import { AppError } from "@/lib/errors";
import {
  createPersonAction,
  mergePeopleAction,
  offboardPersonAction,
  previewOffboardAction,
} from "../actions";

beforeEach(() => {
  execProc.mockReset();
  session = { userId: 7, username: "pm", role: "User" };
});

describe("people actions", () => {
  it.each([
    ["merge", () => mergePeopleAction({ sourcePersonId: 3, targetPersonId: 4, rowVer: 1 })],
    ["preview", () => previewOffboardAction({ personId: 3 })],
    [
      "offboard",
      () =>
        offboardPersonAction({ personId: 3, reassignments: [], deactivateUser: false, rowVer: 1 }),
    ],
  ])("refuses %s to anyone but an administrator, before any proc runs", async (_name, run) => {
    const result = await run();
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("FORBIDDEN");
    expect(execProc).not.toHaveBeenCalled();
  });

  it("lets an administrator merge", async () => {
    session = { userId: 1, username: "admin", role: "Admin" };
    execProc.mockResolvedValue([]);
    const result = await mergePeopleAction({ sourcePersonId: 3, targetPersonId: 4, rowVer: 1 });
    expect(result).toEqual({ ok: true, data: { personId: 4 } });
  });

  it("passes a project manager's add to the proc, which decides", async () => {
    execProc.mockResolvedValue([{ PersonId: 9, RowVer: 1 }]);
    const result = await createPersonAction({ displayName: "Sam" });
    expect(result).toEqual({ ok: true, data: { personId: 9, rowVer: 1 } });
  });

  it("maps the proc's refusals to their codes", async () => {
    execProc.mockRejectedValueOnce(new AppError("FORBIDDEN_ROW", "no"));
    const forbidden = await createPersonAction({ displayName: "Sam" });
    expect(forbidden.ok ? null : forbidden.error.code).toBe("FORBIDDEN_ROW");

    session = { userId: 1, username: "admin", role: "Admin" };
    execProc.mockRejectedValueOnce(new AppError("CONFLICT", "stale"));
    const stale = await mergePeopleAction({ sourcePersonId: 3, targetPersonId: 4, rowVer: 1 });
    expect(stale.ok ? null : stale.error.code).toBe("CONFLICT");
  });

  it("refuses a merge of one person into themselves as a validation error", async () => {
    session = { userId: 1, username: "admin", role: "Admin" };
    const result = await mergePeopleAction({ sourcePersonId: 4, targetPersonId: 4, rowVer: 1 });
    expect(result.ok ? null : result.error.code).toBe("VALIDATION");
    expect(execProc).not.toHaveBeenCalled();
  });
});
