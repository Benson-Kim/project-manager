import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  takeUserSlot: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@/lib/auth/provider", () => ({ auth: { getSession: mocks.getSession } }));
vi.mock("@/lib/rate-limit", () => ({ takeUserSlot: mocks.takeUserSlot }));
vi.mock("@/modules/projects/repository/section-markers", () => ({
  listSectionContent: mocks.list,
}));

import * as route from "../route";

const call = (id: string) =>
  route.GET(new NextRequest(`http://localhost/api/projects/${id}/section-markers`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getSession.mockResolvedValue({ userId: 4 });
  mocks.takeUserSlot.mockReturnValue({ allowed: true });
  mocks.list.mockResolvedValue([{ key: "notes", hasContent: true, stamp: 5 }]);
});

describe("GET /api/projects/[id]/section-markers", () => {
  it("answers for the signed-in person only, without caching", async () => {
    const response = await call("7");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.list).toHaveBeenCalledWith(7, 4);
    expect(await response.json()).toEqual([{ key: "notes", hasContent: true, stamp: 5 }]);
  });

  it("refuses a signed-out caller before reading anything", async () => {
    mocks.getSession.mockResolvedValue(null);
    const response = await call("7");
    expect(response.status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("refuses a caller over the read quota", async () => {
    mocks.takeUserSlot.mockReturnValue({ allowed: false, retryAfterSeconds: 3 });
    expect((await call("7")).status).toBe(429);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it.each(["0", "07", "-1", "1.5", "abc", "2147483648", "7 OR 1=1"])(
    "does not look up the id %s",
    async (id) => {
      const response = await call(id);
      expect(await response.json()).toEqual([]);
      expect(mocks.list).not.toHaveBeenCalled();
    },
  );

  it("answers a project the reader cannot open exactly like a missing one", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const answer = async (error: Error) => {
      mocks.list.mockRejectedValueOnce(error);
      const response = await call("7");
      return [response.status, [...response.headers], await response.text()];
    };
    expect(await answer(new AppError("FORBIDDEN_ROW", "no"))).toEqual(
      await answer(new AppError("NOT_FOUND", "no")),
    );
  });

  it("only reads", () => {
    expect(Object.keys(route)).toEqual(["GET"]);
  });
});
