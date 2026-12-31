// Who keeps full use once the app checks its licence: the rule of the licence_kept migration and of
// internal.usp_LicenceKept_Record. The migration's rule runs on temporary copies of its tables, so
// that a new installation (no account) can be shown; the procedure runs on the real ones, and what
// it changes is taken out again.
//
// Runs against the seeded database in the CI db-apply job and locally:
// node db/tests/licence-kept-procs.cjs. Never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_SETUP_USER, DB_SETUP_PASSWORD, DB_NAME
// (DB_NAME must be set; .env fills the rest).
const { readdirSync, readFileSync } = require("node:fs");
const { exec, expectCode, ok, query, run } = require("./support/harness.cjs");

const PC = "t".repeat(64);
const EMPTY = '{"licence":null,"checkIn":null}';
const LICENSED = '{"licence":{"kid":"k1","payload":"p","sig":"s"},"checkIn":null}';
const UNUSED_USER = '{"mark":{"at":1,"mac":"m"},"usage":null,"stateMac":null}';
const USED_USER = '{"mark":null,"usage":{"licenceId":"L","ms":1,"mac":"m"},"stateMac":"s"}';

function migrationRule() {
  const name = readdirSync("db/migrations").find((file) => file.endsWith("_licence_kept.sql"));
  const batch = readFileSync(`db/migrations/${name}`, "utf8")
    .split(/^\s*GO\s*$/m)
    .find((part) => part.includes("INSERT app.LicenceKept"));
  return batch
    .replaceAll("app.LicenceKept", "#Kept")
    .replaceAll("auth.[User]", "#User")
    .replaceAll("app.LicenceUserState", "#UserState")
    .replaceAll("app.LicenceState", "#State");
}

async function marksUnderMigration({ user, state, userState }) {
  const rows = await query(
    `CREATE TABLE #Kept (KeptId TINYINT);
     CREATE TABLE #User (UserId INT);
     CREATE TABLE #State (State NVARCHAR(MAX));
     CREATE TABLE #UserState (State NVARCHAR(MAX));
     IF @User = 1 INSERT #User VALUES (1);
     IF @State IS NOT NULL INSERT #State VALUES (@State);
     IF @UserState IS NOT NULL INSERT #UserState VALUES (@UserState);
     ${migrationRule()}
     SELECT COUNT(*) AS n FROM #Kept;`,
    { User: user ? 1 : 0, State: state ?? null, UserState: userState ?? null },
  );
  return rows[0].n === 1;
}

const kept = async () => (await query("SELECT COUNT(*) AS n FROM app.LicenceKept"))[0].n === 1;
const clear = () =>
  query(
    `DELETE FROM app.LicenceKept;
     DELETE FROM app.LicenceUserState WHERE MachineHash = @Pc;
     DELETE FROM app.LicenceState WHERE MachineHash = @Pc;`,
    { Pc: PC },
  );
const record = () => query("EXEC internal.usp_LicenceKept_Record;");

// Undefined until it has been read, so that an early failure leaves the table as it was.
let hadMark;

async function migrationCases() {
  ok(await marksUnderMigration({ user: true }), "a database in use is marked");
  ok(
    await marksUnderMigration({ user: true, state: EMPTY }),
    "an older build's empty row is no licence",
  );
  ok(
    await marksUnderMigration({ user: true, userState: UNUSED_USER }),
    "a bare time mark is no licence",
  );
  ok(!(await marksUnderMigration({ user: false })), "a new installation is not marked");
  ok(
    !(await marksUnderMigration({ user: true, state: LICENSED })),
    "a beta or trial database is not marked",
  );
  ok(
    !(await marksUnderMigration({ user: true, userState: USED_USER })),
    "hours of use are a licence too",
  );
}

async function procedureCases() {
  await clear();
  await record();
  await record();
  ok(await kept(), "the procedure marks a database in use, once");
  const read = await query("EXEC internal.usp_LicenceKept_Get;");
  ok(read[0].Kept === true, "and reads it back");

  await clear();
  await query("INSERT app.LicenceState (MachineHash, State) VALUES (@Pc, @State)", {
    Pc: PC,
    State: LICENSED,
  });
  await record();
  ok(!(await kept()), "the procedure refuses a database holding a licence");

  // Only where the two logins differ, as in CI, which runs the procedures as the app's login.
  if (!process.env.DB_SETUP_USER) return;
  await expectCode(229, "the app's login cannot write the mark", () =>
    exec("internal.usp_LicenceKept_Record"),
  );
}

async function suite() {
  hadMark = await kept();
  await migrationCases();
  await procedureCases();
}

run(suite, async () => {
  if (hadMark === undefined) return;
  await clear();
  if (hadMark) await query("INSERT app.LicenceKept (KeptId) VALUES (1)");
});
