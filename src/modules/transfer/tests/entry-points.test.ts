import { beforeEach, describe, expect, it, vi } from "vitest";
import { transferFileName } from "../file-name";
import { isTransferModuleKey, transferDownloadHref, TRANSFER_MODULE_KEYS } from "../module-keys";

const buildTransferExport = vi.fn();
const can = vi.fn();
const takeUserSlot = vi.fn();

vi.mock("../export-file", () => ({
  buildTransferExport: (...a: unknown[]) => buildTransferExport(...a),
}));
vi.mock("@/lib/auth/rbac", () => ({ can: (...a: unknown[]) => can(...a) }));
vi.mock("@/lib/rate-limit", () => ({ takeUserSlot: (...a: unknown[]) => takeUserSlot(...a) }));

const { transferExportRoute, parseTransferProjectId, refuseUnauthenticated } =
  await import("../export-route");

const request = new Request("http://localhost/x");
const session = { userId: 7, role: "User" } as never;
const context = (id: string, module: string) => ({ params: Promise.resolve({ id, module }) });

describe("the modules that travel", () => {
  it("names the three and refuses anything else", () => {
    expect([...TRANSFER_MODULE_KEYS]).toEqual(["requirements", "key-deliverables", "governance"]);
    expect(isTransferModuleKey("governance")).toBe(true);
    expect(isTransferModuleKey("stakeholders")).toBe(false);
  });

  it("points each module's link at its own file", () => {
    expect(transferDownloadHref(12, "requirements")).toBe("/api/projects/12/transfer/requirements");
  });
});

describe("the name a saved copy carries", () => {
  it("joins the project and what was saved", () => {
    expect(transferFileName("Harbour works", "governance")).toBe(
      "Harbour works governance.modulus",
    );
  });

  it("keeps a project name that cleans away to nothing from losing the file its name", () => {
    expect(transferFileName("///", "requirements")).toBe("requirements.modulus");
  });
});

describe("the download route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    can.mockReturnValue(true);
    takeUserSlot.mockReturnValue({ allowed: true });
    buildTransferExport.mockResolvedValue({ fileName: "a b.modulus", contents: "{}" });
  });

  it("reads only a positive id inside the integer range", () => {
    expect(parseTransferProjectId("12")).toBe(12);
    expect(parseTransferProjectId("0")).toBeNull();
    expect(parseTransferProjectId("-1")).toBeNull();
    expect(parseTransferProjectId("9999999999")).toBeNull();
  });

  it("asks nobody to sign in twice", () => {
    expect(refuseUnauthenticated(request).status).toBe(401);
  });

  it("answers not found for a module that does not travel", async () => {
    const res = await transferExportRoute(request, session, context("3", "stakeholders"));
    expect(res.status).toBe(404);
    expect(buildTransferExport).not.toHaveBeenCalled();
  });

  it("answers not found, never forbidden, when the role may not read the module", async () => {
    can.mockReturnValue(false);
    const res = await transferExportRoute(request, session, context("3", "governance"));
    expect(res.status).toBe(404);
  });

  it("holds the person to the shared export window", async () => {
    takeUserSlot.mockReturnValue({ allowed: false, retryAfterSeconds: 30 });
    const res = await transferExportRoute(request, session, context("3", "governance"));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
  });

  it("hands back the file as a download that is never framed or cached", async () => {
    const res = await transferExportRoute(request, session, context("3", "requirements"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("{}");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(buildTransferExport).toHaveBeenCalledWith("requirements", {
      projectId: 3,
      actorUserId: 7,
    });
  });
});
