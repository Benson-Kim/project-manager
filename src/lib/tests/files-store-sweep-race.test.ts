import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const beforeRename = vi.hoisted(() => vi.fn<(to: string) => Promise<void>>());
vi.mock("node:fs/promises", async (importActual) => {
  const actual = await importActual<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (from: string, to: string) => {
      await beforeRename(to);
      return actual.rename(from, to);
    },
  };
});

import { commitUpload, resolveStoredFile, storagePathOf, TEMP_DIR } from "../files/store";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "pm-race-"));
  await mkdir(path.join(root, TEMP_DIR));
  beforeRename.mockReset().mockResolvedValue(undefined);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function received() {
  const sha256 = createHash("sha256").update("photo").digest("hex");
  const tempPath = path.join(root, TEMP_DIR, "upload");
  await writeFile(tempPath, "photo");
  return { tempPath, sha256, size: 5 };
}

const removeShard = (to: string) => rm(path.dirname(path.dirname(to)), { recursive: true });

describe("an upload landing while the sweep removes its empty folder", () => {
  it("makes the folder again and keeps the file", async () => {
    beforeRename.mockImplementationOnce(removeShard);
    const upload = await received();
    const committed = await commitUpload(root, upload);
    await committed.settle(true);
    expect(committed.storagePath).toBe(storagePathOf(upload.sha256));
    const stored = resolveStoredFile(root, storagePathOf(upload.sha256));
    expect(await readFile(stored, "utf8")).toBe("photo");
  });

  it("gives up with the real error when the folder never stays", async () => {
    beforeRename.mockImplementation(removeShard);
    await expect(commitUpload(root, await received())).rejects.toMatchObject({ code: "ENOENT" });
    expect(beforeRename.mock.calls.length).toBeLessThan(10);
  });
});
