// Behaviour checks for the non-working-day procs (vacation, days off, statutory holidays).
// The table holds two scopes in one place, so the whole risk is that one scope's rule leaks into
// the other: a statutory holiday is app-wide, shows on every project and only an administrator
// may set or drop one, while a vacation day or a day off is one person's: only they read it, and
// only they, an administrator or their project manager may mark or remove it. These assertions pin both rules in the procs, where they are enforced, rather
// than in the dialog that calls them.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin, 3 e2e-pm
// Manager on project 2, 4 e2e-contributor, 5 e2e-viewer) and locally:
// node db/tests/non-working-day-procs.cjs.
// Leaves soft-deleted rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
require("./support/test-env.cjs");
const sql = require("mssql");

const ADMIN = 1;
const MANAGER = 3;
const VIEWER = 5;
let pool;
let failures = 0;
let passes = 0;

async function exec(proc, params) {
  const req = pool.request();
  for (const [k, v] of Object.entries(params)) req.input(k, v);
  return (await req.execute(proc)).recordsets;
}
function ok(cond, label) {
  if (cond) passes++;
  else {
    failures++;
    console.log("FAIL", label);
  }
}
async function expectCode(code, label, fn) {
  try {
    await fn();
    ok(false, `${label}: expected ${code}, got success`);
  } catch (e) {
    ok(e.number === code, `${label}: expected ${code}, got ${e.number} ${e.message}`);
  }
}

// Days far enough ahead that no seeded row sits on them, as "YYYY-MM-DD".
const now = new Date();
const day = (n) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + n))
    .toISOString()
    .slice(0, 10);

const create = (actor, fields) =>
  exec("usp_NonWorkingDay_Create", {
    DayKind: "vacation",
    Icon: "beach-umbrella",
    Note: null,
    ActorUserId: actor,
    ...fields,
  });
const list = (actor, from, to) =>
  exec("usp_NonWorkingDay_List", { ActorUserId: actor, From: from, To: to });
const remove = (id, rowVer, actor) =>
  exec("usp_NonWorkingDay_Delete", { NonWorkingDayId: id, RowVer: rowVer, ActorUserId: actor });

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
  });

  // The app login may execute procs and read no table, so the fixture is checked through one.
  const users = await exec("usp_User_List", { ActorUserId: ADMIN, PageSize: 100 })
    .then(([rows]) => rows)
    .catch(() => []);
  const of = (id) => users.find((u) => u.UserId === id);
  if (![ADMIN, MANAGER, VIEWER].every((id) => of(id)?.IsActive)) {
    console.log("FAIL the e2e users are not seeded; run the db-apply job with E2E_SEED=1");
    process.exit(2);
  }
  ok(of(MANAGER).RoleName !== "Admin", "e2e-pm is no administrator, so it can test that rule");

  // Each run takes its own fortnight, so repeated runs never collide on the one-marker-a-day index.
  const base = 400 + (Math.floor(Date.now() / 1000) % 2000);
  const d = (n) => day(base + n);

  // ---- a personal day is its owner's ---------------------------------------------------------
  const [mine] = await create(MANAGER, { Dates: JSON.stringify([d(0), d(1)]) });
  ok(mine.length === 2, "a batch marks every day picked");
  ok(
    mine.every((r) => r.UserId === MANAGER && r.PersonId !== null),
    "a vacation day is stored under its owner and their person",
  );

  const [again] = await create(MANAGER, { Dates: JSON.stringify([d(0), d(2)]) });
  ok(
    again.length === 1 && again[0].Date.toISOString().slice(0, 10) === d(2),
    "a day already marked is left as it is, so re-saving a month is harmless",
  );

  ok((await list(MANAGER, d(0), d(2)))[0].length === 3, "the owner reads their own days back");
  ok((await list(VIEWER, d(0), d(2)))[0].length === 0, "nobody else sees another person's days");

  await expectCode(50003, "nobody else may take another person's day off the calendar", () =>
    remove(mine[0].NonWorkingDayId, mine[0].RowVer, VIEWER),
  );
  await expectCode(50002, "a stale row version refuses the delete", () =>
    remove(mine[0].NonWorkingDayId, Number(mine[0].RowVer) - 1, MANAGER),
  );
  await remove(mine[0].NonWorkingDayId, mine[0].RowVer, MANAGER);
  ok((await list(MANAGER, d(0), d(0)))[0].length === 0, "the owner's own delete took effect");
  await remove(mine[1].NonWorkingDayId, mine[1].RowVer, ADMIN);
  ok(
    (await list(MANAGER, d(1), d(1)))[0].length === 0,
    "an administrator may clear someone's day, as their manager may (ADR-0090)",
  );

  // ---- a statutory holiday is everyone's, and the administrator's to set ----------------------
  await expectCode(50003, "a manager cannot set a holiday the whole app sees", () =>
    create(MANAGER, { DayKind: "holiday", Icon: "sun", Dates: JSON.stringify([d(3)]) }),
  );
  const [holidays] = await create(ADMIN, {
    DayKind: "holiday",
    Icon: "sun",
    Note: "Public holiday",
    Dates: JSON.stringify([d(3)]),
  });
  ok(
    holidays.length === 1 && holidays[0].UserId === null,
    "a statutory holiday is stored under nobody's name",
  );

  ok(
    (await list(VIEWER, d(3), d(3)))[0].length === 1,
    "everyone sees the holiday, whatever project they are on",
  );
  ok((await list(MANAGER, d(3), d(3)))[0].length === 1, "and so does the manager");

  await expectCode(50003, "a viewer cannot take the holiday off the calendar", () =>
    remove(holidays[0].NonWorkingDayId, holidays[0].RowVer, VIEWER),
  );
  await remove(holidays[0].NonWorkingDayId, holidays[0].RowVer, ADMIN);
  ok((await list(ADMIN, d(3), d(3)))[0].length === 0, "the administrator's delete took effect");
  await expectCode(50001, "a day already gone is not found", () =>
    remove(holidays[0].NonWorkingDayId, holidays[0].RowVer, ADMIN),
  );

  // ---- the input the procs will not take ------------------------------------------------------
  await expectCode(50004, "a date that is not a day is refused", () =>
    create(MANAGER, { Dates: JSON.stringify(["24/12/2026"]) }),
  );
  await expectCode(50004, "no days at all is refused", () => create(MANAGER, { Dates: "[]" }));
  await expectCode(50004, "more days than a calendar window holds is refused", () =>
    create(MANAGER, { Dates: JSON.stringify(Array.from({ length: 63 }, (_, i) => d(100 + i))) }),
  );
  await expectCode(50004, "an unknown mark is refused", () =>
    create(MANAGER, { Icon: "rocket", Dates: JSON.stringify([d(4)]) }),
  );
  await expectCode(50004, "markup in the note is refused", () =>
    create(MANAGER, { Note: "<b>away</b>", Dates: JSON.stringify([d(4)]) }),
  );
  await expectCode(50004, "a window wider than the years the sums reach is refused", () =>
    list(MANAGER, d(0), d(1200)),
  );
  await create(MANAGER, { Dates: JSON.stringify([d(999)]) });
  ok(
    (await list(MANAGER, d(0), d(1000)))[0].length >= 2,
    "a window of a few years comes back in one read",
  );

  for (const row of [...mine.slice(2), ...again])
    await remove(row.NonWorkingDayId, row.RowVer, MANAGER).catch(() => {});

  console.log(`${passes} passed, ${failures} failed`);
  await pool.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
