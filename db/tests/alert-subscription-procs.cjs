// Behaviour checks for the push-subscription procs: who may retire whose browser endpoint.
// A push subscription is an object with an owner, so retiring one is an object-level
// authorization decision (ADR-0021) — but neither retire proc checked the owner. Both were
// safe only because every caller passed a server-derived id with @ActorUserId = 0 (the
// dispatch service) or the session's own user id. The checks these assertions cover close
// that: usp_AlertSubscription_Deactivate now refuses a subscription the actor does not own,
// and usp_AlertSubscription_DeactivateByUser lets only the user themselves or an Admin
// retire a user's endpoints. Without them, the "future UI" the Deactivate proc was written
// for would have silenced another user's to-do notifications by passing their id.
//
// Runs against the seeded database in the CI db-apply job (E2E_SEED=1: users 1 admin,
// 3 e2e-pm, 5 e2e-viewer) and locally: node db/tests/alert-subscription-procs.cjs. Leaves
// soft-deleted rows behind, so never point it at a real database.
// Env: DB_SERVER, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME (DB_NAME must be set; .env fills the rest).
require("./support/test-env.cjs");
const sql = require("mssql");

const ADMIN = 1;
const OWNER = 3;
const OTHER = 5;
const DISPATCH = 0;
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
async function subscribe(endpoint, actor) {
  const [[row]] = await exec("usp_AlertSubscription_Upsert", {
    Endpoint: endpoint, P256dh: "p256dh-test-key", Auth: "auth-test-key",
    ExpirationTimeUtc: null, ActorUserId: actor,
  });
  return row;
}
const deactivate = (id, actor) =>
  exec("usp_AlertSubscription_Deactivate", { AlertSubscriptionId: id, ActorUserId: actor });
const deactivateByUser = (userId, actor) =>
  exec("usp_AlertSubscription_DeactivateByUser", { UserId: userId, ActorUserId: actor });

