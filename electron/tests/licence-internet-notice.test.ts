import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { internetNotice } from "../licence/internet-notice";
import { SettingsStore } from "../user-settings";

describe("the stored internet notice", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "modulus-notice-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const file = () => path.join(dir, "settings.json");
  const stored = () => JSON.parse(fs.readFileSync(file(), "utf8")) as Record<string, unknown>;
  const on = (date: Date) => internetNotice(new SettingsStore(dir), () => date.getTime());

  it("keeps the local date of the first time only, through other writes", () => {
    const first = on(new Date(2027, 0, 1, 0, 30));
    expect(first.accepted()).toBe(false);
    first.accept();
    new SettingsStore(dir).set({ trayHintShown: true });
    const later = on(new Date(2027, 5, 2, 12));
    expect(later.accepted()).toBe(true);
    later.accept();
    expect(stored().internetNoticeAcceptedOn).toBe("2027-01-01");
  });

  it.each([true, 20270101, "", "yes", "2027-13-01", "2027-02-30", "2027-01-01T00:00", null, {}])(
    "takes a stored %j as not accepted",
    (value) => {
      fs.writeFileSync(file(), JSON.stringify({ internetNoticeAcceptedOn: value }));
      const notice = on(new Date(2027, 2, 4, 12));
      expect(notice.accepted()).toBe(false);
      notice.accept();
      expect(stored().internetNoticeAcceptedOn).toBe("2027-03-04");
    },
  );

  it("fails to save without touching anything when the file cannot be written", () => {
    fs.mkdirSync(file());
    const notice = on(new Date(2027, 2, 4, 12));
    expect(notice.accepted()).toBe(false);
    expect(() => notice.accept()).toThrow();
    expect(fs.readdirSync(dir)).toEqual(["settings.json"]);
    expect(on(new Date()).accepted()).toBe(false);
  });
});
