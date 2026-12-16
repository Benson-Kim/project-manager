import { describe, expect, it } from "vitest";
import {
  isAccountUserSid,
  isApprovableUserSid,
  parseWhoamiAccountSid,
  parseWhoamiUserSid,
} from "../user-sid";

const DOMAIN = "S-1-5-21-1004336348-1177238915-682003330";

describe("isApprovableUserSid", () => {
  it.each([[`${DOMAIN}-1000`], [`${DOMAIN}-1002`], [`${DOMAIN}-500000`], ["S-1-5-21-1-2-3-1000"]])(
    "approves the ordinary account %s",
    (sid) => {
      expect(isApprovableUserSid(sid)).toBe(true);
    },
  );

  it.each([
    ["Everyone", "S-1-1-0"],
    ["Users", "S-1-5-32-545"],
    ["Administrators", "S-1-5-32-544"],
    ["Guests", "S-1-5-32-546"],
    ["Authenticated Users", "S-1-5-11"],
    ["Interactive", "S-1-5-4"],
    ["Local", "S-1-2-0"],
    ["a SID without the account part", "S-1-5-21-1-2-3"],
    ["a SID with a short domain part", `S-1-5-21-1-2-1001`],
    ["Administrator (RID 500)", `${DOMAIN}-500`],
    ["Guest (RID 501)", `${DOMAIN}-501`],
    ["Domain Users (RID 513)", `${DOMAIN}-513`],
    ["Domain Computers (RID 515)", `${DOMAIN}-515`],
    ["the last built-in RID (999)", `${DOMAIN}-999`],
    ["an Entra ID account", "S-1-12-1-1-2-3-4"],
    ["an empty string", ""],
    ["a lower-case prefix", `s-1-5-21-1-2-3-1000`],
    ["trailing text", `${DOMAIN}-1000 /grant Everyone:F`],
    ["a trailing newline", `${DOMAIN}-1000\n`],
    ["a leading space", ` ${DOMAIN}-1000`],
    ["an injected argument", `${DOMAIN}-1000"; Remove-Item C:\\ -Recurse; "`],
    ["a quote", `${DOMAIN}-1000"`],
    ["a negative RID", `${DOMAIN}--1000`],
  ])("refuses %s", (_label, sid) => {
    expect(isApprovableUserSid(sid)).toBe(false);
  });
});

describe("parseWhoamiUserSid", () => {
  it("reads the SID from the csv line whoami /user /fo csv /nh prints", () => {
    expect(parseWhoamiUserSid(`"pc\\someone","${DOMAIN}-1002"\r\n`)).toBe(`${DOMAIN}-1002`);
  });

  it("reads it without a trailing newline", () => {
    expect(parseWhoamiUserSid(`"corp\\someone","${DOMAIN}-1105"`)).toBe(`${DOMAIN}-1105`);
  });

  it.each([
    ["empty output", ""],
    ["a header line instead of a row", '"User Name","SID"'],
    ["a built-in group SID", '"BUILTIN\\Users","S-1-5-32-545"'],
    ["Everyone", '"Everyone","S-1-1-0"'],
    ["a low RID", `"pc\\guest","${DOMAIN}-501"`],
    ["an Entra ID account", '"azuread\\someone","S-1-12-1-1-2-3-4"'],
    ["unquoted text", `pc\\someone ${DOMAIN}-1002`],
    ["an error message", "ERROR: Access is denied."],
  ])("returns nothing for %s", (_label, output) => {
    expect(parseWhoamiUserSid(output)).toBeUndefined();
  });
});

describe("isAccountUserSid and parseWhoamiAccountSid (AUD-REL-L3)", () => {
  it("accepts ordinary domain/local SIDs and Entra ID S-1-12-1 accounts", () => {
    expect(isAccountUserSid(`${DOMAIN}-1002`)).toBe(true);
    expect(isAccountUserSid("S-1-12-1-100-200-300-400")).toBe(true);
    expect(parseWhoamiAccountSid('"azuread\\someone","S-1-12-1-1-2-3-4"\r\n')).toBe(
      "S-1-12-1-1-2-3-4",
    );
  });

  it("still refuses built-in groups, low RIDs, and malformed Entra SIDs", () => {
    expect(isAccountUserSid("S-1-5-32-545")).toBe(false);
    expect(isAccountUserSid(`${DOMAIN}-500`)).toBe(false);
    expect(isAccountUserSid("S-1-12-1-1-2-3")).toBe(false);
    expect(isAccountUserSid("S-1-12-2-1-2-3-4")).toBe(false);
    expect(parseWhoamiAccountSid('"BUILTIN\\Users","S-1-5-32-545"')).toBeUndefined();
  });
});
