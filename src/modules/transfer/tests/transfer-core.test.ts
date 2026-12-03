import type { DbTransaction } from "@/lib/db";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { canonicalJson } from "../canonical";
import {
  ENVELOPE_VERSION,
  MAX_FILE_BYTES,
  parseEnvelope,
  sealEnvelope,
  serializeEnvelope,
  type EnvelopeParts,
} from "../envelope";
import { migratePayload } from "../migrate";
import { defineTransfer, TransferRegistry } from "../registry";
import { ReportBuilder, MAX_REPORT_ITEMS } from "../report";
import { isTransferRefusal, TransferRefusal } from "../refusal";
import { buildExportFile, planImportFile } from "../service";

const parts = (over: Partial<EnvelopeParts> = {}): EnvelopeParts => ({
  modulus: ENVELOPE_VERSION,
  module: "requirements",
  schemaVersion: 1,
  app: { name: "Modulus", version: "1.0.0" },
  exportedAtUtc: "2026-12-01T10:00:00.000Z",
  source: { projectName: "Alpha" },
  payload: { rows: [{ uid: "a", text: "one" }] },
  ...over,
});

const bytes = (text: string) => new TextEncoder().encode(text);
const file = (over: Partial<EnvelopeParts> = {}) =>
  bytes(serializeEnvelope(sealEnvelope(parts(over))));

function refusal(run: () => unknown): TransferRefusal {
  try {
    run();
  } catch (err) {
    if (isTransferRefusal(err)) return err;
    throw err;
  }
  throw new Error("expected a refusal");
}

describe("canonicalJson", () => {
  it("sorts members at every depth and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,1]},"b":1}',
    );
  });

  it("gives one text whatever the member order", () => {
    expect(canonicalJson({ x: 1, y: 2 })).toBe(canonicalJson({ y: 2, x: 1 }));
  });

  it("leaves out undefined members and refuses non-finite numbers", () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJson({ a: () => 1 })).toThrow(TypeError);
  });
});

