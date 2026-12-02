import { describe, expect, it, vi } from "vitest";
import { createRefusalLog } from "../refusal-log";

function setup() {
  let clock = 0;
  const write = vi.fn();
  return { write, log: createRefusalLog(write, () => clock), at: (ms: number) => (clock = ms) };
}

describe("createRefusalLog", () => {
  it("writes the area and the reason code and nothing else", () => {
    const { log, write } = setup();
    log("folder", "executable");
    expect(write).toHaveBeenCalledExactlyOnceWith("[folder] refused: executable");
  });

  it("replaces anything that is not a plain code, so a path or text cannot reach the line", () => {
    const { log, write } = setup();
    log("C:\\Users\\alice\\plans", "<b>note text</b>\nINFO forged line");
    expect(write).toHaveBeenCalledExactlyOnceWith("[other] refused: other");
  });

  it("writes one line per kind per window and reports how many were held back", () => {
    const { log, write, at } = setup();
    for (let i = 0; i < 5; i++) log("stickies", "rate-limited");
    expect(write).toHaveBeenCalledTimes(1);
    at(60_000);
    log("stickies", "rate-limited");
    expect(write).toHaveBeenLastCalledWith(
      "[stickies] refused: rate-limited (4 more since the last line)",
    );
    at(120_000);
    log("stickies", "rate-limited");
    expect(write).toHaveBeenLastCalledWith("[stickies] refused: rate-limited");
  });

  it("keeps kinds apart", () => {
    const { log, write } = setup();
    log("stickies", "unauthenticated");
    log("stickies", "forbidden");
    log("dispatch", "bad-token");
    expect(write).toHaveBeenCalledTimes(3);
  });
});
