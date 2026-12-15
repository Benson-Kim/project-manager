import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
vi.mock("../auth/provider", () => ({ auth: { getSession: () => getSession() } }));
vi.mock("../refusal-log", () => ({ logRefusal: vi.fn() }));

import { AppError } from "../errors";
import {
  acquireExportSlot,
  MAX_CONCURRENT_EXPORTS_PER_USER,
  resetExportSlots,
} from "../export-limit";
import { exportRoute, type ExportFile } from "../export-route";
import { PdfLimitError } from "../pdf";
import { resetRateLimits } from "../rate-limit";

const FILE: ExportFile = {
  body: "a,b",
  contentType: "text/csv; charset=utf-8",
  fileName: "rows-2.csv",
};
const build = vi.fn<() => Promise<ExportFile | null>>();
const get = () =>
  exportRoute<{ id: string }>("test", build)(new Request("http://localhost/x"), {
    params: Promise.resolve({ id: "2" }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  resetExportSlots();
  getSession.mockResolvedValue({ userId: 7, role: "User" });
  build.mockResolvedValue(FILE);
});

describe("exportRoute", () => {
  it("downloads the file under the name the route gave", async () => {
    const reply = await get();
    expect(reply.status).toBe(200);
    expect(reply.headers.get("Content-Disposition")).toBe('attachment; filename="rows-2.csv"');
    expect(await reply.text()).toBe("a,b");
  });

  it("builds nothing for someone who is not signed in", async () => {
    getSession.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(build).not.toHaveBeenCalled();
  });

  it("answers the same 404 for no record and for one the reader may not open", async () => {
    build.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(404);
    build.mockRejectedValueOnce(new AppError("FORBIDDEN_ROW", "no"));
    expect((await get()).status).toBe(404);
  });

  it("answers 422 when the document is too large to draw", async () => {
    build.mockRejectedValueOnce(new PdfLimitError("too large"));
    expect((await get()).status).toBe(422);
  });

  it("refuses while the person's exports are all running, and says when to retry", async () => {
    for (let i = 0; i < MAX_CONCURRENT_EXPORTS_PER_USER; i++) acquireExportSlot(7);
    const reply = await get();
    expect(reply.status).toBe(429);
    expect(Number(reply.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(build).not.toHaveBeenCalled();
  });

  it("gives its place back after a success, a refusal and a failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await get();
      build.mockResolvedValueOnce(null);
      await get();
      build.mockRejectedValueOnce(new Error("boom"));
      expect((await get()).status).toBe(500);
    } finally {
      error.mockRestore();
    }
    for (let i = 0; i < MAX_CONCURRENT_EXPORTS_PER_USER; i++) {
      expect(acquireExportSlot(7).acquired).toBe(true);
    }
  });
});