describe("parseEnvelope", () => {
  it("round-trips a sealed file", () => {
    const env = parseEnvelope(file(), "requirements");
    expect(env.payload).toEqual({ rows: [{ uid: "a", text: "one" }] });
    expect(env.checksum).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("refuses a file over the size cap before reading it", () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    expect(refusal(() => parseEnvelope(big, "requirements")).reason).toBe("tooLarge");
  });

  it("refuses text that is not JSON, not an object, or not a Modulus file", () => {
    for (const text of ["{nope", "[]", '"x"', "{}", '{"hello":1}']) {
      expect(refusal(() => parseEnvelope(bytes(text), "requirements")).reason).toBe(
        "notModulusFile",
      );
    }
    expect(
      refusal(() => parseEnvelope(new Uint8Array([0xff, 0xfe, 0x00]), "requirements")).reason,
    ).toBe("notModulusFile");
  });

  it("refuses a newer envelope by naming its version, even with members it does not know", () => {
    const sealed = JSON.parse(serializeEnvelope(sealEnvelope(parts())));
    const err = refusal(() =>
      parseEnvelope(bytes(JSON.stringify({ ...sealed, modulus: 2, extra: true })), "requirements"),
    );
    expect(err.reason).toBe("newerEnvelope");
    expect(err.message).toContain("2");
    expect(err.message).toMatch(/Update Modulus/);
  });

  it("rejects an unknown member in the envelope", () => {
    const sealed = JSON.parse(serializeEnvelope(sealEnvelope(parts())));
    expect(
      refusal(() =>
        parseEnvelope(bytes(JSON.stringify({ ...sealed, admin: true })), "requirements"),
      ).reason,
    ).toBe("notModulusFile");
  });

  it("refuses a payload changed after export", () => {
    const sealed = JSON.parse(serializeEnvelope(sealEnvelope(parts())));
    sealed.payload.rows[0].text = "changed";
    expect(refusal(() => parseEnvelope(bytes(JSON.stringify(sealed)), "requirements")).reason).toBe(
      "checksumMismatch",
    );
  });

  it("refuses a file made for another module", () => {
    expect(refusal(() => parseEnvelope(file(), "wbs")).reason).toBe("wrongModule");
  });

  it("refuses an envelope nested deep enough to overflow the checksum", () => {
    const nested = `${"[".repeat(20_000)}1${"]".repeat(20_000)}`;
    const text = JSON.stringify({ ...sealEnvelope(parts()), payload: { deep: "@" } }).replace(
      '"@"',
      nested,
    );
    const reason = refusal(() => parseEnvelope(bytes(text), "requirements")).reason;
    expect(["notModulusFile", "checksumMismatch"]).toContain(reason);
  });
});

describe("migratePayload", () => {
  const steps = {
    1: (p: unknown) => ({ ...(p as object), two: true }),
    2: (p: unknown) => ({ ...(p as object), three: true }),
  };

  it("walks older payloads forward through every step", () => {
    expect(migratePayload({ a: 1 }, 1, 3, steps)).toEqual({ a: 1, two: true, three: true });
    expect(migratePayload({ a: 1 }, 3, 3, steps)).toEqual({ a: 1 });
  });

  it("refuses a newer payload by version, and an older one with a step missing", () => {
    const newer = refusal(() => migratePayload({}, 4, 3, steps));
    expect(newer.reason).toBe("newerPayload");
    expect(newer.message).toContain("4");
    expect(refusal(() => migratePayload({}, 1, 3, { 2: steps[2] })).reason).toBe("payloadTooOld");
  });
});

describe("report", () => {
  it("counts every kind exactly and names only the first few", () => {
    const report = new ReportBuilder();
    for (let i = 0; i < MAX_REPORT_ITEMS + 10; i += 1)
      report.keptLocal({ uid: String(i), label: "x" });
    report.added();
    report.updated();
    report.unchanged();
    report.keptDeleted({ uid: "d", label: "  a\n  long   ".padEnd(300, "z") });
    const built = report.build();
    expect(built.keptLocal.total).toBe(MAX_REPORT_ITEMS + 10);
    expect(built.keptLocal.items).toHaveLength(MAX_REPORT_ITEMS);
    expect([built.added, built.updated, built.unchanged]).toEqual([1, 1, 1]);
    expect(built.keptDeleted.items[0]!.label.length).toBeLessThanOrEqual(80);
    expect(built.keptDeleted.items[0]!.label).not.toMatch(/\s{2}/);
  });
});

describe("registry and service", () => {
  const schema = z.strictObject({
    rows: z.array(z.strictObject({ uid: z.string(), text: z.string() })).max(10),
  });
  const applied: string[] = [];
  const transferModule = defineTransfer({
    key: "requirements",
    schemaVersion: 2,
    payloadSchema: schema,
    migrations: { 1: (p) => p },
    buildPayload: async () => ({ rows: [{ uid: "a", text: "one" }] }),
    plan: async (_ctx, payload) => {
      const report = new ReportBuilder();
      payload.rows.forEach(() => report.added());
      return { report: report.build(), apply: async () => void applied.push("done") };
    },
  });
  const ctx = { projectId: 1, actorUserId: 1 };

  it("exports a file that imports back into a plan", async () => {
    const text = await buildExportFile(transferModule, ctx, {
      projectName: "Alpha",
      appName: "Modulus",
      appVersion: "1.0.0",
    });
    const plan = await planImportFile(transferModule, ctx, bytes(text));
    expect(plan.report.added).toBe(1);
    expect(applied).toHaveLength(0);
    await plan.apply({} as DbTransaction, 1);
    expect(applied).toEqual(["done"]);
  });

  it("migrates an older file and refuses a payload with members it does not know", async () => {
    const plan = await planImportFile(transferModule, ctx, file({ schemaVersion: 1 }));
    expect(plan.report.added).toBe(1);
    const err = await planImportFile(
      transferModule,
      ctx,
      file({ schemaVersion: 2, payload: { rows: [], extra: 1 } }),
    ).catch((e) => e);
    expect(isTransferRefusal(err) && err.reason).toBe("invalidPayload");
  });

  it("refuses a payload newer than this copy", async () => {
    const err = await planImportFile(transferModule, ctx, file({ schemaVersion: 3 })).catch(
      (e) => e,
    );
    expect(isTransferRefusal(err) && err.reason).toBe("newerPayload");
  });

  it("will not register one key twice", () => {
    expect(() => new TransferRegistry([transferModule, transferModule])).toThrow(/twice/);
    expect(new TransferRegistry([transferModule]).get("requirements")).toBe(transferModule);
    expect(new TransferRegistry([transferModule]).get("wbs")).toBeNull();
  });
});
