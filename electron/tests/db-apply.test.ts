import { describe, expect, it } from "vitest";
import { hashSqlModules, retargetDatabase, splitBatches } from "../db-apply";

describe("hashSqlModules (sys.sql_modules integrity)", () => {
  it("produces deterministic hashes independent of row order or schema/name case", () => {
    const a = hashSqlModules([
      {
        schema: "dbo",
        name: "usp_Project_List",
        definition: "CREATE PROC dbo.usp_Project_List AS SELECT 1",
      },
      {
        schema: "internal",
        name: "usp_KeyDeliverable_RollUp",
        definition: "CREATE PROC internal.usp_KeyDeliverable_RollUp AS SELECT 2",
      },
    ]);
    const b = hashSqlModules([
      {
        schema: "INTERNAL",
        name: "USP_KEYDELIVERABLE_ROLLUP",
        definition: "CREATE PROC internal.usp_KeyDeliverable_RollUp AS SELECT 2",
      },
      {
        schema: "DBO",
        name: "USP_PROJECT_LIST",
        definition: "CREATE PROC dbo.usp_Project_List AS SELECT 1",
      },
    ]);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
  });

  it("changes hash when any procedure body or schema changes", () => {
    const base = hashSqlModules([
      { schema: "dbo", name: "usp_Audit_Insert", definition: "SELECT 1" },
    ]);
    const tamperedDef = hashSqlModules([
      { schema: "dbo", name: "usp_Audit_Insert", definition: "SELECT 2" },
    ]);
    const movedSchema = hashSqlModules([
      { schema: "internal", name: "usp_Audit_Insert", definition: "SELECT 1" },
    ]);
    expect(tamperedDef).not.toBe(base);
    expect(movedSchema).not.toBe(base);
  });
});

describe("db-apply helpers", () => {
  it("splits batches on standalone GO separators", () => {
    expect(splitBatches("SELECT 1;\r\nGO -- done\r\nSELECT 2;\nGO\n")).toEqual([
      "SELECT 1;",
      "SELECT 2;",
    ]);
  });

  it("retargets ProjectManager only when dbName differs", () => {
    expect(retargetDatabase("USE ProjectManager;\nGO", "ModulusBeta")).toBe(
      "USE [ModulusBeta];\nGO",
    );
  });
});
