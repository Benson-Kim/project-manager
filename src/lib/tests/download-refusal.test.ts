import { describe, expect, it, vi } from "vitest";
import { failedDownload, refuseBusyDownload, refuseDownload } from "../download-refusal";
import { AppError, DatabaseTimeoutError, DatabaseUnavailableError } from "../errors";
import { PdfLimitError } from "../pdf";

const link = new Request("http://localhost/x?q=<script>", {
  headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
});
const script = new Request("http://localhost/x", { headers: { accept: "*/*" } });

describe("a download that cannot be given", () => {
  it("tells a browser why, on a page that runs nothing and repeats nothing from the request", async () => {
    const reply = refuseDownload(link, 404);
    const page = await reply.text();
    expect(reply.status).toBe(404);
    expect(reply.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(reply.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(reply.headers.get("Cache-Control")).toBe("no-store");
    expect(page).toContain("you do not have access to it");
    expect(page).not.toContain("<script");
  });

  it("gives any other caller the status alone", async () => {
    const reply = refuseDownload(script, 404);
    expect(reply.status).toBe(404);
    expect(await reply.text()).toBe("");
  });

  it("says how long to wait", async () => {
    const reply = refuseBusyDownload(link, { retryAfterSeconds: 12 });
    expect(reply.status).toBe(429);
    expect(reply.headers.get("Retry-After")).toBe("12");
    expect(await reply.text()).toContain("in 12 seconds");
  });

  it("answers absent and forbidden alike, and logs only a real failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const absent = failedDownload(link, "x", new AppError("NOT_FOUND", "a"));
      const forbidden = failedDownload(link, "x", new AppError("FORBIDDEN_ROW", "b"));
      expect([absent.status, forbidden.status]).toEqual([404, 404]);
      expect(await absent.text()).toBe(await forbidden.text());
      expect(failedDownload(link, "x", new PdfLimitError("big")).status).toBe(422);
      expect(error).not.toHaveBeenCalled();
      const failed = failedDownload(link, "x", new Error("secret table"));
      expect(failed.status).toBe(500);
      expect(await failed.text()).not.toContain("secret table");
      expect(error).toHaveBeenCalledOnce();
      expect(failedDownload(link, "x", new DatabaseUnavailableError()).status).toBe(503);
      expect(failedDownload(link, "x", new DatabaseTimeoutError()).status).toBe(503);
    } finally {
      error.mockRestore();
    }
  });
});
