import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/modules/auth/actions", () => ({ logoutAction: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useEffect: (effect: () => void) => {
    effect();
  },
}));

import { ClearPendingLink } from "../../../app/login/clear-pending-link";
import { SignOutForm } from "../../../components/shell/sign-out-form";
import { readPendingCrossLink, setPendingCrossLink } from "../components/pending-link-storage";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

const posted: unknown[] = [];

class RecordingChannel {
  addEventListener() {}
  removeEventListener() {}
  postMessage(data: unknown) {
    posted.push(data);
  }
  close() {}
}

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "tests" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const PICKED = {
  moduleKey: "risks-issues",
  projectId: 2,
  entityId: 9,
  subEntityId: null,
  anchorKind: "record",
  anchorKey: "row:9",
  label: "Vendor bottleneck",
} as const;

describe("a pending cross-link does not outlive the person who picked it", () => {
  beforeEach(() => {
    posted.length = 0;
    vi.stubGlobal("window", { sessionStorage: new MemoryStorage() });
    vi.stubGlobal("BroadcastChannel", RecordingChannel);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("the sign-out form drops it from this tab and tells the other tabs before it posts", () => {
    setPendingCrossLink(PICKED, { x: 0, y: 0 });
    expect(readPendingCrossLink()?.label).toBe("Vendor bottleneck");
    posted.length = 0;

    const form = SignOutForm({ children: null });
    (form.props as { onSubmit: () => void }).onSubmit();

    expect(readPendingCrossLink()).toBeNull();
    expect(posted).toEqual([{ type: "clear" }]);
  });

  it("the login page drops what an expired or revoked session left in the tab", () => {
    setPendingCrossLink(PICKED, { x: 0, y: 0 });

    ClearPendingLink();

    expect(readPendingCrossLink()).toBeNull();
  });

  it("every sign-out form in the app is the one that clears it", () => {
    const forms = sourceFiles("src")
      .filter((file) => /action=\{\s*logoutAction\s*\}/.test(read(file)))
      .map((file) => file.replace(/\\/g, "/"));
    expect(forms).toEqual(["src/components/shell/sign-out-form.tsx"]);
    const form = read("src/components/shell/sign-out-form.tsx");
    expect(form).toMatch(/onSubmit=\{clearTabState\}/);
    expect(form).toMatch(/const clearTabState = \(\) => \{\s*clearClientSessionState\(\);/);
    for (const file of ["header-actions", "sidebar-content"]) {
      expect(read(`src/components/shell/${file}.tsx`), file).toContain("<SignOutForm>");
    }
    const clientStorage = read("src/lib/auth/client-storage.ts");
    expect(clientStorage).toContain("pm:pending-cross-link:v1");
    expect(clientStorage).toContain("pm-pending-cross-link");
  });

  it("the idle sign-out clears it before the sign-out is requested", () => {
    const source = read("src/modules/auth/components/idle-sign-out.tsx");
    const clear = source.indexOf("clearClientSessionState();");
    const signOut = source.indexOf("idleSignOutAction()");
    expect(clear).toBeGreaterThan(-1);
    expect(signOut).toBeGreaterThan(clear);
  });

  it("the login page renders the component that clears it", () => {
    expect(read("src/app/login/page.tsx")).toContain("<ClearPendingLink />");
  });
});
