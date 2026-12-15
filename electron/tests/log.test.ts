import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consoleLogger, createLogger, singleLine } from "../log";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-log-"));
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const files = () => fs.readdirSync(dir).sort();

describe("createLogger", () => {
  it("rotates while running, keeping three old files", () => {
    const log = createLogger(dir, "main.log", 200);
    for (let i = 0; i < 40; i++) log.info(`line ${i} ${"x".repeat(40)}`);
    expect(files()).toEqual(["main.log", "main.log.1", "main.log.2", "main.log.3"]);
    expect(fs.statSync(path.join(dir, "main.log")).size).toBeLessThanOrEqual(200);
    expect(fs.readFileSync(path.join(dir, "main.log"), "utf8")).toContain("line 39");
  });

  it("leaves the Windows user name out of every line", () => {
    const log = createLogger(dir);
    log.info("copied to C:\\Users\\alice\\OneDrive\\a.bak");
    log.error("failed", new Error("cannot open C:\\Users\\alice\\x.bak"));
    const text = fs.readFileSync(log.file, "utf8");
    expect(text).toContain("~\\OneDrive\\a.bak");
    expect(text).not.toContain("alice");
  });

  it("rotates a file that is already too big on its first write", () => {
    fs.writeFileSync(path.join(dir, "main.log"), "x".repeat(500));
    createLogger(dir, "main.log", 200).info("after start");
    expect(fs.statSync(path.join(dir, "main.log.1")).size).toBe(500);
    expect(fs.readFileSync(path.join(dir, "main.log"), "utf8")).toContain("after start");
  });

  it("swallows a console that went away (EPIPE) instead of an uncaught exception", () => {
    createLogger(dir);
    const listeners = [
      process.stdout.listenerCount("error"),
      process.stderr.listenerCount("error"),
    ];
    createLogger(dir, "other.log");
    // Guarded once per process, however many loggers there are.
    expect([process.stdout.listenerCount("error"), process.stderr.listenerCount("error")]).toEqual(
      listeners,
    );
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE" });
    expect(() => process.stdout.emit("error", epipe)).not.toThrow();
    expect(() => process.stderr.emit("error", epipe)).not.toThrow();
  });

  it("keeps logging to the file when the console write throws", () => {
    vi.mocked(process.stdout.write).mockImplementation(() => {
      throw new Error("write EPIPE");
    });
    const log = createLogger(dir);
    expect(() => log.info("still here")).not.toThrow();
    expect(fs.readFileSync(log.file, "utf8")).toContain("still here");
  });

  it("strips ANSI CSI/OSC sequences and applies singleLine in consoleLogger", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    consoleLogger.warn("first\r\n\u001b[31mfake ERROR line\u001b[0m");
    expect(spy).toHaveBeenCalledWith("first\\r\\n fake ERROR line ");
    expect(singleLine("ok\u001b]0;forged\u0007")).toBe("ok ");
  });
});
