import { describe, expect, it } from "vitest";
import { readAllPages } from "../repository/paging";

/**
 * A report quotes the register, so it has to read all of it. A project with more open risks than
 * one page holds is exactly the project whose reports must not undercount them.
 */

const rows = (total: number, page: number, pageSize: number) => {
  const start = (page - 1) * pageSize;
  return Array.from({ length: Math.max(0, Math.min(pageSize, total - start)) }, (_, i) => ({
    id: start + i + 1,
    TotalCount: total,
  }));
};

describe("reading a whole register", () => {
  it("reads one page when the register fits in one", async () => {
    const pages: number[] = [];
    const all = await readAllPages((page, pageSize) => {
      pages.push(page);
      return Promise.resolve(rows(3, page, pageSize));
    }, 10);
    expect(pages).toEqual([1]);
    expect(all).toHaveLength(3);
  });

  it("follows the count on the first page to the end of the register", async () => {
    const pages: number[] = [];
    const all = await readAllPages((page, pageSize) => {
      pages.push(page);
      return Promise.resolve(rows(25, page, pageSize));
    }, 10);
    expect(pages).toEqual([1, 2, 3]);
    expect(all.map((row) => row.id)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
  });

  it("stops on an empty page rather than asking forever", async () => {
    let calls = 0;
    const all = await readAllPages((page) => {
      calls += 1;
      return Promise.resolve(page === 1 ? [{ id: 1, TotalCount: 500 }] : []);
    }, 10);
    expect(calls).toBe(2);
    expect(all).toHaveLength(1);
  });

  it("reads an empty register without asking for a second page", async () => {
    let calls = 0;
    const all = await readAllPages(() => {
      calls += 1;
      return Promise.resolve([] as Array<{ TotalCount?: number }>);
    }, 10);
    expect(calls).toBe(1);
    expect(all).toEqual([]);
  });
});
