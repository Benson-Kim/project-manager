import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_TRIGGERS } from "../../electron/db-apply";

/**
 * Guardrail: at start-up the desktop app drops every routine not named after a file in db/procs,
 * every view and synonym, and every trigger not in ALLOWED_TRIGGERS. The web edition has no such
 * step, so an object that breaks these rules works everywhere but on a client's PC.
 */
interface Created {
  kind: string;
  name: string;
}

const CREATE =
  /\bCREATE\s+(?:OR\s+ALTER\s+)?(PROC|PROCEDURE|FUNCTION|VIEW|SYNONYM|TRIGGER)\s+((?:\[[^\]]+\]|\w+)(?:\s*\.\s*(?:\[[^\]]+\]|\w+))?)/gi;

function createdObjects(sql: string): Created[] {
  const code = sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, " ");
  return [...code.matchAll(CREATE)].map(([, kind, name]) => ({
    kind: kind!.toUpperCase().replace(/^PROC$/, "PROCEDURE"),
    name: name!.replace(/[[\]\s]/g, "").toLowerCase(),
  }));
}

function sqlFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.toLowerCase().endsWith(".sql"))
    .map((f) => path.join(dir, f));
}

const procFiles = sqlFiles("db/procs");
const routineFiles = new Set(procFiles.map((f) => path.basename(f, ".sql").toLowerCase()));

function survives({ kind, name }: Created): boolean {
  if (kind === "TRIGGER") return ALLOWED_TRIGGERS.has(name);
  if (kind === "VIEW" || kind === "SYNONYM") return false;
  const [schema, routine] = name.split(".");
  return (schema === "dbo" || schema === "internal") && routineFiles.has(routine ?? "");
}

describe("the desktop start-up cleanup keeps everything the scripts create", () => {
  it("finds one folder of scripts per module, the only depth the desktop reads", () => {
    expect(procFiles.length).toBeGreaterThan(700);
    const misplaced = procFiles.filter(
      (f) => path.relative("db/procs", f).split(path.sep).length !== 2,
    );
    expect(misplaced).toEqual([]);
  });

  it("has exactly one routine in each procedure file, named after the file", () => {
    const wrong = procFiles.filter((file) => {
      const created = createdObjects(readFileSync(file, "utf8"));
      const own = path.basename(file, ".sql").toLowerCase();
      return (
        created.length !== 1 || !survives(created[0]!) || created[0]!.name.split(".")[1] !== own
      );
    });
    expect(wrong).toEqual([]);
  });

  it("creates nothing in a migration or seed that the cleanup would drop", () => {
    const dropped = [...sqlFiles("db/migrations"), ...sqlFiles("db/seed")].flatMap((file) =>
      createdObjects(readFileSync(file, "utf8"))
        .filter((object) => !survives(object))
        .map((object) => `${path.basename(file)}: ${object.kind} ${object.name}`),
    );
    expect(dropped).toEqual([]);
  });

  it("allows only triggers a migration still creates", () => {
    const created = sqlFiles("db/migrations")
      .flatMap((file) => createdObjects(readFileSync(file, "utf8")))
      .filter((object) => object.kind === "TRIGGER")
      .map((object) => object.name);
    expect([...ALLOWED_TRIGGERS].filter((name) => !created.includes(name))).toEqual([]);
  });

  it("would catch a view, a synonym, a new trigger and a routine with no file", () => {
    const sql = `
      -- CREATE VIEW app.Commented AS SELECT 1
      CREATE VIEW app.ActiveProject AS SELECT 1 AS One;
      EXEC(N'CREATE OR ALTER TRIGGER [app].[TR_New] ON app.Project AFTER INSERT AS RETURN');
      CREATE SYNONYM dbo.Old FOR app.Project;
      CREATE FUNCTION dbo.ufn_NoSuchFile() RETURNS INT AS BEGIN RETURN 1 END;`;
    const objects = createdObjects(sql);
    expect(objects.map((o) => o.name)).toEqual([
      "app.activeproject",
      "app.tr_new",
      "dbo.old",
      "dbo.ufn_nosuchfile",
    ]);
    expect(objects.filter(survives)).toEqual([]);
  });
});
