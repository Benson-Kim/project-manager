// What every suite in db/tests shares: the app's connection for procedures, another for the
// suite's own statements, the checks and their tally, and how a run ends. Exit code 1 when a check failed, 2 when the suite could not finish.
require("./test-env.cjs");
const sql = require("mssql");

let pool;
let setupPool;
let lastCall = null;
let passes = 0;
let failures = 0;

/** A request with its parameters bound. JSON goes as NVARCHAR(MAX) whatever its length. */
function request(params = {}, on = pool) {
  const req = on.request();
  for (const [name, value] of Object.entries(params)) {
    if (name.endsWith("Json")) req.input(name, sql.NVarChar(sql.MAX), value);
    else req.input(name, value);
  }
  return req;
}

/** Every recordset the procedure returns. */
async function exec(proc, params) {
  lastCall = { proc, params };
  return (await request(params).execute(proc)).recordsets;
}

/** The first row of the first recordset, or undefined. */
async function one(proc, params) {
  return (await exec(proc, params))[0]?.[0];
}

/**
 * A statement of the suite's own, for a state no procedure can set up or show. The app's login may
 * only run procedures, so it goes through DB_SETUP_USER when that is set.
 */
async function query(text, params) {
  return (await request(params, setupPool).query(text)).recordset;
}

const connect = (user, password) =>
  new sql.ConnectionPool({
    server: process.env.DB_SERVER || "localhost",
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_NAME,
    user,
    password,
    options: { trustServerCertificate: true, encrypt: true },
    connectionTimeout: 60000,
    requestTimeout: 300000,
    pool: { max: 30 },
  }).connect();

function ok(cond, label) {
  if (cond) passes++;
  else {
    failures++;
    console.log("FAIL", label);
  }
}

/** The call must fail with this error number and, when given, this text in its message. */
async function expectCode(code, label, fn, text) {
  try {
    await fn();
  } catch (e) {
    const wanted = `${code}${text ? ` "${text}"` : ""}`;
    ok(e.number === code && (!text || e.message.includes(text)), `${label}: expected ${wanted}, got ${e.number} ${e.message}`);
    return;
  }
  ok(false, `${label}: expected ${code}, got success`);
}

/** Runs the suite, then `cleanUp` whether it finished or not, so a rerun starts from the same state. */
async function run(suite, cleanUp) {
  let finished = false;
  try {
    pool = await connect(process.env.DB_USER, process.env.DB_PASSWORD);
    setupPool = process.env.DB_SETUP_USER
      ? await connect(process.env.DB_SETUP_USER, process.env.DB_SETUP_PASSWORD)
      : pool;
    await suite();
    finished = true;
  } catch (e) {
    console.error(e);
    if (lastCall) console.error(`Last procedure called: ${lastCall.proc}`, JSON.stringify(lastCall.params));
  }
  try {
    if (pool && cleanUp) await cleanUp();
  } catch (e) {
    finished = false;
    console.error("The clean-up failed.", e);
  }
  console.log(`${passes} passed, ${failures} failed${finished ? "" : " before the error above"}`);
  for (const open of new Set([pool, setupPool])) await open?.close().catch(() => undefined);
  process.exit(finished ? (failures ? 1 : 0) : 2);
}

module.exports = { exec, expectCode, ok, one, query, run };
