import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardrail: user management is Admin only in the procs too, not just at the action gate
 * (src/lib/action.ts), and no change can take the actor's own access away or leave the system
 * without an active Admin. This reads db/procs/user and fails when a check goes missing.
 */
const proc = (name: string) => readFileSync(join("db", "procs", "user", `${name}.sql`), "utf8");

const ADMIN_CHECK = /usp_User_GetActorRole[\s\S]*?IF @ActorRole <> N'Admin'\s+THROW 50003/;

describe("user procs check the actor's role themselves", () => {
  it.each(["usp_User_Create", "usp_User_List"])("%s refuses anyone but an Admin", (name) => {
    expect(proc(name)).toMatch(ADMIN_CHECK);
  });

  // GetById: the per-request session check (src/lib/auth/session-stamp.ts) reads the user's own
  // row for every role, including a deactivated user it must sign out, so self is never refused.
  // A NULL actor must not pass as "self": `@UserId <> NULL` is unknown, which would skip the check.
  it.each(["usp_User_GetById", "usp_User_SetPassword"])(
    "%s serves the user's own row, and only an Admin another's",
    (name) => {
      expect(proc(name)).toMatch(
        /IF @ActorUserId IS NULL OR @UserId <> @ActorUserId\s+BEGIN[\s\S]*?usp_User_GetActorRole[\s\S]*?IF @ActorRole <> N'Admin'\s+THROW 50003/,
      );
    },
  );

  it("the session check reads the signed-in user's own row", () => {
    const stamp = readFileSync(join("src", "lib", "auth", "session-stamp.ts"), "utf8");
    expect(stamp).toMatch(/getUserById\(userId, userId\)/);
  });

  it("usp_User_BumpSessionVersion requires active self or Admin", () => {
    const source = proc("usp_User_BumpSessionVersion");
    expect(source).toMatch(/@ActorUserId IS NULL OR @ActorUserId <= 0\s+THROW 50003/);
    expect(source).toMatch(
      /usp_User_GetActorRole[\s\S]*?@UserId <> @ActorUserId AND @ActorRole <> N'Admin'\s+THROW 50003/,
    );
  });

  it.each(["usp_User_Update", "usp_User_Deactivate", "usp_User_Unlock"])(
    "%s runs the admin-change rules inside its transaction, before it looks the user up or writes",
    (name) => {
      const source = proc(name);
      const begin = source.indexOf("BEGIN TRAN");
      const assert = source.indexOf("EXEC dbo.usp_User_AssertAdminChange");
      const notFound = source.indexOf("NOT_FOUND");
      const update = source.indexOf("UPDATE auth.[User]");
      expect(begin).toBeGreaterThan(-1);
      expect(assert).toBeGreaterThan(begin);
      expect(notFound).toBeGreaterThan(assert);
      expect(update).toBeGreaterThan(assert);
    },
  );

  it("usp_User_RecordLoginAttempt locks the row, checks active/lock on success, and decays stale failures", () => {
    const source = proc("usp_User_RecordLoginAttempt");
    expect(source).toContain("WITH (UPDLOCK, HOLDLOCK)");
    expect(source).toContain("LastFailedLoginUtc");
    expect(source).toMatch(/IsActive\s*=\s*1/);
    expect(source).toContain("50004");
  });

  it("usp_User_SetPassword requires IsActive = 1 on self-service password change", () => {
    const source = proc("usp_User_SetPassword");
    expect(source).toMatch(/ELSE IF NOT EXISTS[\s\S]*IsActive\s*=\s*1/);
    expect(source).toContain("(@UserId <> @ActorUserId OR IsActive = 1)");
  });

  it.each(["usp_User_SetPassword", "usp_User_Deactivate", "usp_User_Update"])(
    "%s turns the user's calendar links off in its own transaction",
    (name) => {
      const source = proc(name);
      const revoke = source.indexOf("EXEC dbo.usp_CalendarFeed_RevokeAllForUser");
      expect(revoke).toBeGreaterThan(source.indexOf("UPDATE auth.[User]"));
      expect(revoke).toBeLessThan(source.lastIndexOf("COMMIT"));
    },
  );

  it.each(["usp_User_Deactivate", "usp_User_Update"])(
    "%s deletes the user's calendar connections in its own transaction",
    (name) => {
      const source = proc(name);
      const update = source.indexOf("UPDATE auth.[User]");
      const remove = source.indexOf("EXEC dbo.usp_CalendarConnection_RemoveAllForUser");
      expect(remove).toBeGreaterThan(update);
      expect(remove).toBeLessThan(source.indexOf("COMMIT;", update));
    },
  );

  it("every proc that deactivates or deletes an account deletes its calendar connections", () => {
    const turnsOff =
      /UPDATE\s+auth\.\[User\]\s+SET(?:(?!\bWHERE\b)[\s\S])*?\b(?:IsActive|IsDeleted)\s*=|DELETE\s+(?:FROM\s+)?auth\.\[User\]/i;
    const procs = join("db", "procs");
    const found = readdirSync(procs, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".sql"))
      .map((file) => ({ file, source: readFileSync(join(procs, file), "utf8") }))
      .filter(({ source }) => turnsOff.test(source));
    expect(found.map(({ file }) => file)).toEqual(
      expect.arrayContaining([
        join("user", "usp_User_Deactivate.sql"),
        join("user", "usp_User_Update.sql"),
      ]),
    );
    for (const { file, source } of found)
      expect(source, file).toContain("EXEC dbo.usp_CalendarConnection_RemoveAllForUser");
  });

  it("a calendar sign-in is stored only for an account that is still active", () => {
    const save = readFileSync(
      join("db", "procs", "calendar-connection", "usp_CalendarConnection_Save.sql"),
      "utf8",
    );
    const check = save.search(
      /FROM auth\.\[User\] WITH \(HOLDLOCK\)\s+WHERE UserId = @ActorUserId AND IsActive = 1 AND IsDeleted = 0\)\s+THROW 50003/,
    );
    expect(check).toBeGreaterThan(save.indexOf("BEGIN TRAN"));
    expect(check).toBeLessThan(save.indexOf("sp_getapplock"));
  });

  it("an ordinary sign-out keeps the calendar links", () => {
    expect(proc("usp_User_BumpSessionVersion")).not.toContain("CalendarFeed");
  });
});

describe("usp_User_AssertAdminChange", () => {
  const source = proc("usp_User_AssertAdminChange");

  it("locks the active Admins until the caller commits, so two demotions cannot both pass", () => {
    expect(source).toMatch(/FROM auth\.\[User\] WITH \(UPDLOCK, HOLDLOCK\)/);
  });

  it("refuses a non-Admin, a change to oneself, and removing the last active Admin", () => {
    expect(source).toMatch(/@ActorIsAdmin, 0\) = 0\s+THROW 50003/);
    expect(source).toMatch(/@UserId = @ActorUserId AND @LosesAdmin = 1\s+THROW 50004/);
    expect(source).toMatch(/@LosesAdmin = 1 AND @OtherAdmins = 0\s+THROW 50004/);
  });
});
