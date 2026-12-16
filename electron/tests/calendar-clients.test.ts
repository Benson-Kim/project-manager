import { randomBytes } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextServerEnv } from "../next-server";

const opts = {
  db: { host: "127.0.0.1", port: 14330, database: "ProjectManager", user: "pm_web", password: "p" },
  authSecret: "s",
};

async function serverEnv(surrounding: Record<string, string> = {}) {
  const { CALENDAR_CLIENTS } = await import("../calendar-clients.js");
  const calendar = { tokenKey: "k", loopbackPort: 47613, ...CALENDAR_CLIENTS };
  return nextServerEnv({ ...opts, calendar }, 3001, surrounding);
}

describe("calendar clients built into the release", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("reach the server when the release has them", async () => {
    const googleClientSecret = randomBytes(12).toString("hex");
    vi.stubGlobal("__CALENDAR_CLIENTS__", {
      googleClientId: "google-client",
      googleClientSecret,
      microsoftClientId: "microsoft-client",
    });
    expect(await serverEnv()).toMatchObject({
      CALENDAR_GOOGLE_CLIENT_ID: "google-client",
      CALENDAR_GOOGLE_CLIENT_SECRET: googleClientSecret,
      CALENDAR_MICROSOFT_CLIENT_ID: "microsoft-client",
    });
  });

  it("are empty without them, whatever the surrounding environment holds", async () => {
    const env = await serverEnv({
      CALENDAR_GOOGLE_CLIENT_ID: "other",
      CALENDAR_GOOGLE_CLIENT_SECRET: "other",
      CALENDAR_MICROSOFT_CLIENT_ID: "other",
    });
    expect(env).toMatchObject({
      CALENDAR_GOOGLE_CLIENT_ID: "",
      CALENDAR_GOOGLE_CLIENT_SECRET: "",
      CALENDAR_MICROSOFT_CLIENT_ID: "",
    });
  });
});
