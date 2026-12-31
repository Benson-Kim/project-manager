/**
 * Whether the app's own login, which is not sysadmin, still owns its database after it restores a
 * backup made on another PC over it. Everything it needs is made and dropped here.
 *
 * Run: npm run electron:test-db -- db-ownership   (environment: db-harness.ts)
 * Exit 0: ownership is kept. 1: it is lost. 2: not settled, the test itself failed.
 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  backupDatabase,
  finishInterruptedRestore,
  restoreDatabase,
  UnfinishedRestoreError,
} from "../backup";
import { quoteName } from "../db";
import { applyDatabaseSchema } from "../db-apply";
import { consoleLogger as log } from "../log";
import { env, sqlOn, testTarget } from "./db-harness";

const KEPT = 0;
const LOST = 1;
const NOT_SETTLED = 2;

const id = crypto.randomBytes(3).toString("hex");
const admin = testTarget(`PM_OwnershipTest_${id}`);
const { exec, scalar } = sqlOn(admin);
const app = {
  ...admin,
  user: `pm_app_ownership_${id}`,
  password: `T9${crypto.randomBytes(18).toString("hex")}`,
};
const otherPc = `${app.user}_other`;
const backupDir = env("PM_TEST_BACKUP_DIR");
const dbDir = path.join(process.cwd(), "db");

const owner = () =>
  scalar<string | null>(
    `SELECT SUSER_SNAME(owner_sid) FROM sys.databases WHERE name = N'${admin.database}'`,
    "master",
  );
const giveTo = (login: string) =>
  exec(
    `ALTER AUTHORIZATION ON DATABASE::${quoteName(admin.database)} TO ${quoteName(login)}`,
    "master",
  );

async function verdict(): Promise<number> {
  await applyDatabaseSchema({ target: admin, dbDir, log });
  for (const login of [app.user, otherPc]) {
    await exec(
      `CREATE LOGIN ${quoteName(login)} WITH PASSWORD = N'${app.password}', CHECK_POLICY = OFF`,
      "master",
    );
  }
  await exec(`GRANT CREATE ANY DATABASE TO ${quoteName(app.user)}`, "master");
  await giveTo(otherPc);
  const foreign = await backupDatabase("manual", { target: admin, backupDir, log });
  await giveTo(app.user);
  // Dropped, so the owner recorded in the backup is unknown here, as from another PC.
  await exec(`DROP LOGIN ${quoteName(otherPc)}`, "master");

  let failure: unknown;
  await restoreDatabase(foreign.file, { target: app, backupDir, dbDir, log }).catch(
    (err) => (failure = err),
  );
  if (failure && !(failure instanceof UnfinishedRestoreError)) throw failure;
  const now = await owner();
  if (!failure && now === app.user) {
    console.log("VERDICT: ownership is kept. Restoring over the database works.");
    return KEPT;
  }
  console.log(`VERDICT: ownership is lost or the database stayed closed. Owner: ${now}`);
  // What Repair does (provision.ps1), then what the next start does.
  try {
    await giveTo(app.user);
    const finished = await finishInterruptedRestore({ target: app, dbDir, log });
    console.log(
      `After Repair's statement the restore ${finished ? "finishes" : "was not pending"}.`,
    );
  } catch (err) {
    console.log("Repair's statement does not recover it:", err);
  }
  return LOST;
}

async function main(): Promise<number> {
  try {
    return await verdict();
  } catch (err) {
    console.error("NOT SETTLED:", err);
    return NOT_SETTLED;
  } finally {
    const drop = async (sqlText: string) =>
      exec(sqlText, "master").catch((e) => console.error("cleanup failed:", e));
    await drop(
      `IF DB_ID(N'${admin.database}') IS NOT NULL BEGIN ALTER DATABASE ${quoteName(admin.database)} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${quoteName(admin.database)}; END`,
    );
    for (const login of [app.user, otherPc]) {
      await drop(`IF SUSER_ID(N'${login}') IS NOT NULL DROP LOGIN ${quoteName(login)}`);
    }
    for (const file of await fs.readdir(backupDir).catch(() => [] as string[])) {
      if (file.startsWith(admin.database)) {
        await fs.unlink(path.join(backupDir, file)).catch(() => undefined);
      }
    }
  }
}

void main().then((code) => process.exit(code));
