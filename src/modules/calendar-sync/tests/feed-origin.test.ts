import { describe, expect, it } from "vitest";
import { publicOrigin } from "../feed-origin";

describe("publicOrigin", () => {
  it("is the server edition's address", () => {
    expect(publicOrigin("https://pm.example.com/")).toBe("https://pm.example.com");
    expect(publicOrigin("http://10.0.0.4:3000")).toBe("http://10.0.0.4:3000");
  });

  it.each([
    "http://127.0.0.1:49152",
    "http://localhost:3000",
    "http://[::1]:3000",
    "http://app.localhost:3000",
    "http://0.0.0.0:3000",
  ])("is none on a loopback address (%s), as the desktop edition serves", (url) => {
    expect(publicOrigin(url)).toBeNull();
  });

  it("is none with no address, or one that does not parse", () => {
    expect(publicOrigin("")).toBeNull();
    expect(publicOrigin("not a url")).toBeNull();
  });
});
