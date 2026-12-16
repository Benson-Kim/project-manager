import { beforeEach, describe, expect, it, vi } from "vitest";

const driver = vi.hoisted(() => {
  class ConnectionError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.name = "ConnectionError";
      this.code = code;
    }
  }
  class RequestError extends Error {
    code: string;
    number?: number;
    constructor(message: string, code: string) {
      super(message);
      this.name = "RequestError";
      this.code = code;
    }
  }
  return {
    connect: undefined as unknown as () => Promise<unknown>,
    ConnectionError,
    RequestError,
  };
});

vi.mock("mssql", () => {
  class ConnectionPool {
    connect() {
      return driver.connect();
    }
  }
  const sql = {
    ConnectionPool,
    ConnectionError: driver.ConnectionError,
    RequestError: driver.RequestError,
  };
  return { default: sql, ...sql };
});

vi.mock("../windows-sql-service", () => ({
  isListening: vi.fn(),
  getServiceState: vi.fn(),
  startService: vi.fn(),
  defaultWindowsSqlServiceAdapter: {
    isListening: vi.fn(),
    getServiceState: vi.fn(),
    startService: vi.fn(),
  },
}));

import { servesRequests } from "../../../electron/db";
import { isUnreachable } from "../db";

const target = { host: "127.0.0.1", port: 14330, user: "pm_app", password: "x", database: "d" };

function failingConnect(error: Error) {
  driver.connect = () => Promise.reject(error);
}

function failingRequest(error: Error) {
  driver.connect = async () => ({
    request: () => ({ execute: () => Promise.reject(error) }),
    close: async () => undefined,
  });
}

// ELOGIN was here until 2026-12-04; it is the one code the two read differently now.
const connectionErrors = ["ETIMEOUT", "ESOCKET", "ECONNCLOSED", "ENOTOPEN"];

describe("the desktop probe and the web probe agree on what is silence", () => {
  beforeEach(() => {
    driver.connect = async () => ({});
  });

  it.each(connectionErrors)("a failed connection with code %s", async (code) => {
    const error = new driver.ConnectionError("connection failed", code);
    failingConnect(error);
    expect(await servesRequests(target)).toBe(!isUnreachable(error));
  });

  /**
   * A server that refuses the app's credentials is not serving it, so the probe must still
   * call it not ready. But it is answering, so the request path must not call it an outage:
   * doing so started a recovery that retried the same rejected login until its deadline and
   * then reported the database down, with the real cause never surfacing.
   */
  it("parts company over a refused login, on purpose", async () => {
    const error = new driver.ConnectionError("Login failed.", "ELOGIN");
    failingConnect(error);

    expect(await servesRequests(target)).toBe(false);
    expect(isUnreachable(error)).toBe(false);
  });

  it.each(["ETIMEOUT", "ESOCKET", "ECONNCLOSED", "ENOTOPEN", "EREQUEST"])(
    "a failed request with code %s",
    async (code) => {
      const error = new driver.RequestError("request failed", code);
      failingRequest(error);
      expect(await servesRequests(target)).toBe(!isUnreachable(error));
    },
  );
});
