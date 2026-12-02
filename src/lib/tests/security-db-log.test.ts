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

vi.mock("../../../electron/sql-service", () => ({
  isListening: vi.fn(),
  getServiceState: vi.fn(),
  startService: vi.fn(),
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

const connectionErrors = ["ETIMEOUT", "ESOCKET", "ELOGIN", "ECONNCLOSED", "ENOTOPEN"];

describe("the desktop probe and the web probe agree on what is silence", () => {
  beforeEach(() => {
    driver.connect = async () => ({});
  });

  it.each(connectionErrors)("a failed connection with code %s", async (code) => {
    const error = new driver.ConnectionError("connection failed", code);
    failingConnect(error);
    expect(await servesRequests(target)).toBe(!isUnreachable(error));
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
