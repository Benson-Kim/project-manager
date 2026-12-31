import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countMissingAttachments } from "../attachment-check";

const rows = vi.hoisted(() => [] as { hash: string; records: number }[]);
vi.mock("../db", () => ({
  connect: async () => ({
    close: async () => undefined,
    request: () => ({ query: async () => ({ recordset: rows }) }),
  }),
}));

const target = { host: "127.0.0.1", port: 1433, user: "pm", password: "x", database: "P" };
const hash = (c: string) => c.repeat(64);
let dir: string;

const shard = (h: string) => path.join(dir, h.slice(0, 2), h.slice(2, 4));
const store = (h: string) => {
  fs.mkdirSync(shard(h), { recursive: true });
  fs.writeFileSync(path.join(shard(h), h), "bytes");
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-missing-"));
  rows.length = 0;
  rows.push({ hash: hash("a"), records: 1 }, { hash: hash("b"), records: 2 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("attachment records without a file", () => {
  it("counts records, not files", async () => {
    store(hash("a"));
    expect(await countMissingAttachments(target, dir)).toBe(2);
    store(hash("b"));
    expect(await countMissingAttachments(target, dir)).toBe(0);
  });

  it("counts all of them when there is no folder, or attachments are off", async () => {
    expect(await countMissingAttachments(target, path.join(dir, "none"))).toBe(3);
    expect(await countMissingAttachments(target, undefined)).toBe(3);
  });

  it("does not follow a linked shard folder", async () => {
    store(hash("a"));
    const elsewhere = path.join(dir, "elsewhere");
    fs.renameSync(path.join(dir, "aa"), elsewhere);
    fs.symlinkSync(elsewhere, path.join(dir, "aa"), "junction");
    expect(await countMissingAttachments(target, dir)).toBe(3);
  });
});
