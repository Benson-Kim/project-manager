import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { calendarClients } = require("../calendar-clients.cjs");

const googleId = "123-example.apps.googleusercontent.com";
const microsoftId = randomUUID();
const secret = randomBytes(12).toString("hex");

describe("calendarClients", () => {
  it("is empty when the release sets nothing", () => {
    const none = { googleClientId: "", googleClientSecret: "", microsoftClientId: "" };
    expect(calendarClients({})).toEqual(none);
    expect(
      calendarClients({ PM_CALENDAR_GOOGLE_CLIENT_ID: " ", PM_CALENDAR_GOOGLE_CLIENT_SECRET: "" }),
    ).toEqual(none);
  });

  it("reads each value, without the spaces around it", () => {
    expect(
      calendarClients({
        PM_CALENDAR_GOOGLE_CLIENT_ID: ` ${googleId}\n`,
        PM_CALENDAR_GOOGLE_CLIENT_SECRET: `${secret}\n`,
        PM_CALENDAR_MICROSOFT_CLIENT_ID: microsoftId,
      }),
    ).toEqual({
      googleClientId: googleId,
      googleClientSecret: secret,
      microsoftClientId: microsoftId,
    });
  });

  it("takes one calendar without the other, and Google without a secret", () => {
    expect(calendarClients({ PM_CALENDAR_GOOGLE_CLIENT_ID: googleId })).toMatchObject({
      googleClientId: googleId,
      googleClientSecret: "",
      microsoftClientId: "",
    });
    expect(calendarClients({ PM_CALENDAR_MICROSOFT_CLIENT_ID: microsoftId })).toMatchObject({
      googleClientId: "",
      microsoftClientId: microsoftId,
    });
  });

  it("stops a release that has a Google client without its secret", () => {
    expect(() =>
      calendarClients({ PM_VERSION: "1.2.3", PM_CALENDAR_GOOGLE_CLIENT_ID: googleId }),
    ).toThrow(/needs PM_CALENDAR_GOOGLE_CLIENT_SECRET/);
    expect(
      calendarClients({
        PM_VERSION: "1.2.3",
        PM_CALENDAR_GOOGLE_CLIENT_ID: googleId,
        PM_CALENDAR_GOOGLE_CLIENT_SECRET: secret,
      }),
    ).toMatchObject({ googleClientId: googleId, googleClientSecret: secret });
    expect(calendarClients({ PM_VERSION: "1.2.3" })).toMatchObject({ googleClientId: "" });
  });

  it("refuses a secret without its client", () => {
    expect(() => calendarClients({ PM_CALENDAR_GOOGLE_CLIENT_SECRET: secret })).toThrow(
      /without PM_CALENDAR_GOOGLE_CLIENT_ID/,
    );
  });

  it.each(["PM_CALENDAR_GOOGLE_CLIENT_ID", "PM_CALENDAR_MICROSOFT_CLIENT_ID"])(
    "stops the build when a secret is pasted into %s, without printing it",
    (name) => {
      let message = "";
      try {
        calendarClients({ [name]: secret });
      } catch (err) {
        message = err.message;
      }
      expect(message).toContain(name);
      expect(message).not.toContain(secret);
    },
  );
});
