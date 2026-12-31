/**
 * Integration test for the desktop database host against a real SQL Server.
 * Uses a throwaway database (PM_DesktopTest_<random>) and drops it afterwards.
 *
 * Run: npm run electron:test-db   (environment: db-harness.ts)
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureAdminAccount, resetAdminPassword, type Argon2Like } from "../admin-account";
import {
  backupDatabase,
  finishInterruptedRestore,
  latestBackup,
  restoreDatabase,
  UnfinishedRestoreError,
} from "../backup";
import { connect, quoteName, type DbTarget } from "../db";
import { applyDatabaseSchema, retargetDatabase, splitBatches } from "../db-apply";
import { consoleLogger as log } from "../log";
import { env, sqlOn, testTarget } from "./db-harness";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const argon2 = require("argon2") as Argon2Like & {
  verify(hash: string, pw: string): Promise<boolean>;
};

const repoRoot = process.cwd(); // scripts/desktop/test-db.mjs runs from the repo root
const target = testTarget(`PM_DesktopTest_${crypto.randomBytes(3).toString("hex")}`);
const { exec, scalar } = sqlOn(target);
const backupDir = env("PM_TEST_BACKUP_DIR");

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  const t0 = Date.now();
  await fn();
  passed++;
  console.log(`  ✔ ${name} (${Date.now() - t0} ms)`);
}

// Not derived from the database name: the block is re-targeted by replacing that name.
const testLogin = `pm_app_desktoptest_${crypto.randomBytes(3).toString("hex")}`;
const ownDb = `${target.database}_Own`;
const goneLogin = `${testLogin}_gone`;

async function main() {
  console.log(`Desktop DB integration test → ${target.host}:${target.port} / ${target.database}`);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "pm-desktop-test-"));
  const copyDir = path.join(work, "copies");
  const dbDir = path.join(repoRoot, "db");

  try {
    await test("unit: GO splitting and database retargeting", async () => {
      assert.deepEqual(splitBatches("SELECT 1\nGO\n  go -- c\nSELECT 2\r\nGO\r\n"), [
        "SELECT 1",
        "SELECT 2",
      ]);
      assert.deepEqual(splitBatches("SELECT 'GOOD'\nGO"), ["SELECT 'GOOD'"]);
      const s = retargetDatabase(
        "USE ProjectManager;\nIF DB_ID(N'ProjectManager') IS NULL CREATE DATABASE ProjectManager;",
        "X",
      );
      assert.equal(s, "USE [X];\nIF DB_ID(N'X') IS NULL CREATE DATABASE [X];");
      assert.equal(
        retargetDatabase("[ProjectManager] NVARCHAR(255)", "X"),
        "[ProjectManager] NVARCHAR(255)",
      );
    });

    await test("fresh install: database, migrations, procs, seeds", async () => {
      let backups = 0;
      const r = await applyDatabaseSchema({
        target,
        dbDir,
        log,
        stamp: "schema@0.0.0-test",
        backupBeforeMigrations: async () => void backups++,
      });
      assert.equal(r.createdDatabase, true);
      assert.equal(
        r.migrationsApplied.length,
        (await fs.readdir(path.join(dbDir, "migrations"))).length,
      );
      assert.equal(r.procsApplied, true);
      assert.ok(r.seedsApplied.length > 20);
      assert.equal(backups, 0, "no backup for a brand-new database");
      // ADR-0082: the stamp start-up reads is written only by a finished apply.
      assert.equal(
        await scalar<number>(
          "SELECT COUNT(*) FROM app.SchemaMigrations WHERE MigrationId = N'schema@0.0.0-test'",
        ),
        1,
      );
      assert.ok(
        (await scalar<number>("SELECT COUNT(*) FROM app.Project WHERE IsDeleted = 0")) > 0,
        "seeded projects",
      );
      assert.equal(
        await scalar<number>(
          "SELECT OBJECTPROPERTY(OBJECT_ID(N'dbo.usp_Project_List'), 'ExecIsQuotedIdentOn')",
        ),
        1,
        "procs created with QUOTED_IDENTIFIER ON",
      );
      assert.equal(
        await scalar<number>("SELECT COUNT(*) FROM auth.[User]"),
        0,
        "admin seed skipped on desktop",
      );
    });

    await test("second launch: nothing re-applied, deleted seed rows stay deleted", async () => {
      await exec("UPDATE app.Project SET IsDeleted = 1 WHERE ProjectId = 1");
      // Activity statuses are a managed list since migration 018 (ADR-0022).
      await exec(
        "UPDATE app.LookupOption SET Label = N'To do' WHERE ListKey = N'daily-activity.status' AND Label = N'Not Started'",
      );
      const r = await applyDatabaseSchema({ target, dbDir, log, stamp: "schema@0.0.1-test" });
      assert.deepEqual(r.migrationsApplied, []);
      assert.equal(r.procsApplied, false);
      assert.deepEqual(r.seedsApplied, []);
      // One stamp at a time: the table says which build deployed this database.
      assert.equal(
        await scalar<string>(
          "SELECT STRING_AGG(MigrationId, N',') FROM app.SchemaMigrations WHERE MigrationId LIKE N'schema@%'",
        ),
        "schema@0.0.1-test",
      );
      assert.equal(
        await scalar<boolean>("SELECT IsDeleted FROM app.Project WHERE ProjectId = 1"),
        true,
      );
      assert.equal(
        await scalar<number>(
          "SELECT COUNT(*) FROM app.LookupOption WHERE ListKey = N'daily-activity.status' AND Label = N'Not Started'",
        ),
        0,
      );
    });

    await test("admin account: created once with a verifiable argon2id hash, recreated only when none is active", async () => {
      const pwd = (await ensureAdminAccount(target, argon2, log))?.password;
      assert.ok(pwd && /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/.test(pwd));
      const hash = await scalar<string>(
        "SELECT PasswordHash FROM auth.[User] WHERE Username = N'admin'",
      );
      assert.ok(await argon2.verify(hash, pwd!));
      assert.equal(
        await scalar<boolean>(
          "SELECT MustChangePassword FROM auth.[User] WHERE Username = N'admin'",
        ),
        true,
      );

      const again = await ensureAdminAccount(target, argon2, log);
      assert.equal(again?.replaced, true, "nobody has signed in: the next start makes a new one");
      const adminHash = () =>
        scalar<string>("SELECT PasswordHash FROM auth.[User] WHERE Username = N'admin'");
      assert.ok(await argon2.verify(await adminHash(), again!.password));
      assert.equal(await argon2.verify(await adminHash(), pwd!), false, "the first one is dead");

      const adminId = await scalar<number>(
        "SELECT UserId FROM auth.[User] WHERE Username = N'admin'",
      );
      await exec(`EXEC dbo.usp_User_RecordLoginAttempt @UserId = ${adminId}, @Success = 0`);
      assert.ok(await ensureAdminAccount(target, argon2, log), "a failed attempt is no sign-in");
      await exec(`EXEC dbo.usp_User_RecordLoginAttempt @UserId = ${adminId}, @Success = 1`);
      assert.equal(await ensureAdminAccount(target, argon2, log), null, "never after a sign-in");

      const recovered = await resetAdminPassword(target, argon2, log);
      assert.ok(await argon2.verify(await adminHash(), recovered));
      assert.equal(
        await scalar<boolean>(
          "SELECT MustChangePassword FROM auth.[User] WHERE Username = N'admin'",
        ),
        true,
      );
      assert.equal(await ensureAdminAccount(target, argon2, log), null, "never after a recovery");
      await exec("UPDATE auth.[User] SET IsActive = 0 WHERE Username = N'admin'");
      const pwd2 = (await ensureAdminAccount(target, argon2, log))?.password;
      assert.ok(pwd2, "recreated when no administrator is active");
      const hash2 = await scalar<string>(
        "SELECT PasswordHash FROM auth.[User] WHERE Username = N'admin'",
      );
      assert.ok(await argon2.verify(hash2, pwd2));
      assert.equal(
        await scalar<boolean>("SELECT IsActive FROM auth.[User] WHERE Username = N'admin'"),
        true,
      );
      assert.equal(
        await scalar<number>("SELECT COUNT(*) FROM auth.[User] WHERE Username = N'admin'"),
        1,
      );
    });

    await test("calendar leavers migration: only an active account keeps its calendar", async () => {
      await exec(
        `INSERT INTO auth.[User] (Username, PasswordHash, DisplayName, RoleId, IsActive, IsDeleted, CreatedBy)
         SELECT v.Username, N'-', v.Username, (SELECT MIN(RoleId) FROM auth.Role), v.IsActive, v.IsDeleted, 0
         FROM (VALUES (N'cal_active', 1, 0), (N'cal_inactive', 0, 0), (N'cal_deleted', 1, 1))
              AS v (Username, IsActive, IsDeleted);
         INSERT INTO app.CalendarConnection (UserId, Provider, EncryptedRefreshToken, TimeZone)
         SELECT UserId, N'google', 0x01, N'Africa/Nairobi' FROM auth.[User] WHERE Username LIKE N'cal[_]%';`,
      );
      const migrations = path.join(dbDir, "migrations");
      const file = (await fs.readdir(migrations)).find((f) => f.endsWith("_calendar_leavers.sql"));
      assert.ok(file, "the migration is there");
      const script = retargetDatabase(
        await fs.readFile(path.join(migrations, file), "utf8"),
        target.database,
      );
      for (let run = 0; run < 2; run++) {
        for (const batch of splitBatches(script)) await exec(batch);
      }
      assert.equal(
        await scalar<string>(
          `SELECT STRING_AGG(u.Username, ',') FROM app.CalendarConnection AS c
           JOIN auth.[User] AS u ON u.UserId = c.UserId`,
        ),
        "cal_active",
      );
      const removals =
        "FROM audit.AuditLog WHERE EntityName = N'app.CalendarConnection' AND Action = N'Delete'";
      assert.equal(await scalar<number>(`SELECT COUNT(*) ${removals}`), 2, "audited once each");
      assert.equal(await scalar<number>(`SELECT COUNT(DISTINCT EntityId) ${removals}`), 2);
      await exec("DELETE FROM app.CalendarConnection");
    });

    await test("upgrade: backup first; failing migration rolls back completely", async () => {
      const upgradeDir = path.join(work, "db-upgrade");
      await fs.cp(dbDir, upgradeDir, { recursive: true });
      await fs.writeFile(
        path.join(upgradeDir, "migrations", "900_ok.sql"),
        "USE ProjectManager;\nGO\nCREATE TABLE app.DesktopTestOk (Id INT NOT NULL);\nGO\n",
      );
      await fs.writeFile(
        path.join(upgradeDir, "migrations", "901_broken.sql"),
        "USE ProjectManager;\nGO\nCREATE TABLE app.DesktopTestBroken (Id INT NOT NULL);\nGO\nSELECT 1/0;\nGO\n",
      );
      let backups = 0;
      await assert.rejects(
        applyDatabaseSchema({
          target,
          dbDir: upgradeDir,
          log,
          backupBeforeMigrations: async () => void backups++,
        }),
        /901_broken\.sql/,
      );
      assert.equal(backups, 1, "backup taken before upgrading");
      assert.equal(
        await scalar<number>(
          "SELECT COUNT(*) FROM app.SchemaMigrations WHERE MigrationId = N'900_ok.sql'",
        ),
        1,
      );
      assert.equal(
        await scalar<number>(
          "SELECT COUNT(*) FROM app.SchemaMigrations WHERE MigrationId = N'901_broken.sql'",
        ),
        0,
      );
      assert.equal(
        await scalar<number | null>("SELECT OBJECT_ID(N'app.DesktopTestBroken')"),
        null,
        "partial migration rolled back",
      );
      await fs.unlink(path.join(upgradeDir, "migrations", "901_broken.sql"));
      const r = await applyDatabaseSchema({ target, dbDir: upgradeDir, log });
      assert.deepEqual(r.migrationsApplied, [], "fixed release proceeds");
    });

    let backupFile = "";
    await test("backup: verified .bak in the backup folder, copied to the copy folder", async () => {
      const r = await backupDatabase("daily", { target, backupDir, copyDir, log });
      backupFile = r.file;
      assert.ok(r.bytes > 100_000);
      assert.ok(r.copy && (await fs.stat(r.copy)).size === r.bytes);
      assert.equal(r.copyError, undefined);
      const latest = await latestBackup(backupDir, target.database);
      assert.equal(latest?.file, r.file);
    });

    await test("restore: from the off-machine copy brings the data back", async () => {
      const name = await scalar<string>("SELECT ProjectName FROM app.Project WHERE ProjectId = 2");
      await exec(
        "UPDATE app.Project SET ProjectName = N'CHANGED AFTER BACKUP' WHERE ProjectId = 2",
      );
      const copy = path.join(copyDir, path.basename(backupFile));
      await restoreDatabase(copy, { target, backupDir, dbDir, log });
      assert.equal(
        await scalar<string>("SELECT ProjectName FROM app.Project WHERE ProjectId = 2"),
        name,
      );
      assert.equal(
        await scalar<string>("SELECT user_access_desc FROM sys.databases WHERE name = DB_NAME()"),
        "MULTI_USER",
      );
      const r = await applyDatabaseSchema({ target, dbDir, log });
      assert.deepEqual(r.migrationsApplied, []);
    });

    await test("provisioning: the app login block demotes, grants and stays idempotent", async () => {
      // The exact T-SQL provision.ps1 runs (least-privilege lines; the sa lines are left
      // alone), on a throwaway login against this test database (ADR-0031 review, 2483133).
      const script = await fs.readFile(
        path.join(repoRoot, "electron", "setup", "provision.ps1"),
        "utf8",
      );
      const heredoc = /\$loginSql = @"\r?\n([\s\S]*?)\r?\n"@/.exec(script);
      assert.ok(heredoc, "login block found in provision.ps1");
      const lines = heredoc[1].split(/\r?\n/);
      const start = lines.findIndex((l) => l.startsWith("-- Least privilege"));
      const end = lines.findIndex((l) => l.startsWith("ALTER LOGIN [sa]"));
      assert.ok(start > 0 && end > start, "least-privilege lines found");
      const block = lines
        .slice(start, end)
        .join("\n")
        .replaceAll("$AppLogin", testLogin)
        .replaceAll("$WebLogin", `${testLogin}_web`)
        .replaceAll("$webPassword", "Desktop-Test-Login-0123456789")
        .replaceAll("$Database", target.database);
      assert.ok(block.includes("DROP MEMBER") && block.includes("app_executor"));

      await exec(
        `IF SUSER_ID(N'${testLogin}') IS NOT NULL DROP LOGIN ${quoteName(testLogin)};
         IF SUSER_ID(N'${testLogin}_web') IS NOT NULL DROP LOGIN ${quoteName(`${testLogin}_web`)};
         CREATE LOGIN ${quoteName(testLogin)} WITH PASSWORD = N'Desktop-Test-Login-0123456789', CHECK_POLICY = OFF;
         ALTER SERVER ROLE [sysadmin] ADD MEMBER ${quoteName(testLogin)};
         ALTER SERVER ROLE [dbcreator] ADD MEMBER ${quoteName(testLogin)};`,
        "master",
      );
      await exec(block, "master");
      await exec(block, "master"); // a Repair on an already-demoted PC changes nothing
      // A database from another PC: its web user belongs to a login that is not here.
      const webUser = quoteName(`${testLogin}_web`);
      await exec(
        `CREATE LOGIN ${quoteName(goneLogin)} WITH PASSWORD = N'Desktop-Test-Login-0123456789', CHECK_POLICY = OFF`,
        "master",
      );
      await exec(
        `DROP USER ${webUser};
         CREATE USER ${webUser} FOR LOGIN ${quoteName(goneLogin)};
         ALTER ROLE db_datareader ADD MEMBER ${webUser};`,
      );
      await exec(`DROP LOGIN ${quoteName(goneLogin)}`, "master");
      await exec(block, "master");
      assert.equal(
        await scalar<number>(
          `SELECT COUNT(*) FROM sys.database_role_members m
           JOIN sys.database_principals u ON u.principal_id = m.member_principal_id
           JOIN sys.database_principals r ON r.principal_id = m.role_principal_id
           WHERE u.sid = SUSER_SID(N'${testLogin}_web') AND r.name <> N'app_executor'`,
        ),
        0,
        "the other PC's roles are not kept",
      );
      assert.equal(
        await scalar<number>(`SELECT IS_SRVROLEMEMBER(N'sysadmin', N'${testLogin}')`),
        0,
      );
      assert.equal(
        await scalar<number>(`SELECT IS_SRVROLEMEMBER(N'dbcreator', N'${testLogin}')`),
        0,
      );
      assert.equal(
        await scalar<string>(
          `SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N'${testLogin}')`,
        ),
        "dbo",
        "owns the app database",
      );
      assert.equal(
        await scalar<number>(
          `SELECT IS_ROLEMEMBER(N'app_executor', (SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N'${testLogin}_web')))`,
        ),
        1,
        "web login is in app_executor",
      );
      assert.equal(
        await scalar<number>(
          `SELECT IS_ROLEMEMBER(N'db_owner', (SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N'${testLogin}_web')))`,
        ),
        0,
        "web login is not db_owner",
      );
      assert.equal(
        await scalar<number>(
          "SELECT CAST(value_in_use AS INT) FROM sys.configurations WHERE name = N'xp_cmdshell'",
        ),
        0,
      );
      // What the demoted login can and cannot do (impersonated: server-level permissions).
      const asLogin = (sql: string) =>
        exec(`EXECUTE AS LOGIN = N'${testLogin}'; ${sql}; REVERT;`, "master");
      for (const forbidden of [
        `ALTER SERVER ROLE [sysadmin] ADD MEMBER ${quoteName(testLogin)}`,
        `EXEC sp_configure N'xp_cmdshell', 1`,
      ]) {
        await assert.rejects(asLogin(forbidden), /permission|not have|does not exist/i, forbidden);
      }
      // RESTORE VERIFYONLY, FILELISTONLY and HEADERONLY demand CREATE DATABASE permission even
      // though they create nothing: without it the pre-upgrade backup cannot be verified and the
      // app refuses to start. dbcreator would hand over ALTER ANY DATABASE too, so it stays out.
      const permits = (permission: string) =>
        scalar<number>(
          `EXECUTE AS LOGIN = N'${testLogin}'; SELECT HAS_PERMS_BY_NAME(NULL, NULL, '${permission}'); REVERT;`,
        );
      assert.equal(await permits("CREATE ANY DATABASE"), 1, "can verify a backup");
      assert.equal(await permits("ALTER ANY DATABASE"), 0, "cannot alter other databases");
    });

    const login: DbTarget = {
      ...target,
      user: testLogin,
      password: "Desktop-Test-Login-0123456789",
    };
    const unmarkedCalendar = () =>
      exec(
        `DELETE FROM app.CalendarConnection;
         INSERT INTO app.CalendarConnection (UserId, Provider, EncryptedRefreshToken, TimeZone, Status)
         SELECT MIN(UserId), N'microsoft', 0x, N'Africa/Nairobi', N'disconnected' FROM auth.[User];
         INSERT INTO app.CalendarConnection (UserId, Provider, EncryptedRefreshToken, TimeZone, SyncToken)
         SELECT MIN(UserId), N'google', 0x01, N'Africa/Nairobi', N'token' FROM auth.[User];
         INSERT INTO app.CalendarEventLink (CalendarConnectionId, TodoItemId, ExternalEventId, ETag, PushedHash)
         SELECT SCOPE_IDENTITY(), MIN(TodoItemId), N'ev-1', N'e1', REPLICATE('a', 64) FROM app.TodoItem;`,
      );
    const assertMarkedAndOpen = async () => {
      assert.equal(
        await scalar<number>(
          "SELECT COUNT(*) FROM app.CalendarEventLink WHERE PushedHash = REPLICATE('0', 64) AND ETag IS NULL",
        ),
        1,
        "link marked",
      );
      assert.equal(
        await scalar<number>("SELECT COUNT(*) FROM app.CalendarConnection WHERE SyncToken IS NULL"),
        2,
        "change token cleared",
      );
      assert.equal(
        await scalar<string>(
          "SELECT STRING_AGG(Status, ',') WITHIN GROUP (ORDER BY Provider) FROM app.CalendarConnection",
        ),
        "active,disconnected",
        "a disconnected calendar stays disconnected",
      );
      assert.equal(
        await scalar<string>("SELECT user_access_desc FROM sys.databases WHERE name = DB_NAME()"),
        "MULTI_USER",
      );
      assert.equal(
        await scalar<string>(
          "SELECT SUSER_SNAME(owner_sid) FROM sys.databases WHERE name = DB_NAME()",
        ),
        testLogin,
        "login still owns the database",
      );
      assert.equal(
        await scalar<string>(
          `SELECT name FROM sys.database_principals WHERE sid = SUSER_SID(N'${testLogin}')`,
        ),
        "dbo",
        "login is still dbo",
      );
    };

    await test("restore as the app login, its own backup: links marked, database open", async () => {
      await unmarkedCalendar();
      const own = await backupDatabase("manual", { target: login, backupDir, log });
      await restoreDatabase(own.file, { target: login, backupDir, dbDir, log });
      await assertMarkedAndOpen();
    });

    await test("a restore cut short is finished by the app login", async () => {
      await unmarkedCalendar();
      await exec(
        `ALTER DATABASE ${quoteName(target.database)} SET RESTRICTED_USER WITH ROLLBACK IMMEDIATE`,
        "master",
      );
      assert.equal(await finishInterruptedRestore({ target: login, dbDir, log }), true);
      await assertMarkedAndOpen();
    });

    const webLogin = `${testLogin}_web`;
    const web: DbTarget = { ...login, user: webLogin };
    const assertWebLoginWorks = async () => {
      const pool = await connect(web, web.database, 1);
      try {
        const { recordset } = await pool.request().query(
          `SELECT HAS_PERMS_BY_NAME(N'dbo.usp_Project_List', N'OBJECT', N'EXECUTE') AS runs,
                  ISNULL(HAS_PERMS_BY_NAME(N'app.Project', N'OBJECT', N'SELECT'), 0) AS reads,
                  IS_ROLEMEMBER(N'app_executor') AS executor,
                  IS_ROLEMEMBER(N'db_owner') AS owner`,
        );
        assert.deepEqual({ ...recordset[0] }, { runs: 1, reads: 0, executor: 1, owner: 0 });
      } finally {
        await pool.close();
      }
    };

    await test("restore: a backup that does not know the web login or its role", async () => {
      await exec(
        `IF IS_ROLEMEMBER(N'app_executor', N'${webLogin}') = 1 ALTER ROLE app_executor DROP MEMBER ${quoteName(webLogin)};
         IF DATABASE_PRINCIPAL_ID(N'${webLogin}') IS NOT NULL DROP USER ${quoteName(webLogin)};
         IF DATABASE_PRINCIPAL_ID(N'app_executor') IS NOT NULL DROP ROLE app_executor;`,
      );
      const old = await backupDatabase("manual", { target: login, backupDir, log });
      await restoreDatabase(old.file, { target: login, backupDir, dbDir, webLogin, log });
      await assertWebLoginWorks();
    });

    await test("restore: a web user left by a login that is gone, owning a schema", async () => {
      await exec(
        `CREATE LOGIN ${quoteName(goneLogin)} WITH PASSWORD = N'Desktop-Test-Login-0123456789', CHECK_POLICY = OFF`,
        "master",
      );
      await exec(
        `DROP USER ${quoteName(webLogin)};
         CREATE USER ${quoteName(webLogin)} FOR LOGIN ${quoteName(goneLogin)};
         ALTER ROLE db_owner ADD MEMBER ${quoteName(webLogin)};
         EXEC(N'CREATE SCHEMA web_owned AUTHORIZATION ${quoteName(webLogin)}');`,
      );
      const foreign = await backupDatabase("manual", { target: login, backupDir, log });
      await exec(`DROP LOGIN ${quoteName(goneLogin)}`, "master");
      await restoreDatabase(foreign.file, { target: login, backupDir, dbDir, webLogin, log });
      await assertWebLoginWorks();
      // Running it on a database that is already right changes nothing.
      await exec(
        `ALTER DATABASE ${quoteName(target.database)} SET RESTRICTED_USER WITH ROLLBACK IMMEDIATE`,
        "master",
      );
      assert.equal(await finishInterruptedRestore({ target: login, dbDir, webLogin, log }), true);
      await assertWebLoginWorks();
    });

    await test("restore: a web login that does not exist leaves the database closed", async () => {
      const own = await backupDatabase("manual", { target: login, backupDir, log });
      await assert.rejects(
        restoreDatabase(own.file, {
          target: login,
          backupDir,
          dbDir,
          webLogin: goneLogin,
          log,
        }),
        UnfinishedRestoreError,
      );
      assert.equal(await finishInterruptedRestore({ target: login, dbDir, webLogin, log }), true);
      await assertWebLoginWorks();
    });

    console.log(`\nAll ${passed} checks passed.`);
  } finally {
    await exec(
      `IF DB_ID(N'${ownDb}') IS NOT NULL BEGIN ALTER DATABASE ${quoteName(ownDb)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoteName(ownDb)}; END;
       IF SUSER_ID(N'${goneLogin}') IS NOT NULL DROP LOGIN ${quoteName(goneLogin)};
       IF SUSER_ID(N'${testLogin}_web') IS NOT NULL DROP LOGIN ${quoteName(`${testLogin}_web`)};
       IF SUSER_ID(N'${testLogin}') IS NOT NULL DROP LOGIN ${quoteName(testLogin)};`,
      "master",
    ).catch((e) => console.error("login cleanup failed:", e));
    await exec(
      `IF DB_ID(N'${target.database}') IS NOT NULL BEGIN ALTER DATABASE ${quoteName(target.database)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoteName(target.database)}; END`,
      "master",
    ).catch((e) => console.error("cleanup failed:", e));
    for (const f of await fs.readdir(backupDir).catch(() => [] as string[])) {
      if (f.startsWith(target.database))
        await fs.unlink(path.join(backupDir, f)).catch(() => undefined);
    }
    await fs.rm(work, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("\n✘ FAILED:", err);
  process.exit(1);
});
