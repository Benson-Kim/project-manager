import type { DbTransaction } from "@/lib/db";
import type { z } from "zod";
import type { Envelope } from "./envelope";
import { migratePayload, type PayloadMigrations } from "./migrate";
import { TransferRefusal } from "./refusal";
import type { TransferReport } from "./report";

/** The person asking and the project asked about; a file never chooses either. */
export interface TransferContext {
  projectId: number;
  actorUserId: number;
}

/** An import's target: a project to merge into, or null while a new one is still to be made. */
export interface ImportContext {
  projectId: number | null;
  actorUserId: number;
}

export interface FileInfo {
  exportedAtUtc: string;
  projectName: string;
}

/**
 * The report is read before anything is written. apply writes all of it inside the caller's
 * transaction, so the target's creation and every row land together or not at all.
 */
export interface TransferPlan {
  report: TransferReport;
  apply(tx: DbTransaction, projectId: number): Promise<void>;
}

/** What each module hands in. P is the module's current payload shape. */
export interface TransferModule<P> {
  key: string;
  schemaVersion: number;
  payloadSchema: z.ZodType<P>;
  migrations: PayloadMigrations;
  buildPayload(ctx: TransferContext): Promise<P>;
  plan(ctx: ImportContext, payload: P, file: FileInfo): Promise<TransferPlan>;
}

/** The same module with its payload type closed over, so the registry holds them side by side. */
export interface RegisteredTransfer {
  key: string;
  schemaVersion: number;
  buildPayload(ctx: TransferContext): Promise<Record<string, unknown>>;
  planImport(ctx: ImportContext, envelope: Envelope): Promise<TransferPlan>;
}

export function defineTransfer<P extends Record<string, unknown>>(
  module: TransferModule<P>,
): RegisteredTransfer {
  return {
    key: module.key,
    schemaVersion: module.schemaVersion,
    buildPayload: (ctx) => module.buildPayload(ctx),
    planImport: async (ctx, envelope) => {
      const current = migratePayload(
        envelope.payload,
        envelope.schemaVersion,
        module.schemaVersion,
        module.migrations,
      );
      const parsed = module.payloadSchema.safeParse(current);
      if (!parsed.success) throw new TransferRefusal("invalidPayload");
      return module.plan(ctx, parsed.data, {
        exportedAtUtc: envelope.exportedAtUtc,
        projectName: envelope.source.projectName,
      });
    },
  };
}

export class TransferRegistry {
  private readonly byKey: ReadonlyMap<string, RegisteredTransfer>;

  constructor(modules: readonly RegisteredTransfer[]) {
    const byKey = new Map<string, RegisteredTransfer>();
    for (const m of modules) {
      if (byKey.has(m.key)) throw new Error(`Transfer module "${m.key}" is registered twice`);
      byKey.set(m.key, m);
    }
    this.byKey = byKey;
  }

  get(key: string): RegisteredTransfer | null {
    return this.byKey.get(key) ?? null;
  }

  keys(): string[] {
    return [...this.byKey.keys()];
  }
}
