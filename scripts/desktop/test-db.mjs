// Bundle and run one of the electron/tests/db-*.ts tests against a real SQL Server:
// db-integration unless another is named. db-harness.ts lists the PM_TEST_* variables.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const name = process.argv[2] ?? "db-integration";
const outfile = join(root, "build", "desktop-test", "electron", "tests", `${name}.js`);
await build({
  entryPoints: [join(root, "electron", "tests", `${name}.ts`)],
  outfile,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  external: ["argon2"],
  logLevel: "warning",
});
const r = spawnSync(process.execPath, [outfile], { stdio: "inherit", cwd: root });
process.exit(r.status ?? 1);
