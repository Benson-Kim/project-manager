import path from "path";
import { describe, expect, it, vi } from "vitest";
import { bundledPageUrl, serveBundledPages } from "../bundled-page";

function serve() {
  const readFile = vi.fn<(file: string) => Promise<Uint8Array<ArrayBuffer>>>(
    async () => new Uint8Array([1, 2]),
  );
  let handler!: (request: { url: string }) => Promise<Response>;
  serveBundledPages({ handle: (_scheme, h) => void (handler = h) }, "/app", readFile);
  return { readFile, get: (url: string) => handler({ url }) };
}

describe("bundled pages", () => {
  it("serves a page from the bundle folder, with its query left out of the file name", async () => {
    const { readFile, get } = serve();
    const reply = await get(bundledPageUrl("licence.html", { view: "feedback" }));
    expect(reply.status).toBe(200);
    expect(reply.headers.get("content-type")).toContain("text/html");
    expect(readFile).toHaveBeenCalledWith(path.join("/app", "licence.html"));
  });

  it.each([
    "modulus://app/main.js",
    "modulus://app/../licence.html/../package.json",
    "modulus://app/%2e%2e%2flicence.html",
    "modulus://app/constructor",
    "modulus://other/licence.html",
  ])("refuses %s", async (url) => {
    const { readFile, get } = serve();
    expect((await get(url)).status).toBe(404);
    expect(readFile).not.toHaveBeenCalled();
  });
});