(async () => {
  pool = await sql.connect({
    server: process.env.DB_SERVER || "localhost", port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD,
    options: { trustServerCertificate: true, encrypt: true },
  });
  const stamp = `https://push.example/${Date.now()}`;

  // ---- a subscription belongs to the user who registered it ----------------------------------
  const mine = await subscribe(`${stamp}/a`, OWNER);
  ok(mine.UserId === OWNER, "a subscription is stored under the registering user");

  // ---- Deactivate: only the owner or an active Admin (@ActorUserId > 0) -----------------------
  await expectCode(50003, "ActorUserId 0 bypass is refused", () =>
    deactivate(mine.AlertSubscriptionId, DISPATCH));
  await expectCode(50003, "another user cannot retire my subscription", () =>
    deactivate(mine.AlertSubscriptionId, OTHER));
  await deactivate(mine.AlertSubscriptionId, OWNER);
  // Re-registering the endpoint proves the row really was retired: the proc only reuses a
  // live row, so a new id means the old one is gone.
  const again = await subscribe(`${stamp}/a`, OWNER);
  ok(again.AlertSubscriptionId !== mine.AlertSubscriptionId, "the owner's retire took effect");

  // An Admin or owner retires an expired endpoint; ActorUserId 0 is refused.
  await deactivate(again.AlertSubscriptionId, ADMIN);
  const third = await subscribe(`${stamp}/a`, OWNER);
  ok(third.AlertSubscriptionId !== again.AlertSubscriptionId, "an active Admin may retire an endpoint");

  // Retiring an already-retired id by owner/admin is a silent no-op.
  await deactivate(third.AlertSubscriptionId, OWNER);
  await deactivate(third.AlertSubscriptionId, OWNER);
  ok(true, "retiring an already-retired subscription is a no-op");

  // ---- DeactivateByUser: only the user themselves or an Admin -------------------------------
  const forLogout = await subscribe(`${stamp}/b`, OWNER);
  ok(forLogout.UserId === OWNER, "a second endpoint registers for the same user");
  await expectCode(50003, "ActorUserId 0 bypass is refused on DeactivateByUser", () =>
    deactivateByUser(OWNER, DISPATCH));
  await expectCode(50003, "another user cannot retire a user's endpoints", () =>
    deactivateByUser(OWNER, OTHER));
  await deactivateByUser(OWNER, OWNER);
  const afterSelf = await subscribe(`${stamp}/b`, OWNER);
  ok(afterSelf.AlertSubscriptionId !== forLogout.AlertSubscriptionId, "logout retires my own");

  // An Admin forces a logout.
  await deactivateByUser(OWNER, ADMIN);
  const afterAdmin = await subscribe(`${stamp}/b`, OWNER);
  ok(afterAdmin.AlertSubscriptionId !== afterSelf.AlertSubscriptionId, "an Admin forces a logout");
  await expectCode(50004, "an unknown user id is refused", () => deactivateByUser(2147483647, ADMIN));

  // ---- one endpoint belongs to one user at a time ---------------------------------------------
  // A shared browser profile: signing in as someone else takes the endpoint over, so the
  // first account stops receiving the second account's to-do titles.
  const shared = await subscribe(`${stamp}/c`, OWNER);
  const taken = await subscribe(`${stamp}/c`, OTHER);
  ok(taken.UserId === OTHER, "re-registering an endpoint transfers it to the new user");
  ok(taken.AlertSubscriptionId !== shared.AlertSubscriptionId, "and the previous row is retired");
  await expectCode(50003, "the previous owner can no longer retire it", () =>
    deactivate(taken.AlertSubscriptionId, OWNER));
  await deactivateByUser(OTHER, OTHER);

  // ---- a user keeps a bounded number of active endpoints ----------------------------------------
  // Deactivate returns quietly for a retired row and refuses another user's active one, so
  // asking as someone else counts the active endpoints without changing any of them.
  const countActive = async (ids, probeUserId) => {
    let active = 0;
    for (const id of ids) {
      try {
        await deactivate(id, probeUserId);
      } catch (e) {
        if (e.number !== 50003) throw e;
        active++;
      }
    }
    return active;
  };
  await deactivateByUser(OTHER, OTHER);
  const capIds = [];
  let last;
  for (let i = 0; i < 12; i++) {
    last = await subscribe(`${stamp}/cap${i}`, OTHER);
    capIds.push(last.AlertSubscriptionId);
  }
  const [[kept]] = await exec("usp_AlertSubscription_Upsert", {
    Endpoint: `${stamp}/cap11`, P256dh: "p256dh-test-key", Auth: "auth-test-key",
    ExpirationTimeUtc: null, ActorUserId: OTHER,
  });
  ok(kept.AlertSubscriptionId === last.AlertSubscriptionId, "the newest registration is the one kept");
  ok(
    (await countActive(capIds, OWNER)) === 10,
    "twelve registrations leave ten active endpoints, and refreshing one does not change the count",
  );
  await deactivateByUser(OTHER, OTHER);

  // ---- push deliveries are recorded per alert, subscription and day ---------------------------
  const sub = await subscribe(`${stamp}/push`, OWNER);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const makeAlert = async (label) => {
    const [[todo]] = await exec("usp_TodoItem_Create", {
      TodoItem: `push ${label} ${Date.now()}`, Status: "Not Started", ActorUserId: OWNER,
    });
    const [[alert]] = await exec("usp_TodoAlert_Create", {
      TodoItemId: todo.TodoItemId, AlertDay: yesterday, IsDismissed: 0, ActorUserId: OWNER,
    });
    return alert.TodoAlertId;
  };
  const alertA = await makeAlert("a");
  const alertB = await makeAlert("b");
  const due = async () => {
    const [rows] = await exec("usp_TodoAlert_ListPushDeliveries", { LocalNow: new Date() });
    return rows.filter(
      (r) =>
        r.AlertSubscriptionId === sub.AlertSubscriptionId &&
        (r.TodoAlertId === alertA || r.TodoAlertId === alertB),
    );
  };
  const first = await due();
  ok(first.length === 2, "two alerts due for one subscription are both listed");
  const page = async (afterAlert, afterSub, batch = 500) => {
    const [rows] = await exec("usp_TodoAlert_ListPushDeliveries", {
      LocalNow: new Date(), BatchSize: batch,
      AfterTodoAlertId: afterAlert, AfterAlertSubscriptionId: afterSub,
    });
    return rows;
  };
  const ours = (rows) =>
    rows.filter(
      (r) =>
        r.AlertSubscriptionId === sub.AlertSubscriptionId &&
        (r.TodoAlertId === alertA || r.TodoAlertId === alertB),
    );
  const behindA = ours(await page(alertA, sub.AlertSubscriptionId));
  ok(
    behindA.length === 1 && behindA[0].TodoAlertId === alertB,
    "a page starts behind the row it is given, so a row that keeps failing holds nothing back",
  );
  ok(
    ours(await page(alertB, sub.AlertSubscriptionId)).length === 0,
    "a page lists nothing from before the row it starts behind",
  );
  ok((await page(null, null, 1)).length === 1, "a page holds no more than its batch size");
  const day = first[0].AlertDate;
  const record = (alertId, actor = OWNER) =>
    exec("usp_AlertSubscription_RecordDelivery", {
      AlertSubscriptionId: sub.AlertSubscriptionId, TodoAlertId: alertId, AlertDate: day,
      ActorUserId: actor,
    });
  await expectCode(50003, "ActorUserId 0 bypass is refused on RecordDelivery", () =>
    record(alertA, DISPATCH));
  await record(alertA);
  const afterA = await due();
  ok(
    afterA.length === 1 && afterA[0].TodoAlertId === alertB,
    "a push for one alert does not hold back the other that day",
  );
  await record(alertA);
  ok(
    (await due()).every((r) => r.TodoAlertId !== alertA),
    "recording one delivery twice is accepted and keeps it delivered",
  );
  await record(alertB);
  ok((await due()).length === 0, "nothing is listed once every due alert was pushed that day");
  await deactivateByUser(OWNER, OWNER);

  console.log(`${passes} passed, ${failures} failed`);
  await pool.close();
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
