import { describe, expect, it } from "vitest";
import { projectLinkAddress, publicOrigin } from "../feed-origin";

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

describe("projectLinkAddress", () => {
  it("prefers the web edition's own address", () => {
    expect(
      projectLinkAddress({ AUTH_URL: "https://pm.example.com", CALENDAR_FEED_PORT: "47614" }),
    ).toEqual({ origin: "https://pm.example.com", reach: "anywhere" });
  });

  it("gives the desktop's local address, for this computer only", () => {
    expect(
      projectLinkAddress({ AUTH_URL: "http://127.0.0.1:49152", CALENDAR_FEED_PORT: "47614" }),
    ).toEqual({ origin: "http://127.0.0.1:47614", reach: "this-computer" });
  });

  it.each([undefined, "", "0", "70000", "abc"])("is null without a usable port (%s)", (port) => {
    expect(
      projectLinkAddress({ AUTH_URL: "http://127.0.0.1:49152", CALENDAR_FEED_PORT: port }),
    ).toBeNull();
  });
});
