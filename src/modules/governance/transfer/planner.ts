import { canonicalJson } from "@/modules/transfer/canonical";
import { ReportBuilder, type TransferReport } from "@/modules/transfer/report";
import type { GovernancePayload } from "./payload";

export const GOVERNANCE_TABLES = [
  "stages",
  "tolerances",
  "qualityRecords",
  "productDescriptions",
  "benefits",
  "followOnActions",
  "lessons",
  "reports",
] as const;

export type GovernanceTable = (typeof GOVERNANCE_TABLES)[number];

/** One row already here, in the same shape a file entry resolves to, so the two can be compared. */
export interface LocalGovernanceRow {
  id: number;
  uid: string;
  isDeleted: boolean;
  updatedAtMs: number;
  rowVer: number;
  values: Record<string, unknown>;
  /**
   * What the row here holds in the columns a file cannot carry: references to a stakeholder, an
   * issue or an attachment of this database, which mean nothing in another one. An update writes
   * them back unchanged, so bringing a saved copy in edits the fields the file is about and
   * leaves the rest of the row as the project had it.
   */
  keep?: Record<string, unknown>;
}

export interface GovernanceLocal {
  stages: LocalGovernanceRow[];
  tolerances: LocalGovernanceRow[];
  qualityRecords: LocalGovernanceRow[];
  productDescriptions: LocalGovernanceRow[];
  benefits: LocalGovernanceRow[];
  followOnActions: LocalGovernanceRow[];
  lessons: LocalGovernanceRow[];
  reports: LocalGovernanceRow[];
  /** The work breakdown of the target project, by the key its rows keep across a transfer. */
  deliverableIdsByUid: Record<string, number>;
}

export interface GovernanceOp {
  table: GovernanceTable;
  uid: string;
  /** null on a row this import creates; the stage a child hangs from is named by uid, not by id. */
  id: number | null;
  rowVer: number | null;
  values: Record<string, unknown>;
  /** On an update, the local-only columns to write back untouched; empty on a create. */
  keep: Record<string, unknown>;
}

export interface GovernancePlan {
  report: TransferReport;
  ops: GovernanceOp[];
  localIds: Array<[string, { id: number; rowVer: number }]>;
}

export interface GovernancePlanInput {
  local: GovernanceLocal;
  payload: GovernancePayload;
  exportedAtMs: number;
}

const key = (table: GovernanceTable, uid: string) => `${table}:${uid}`;

/**
 * A reference a governance row makes to something outside the registers. A deliverable is resolved
 * against the target project's own work breakdown and nowhere else, so a key that belongs to another
 * project resolves to nothing: a file cannot pull a row in by naming its key.
 */
function deliverableId(uid: string | null, local: GovernanceLocal): number | null {
  if (uid === null) return null;
  return local.deliverableIdsByUid[uid] ?? null;
}

function stageUid(uid: string | null, stagesInFile: ReadonlySet<string>): string | null {
  if (uid === null) return null;
  return stagesInFile.has(uid) ? uid : null;
}

interface Resolved {
  uid: string;
  label: string;
  values: Record<string, unknown>;
  /** A reference the file made that the target could not resolve, worth naming in the report. */
  lostRefs: boolean;
  /** The row cannot exist without the reference it lost. */
  drop: boolean;
}

function resolveAll(input: GovernancePlanInput): Record<GovernanceTable, Resolved[]> {
  const { payload, local } = input;
  const stagesInFile = new Set(payload.stages.map((s) => s.uid));
  const ref = (given: unknown, taken: unknown) => given !== null && taken === null;

  const stages = payload.stages.map(({ uid, ...values }) => ({
    uid,
    label: values.name,
    values,
    lostRefs: false,
    drop: false,
  }));

  const tolerances = payload.tolerances.map(({ uid, stageUid: s, deliverableUid: d, ...rest }) => {
    const values = {
      ...rest,
      stageUid: stageUid(s, stagesInFile),
      deliverableId: deliverableId(d, local),
    };
    /**
     * A tolerance with neither owner is the project's own. So a stage or work package tolerance
     * whose owner the target does not have cannot simply lose the reference: it would come back
     * as a tolerance over the whole project. It is dropped and named in the report instead.
     */
    const lostOwner = ref(s, values.stageUid) || ref(d, values.deliverableId);
    return {
      uid,
      label: rest.statusNotes ?? rest.scopeTolerance ?? uid,
      values,
      lostRefs: lostOwner,
      drop: lostOwner,
    };
  });

  const qualityRecords = payload.qualityRecords.map(
    ({ uid, stageUid: s, deliverableUid: d, ...rest }) => {
      const id = deliverableId(d, local);
      const values = { ...rest, stageUid: stageUid(s, stagesInFile), deliverableId: id };
      return {
        uid,
        label: rest.qualityMethod,
        values,
        lostRefs: ref(s, values.stageUid),
        drop: id === null,
      };
    },
  );

  /**
   * A product has at most one live description. One the file describes that already has another
   * description here, or that an earlier entry of the file took, is dropped and named: the
   * description here stands.
   */
  const describedHere = new Map(
    local.productDescriptions
      .filter((row) => !row.isDeleted)
      .map((row) => [row.values.deliverableId as number, row.uid]),
  );
  const describedInFile = new Set<number>();
  const productDescriptions = payload.productDescriptions.map(
    ({ uid, stageUid: s, deliverableUid: d, ...rest }) => {
      const id = deliverableId(d, local);
      const values = { ...rest, stageUid: stageUid(s, stagesInFile), deliverableId: id };
      const owner = id === null ? undefined : describedHere.get(id);
      const taken =
        id !== null && ((owner !== undefined && owner !== uid) || describedInFile.has(id));
      if (id !== null) describedInFile.add(id);
      return {
        uid,
        label: rest.acceptanceCriteria.slice(0, 80),
        values,
        lostRefs: ref(s, values.stageUid),
        drop: id === null || taken,
      };
    },
  );

  const benefits = payload.benefits.map(({ uid, ...values }) => ({
    uid,
    label: values.title,
    values,
    lostRefs: false,
    drop: false,
  }));

  const followOnActions = payload.followOnActions.map(({ uid, stageUid: s, ...rest }) => {
    const values = { ...rest, stageUid: stageUid(s, stagesInFile) };
    return { uid, label: rest.title, values, lostRefs: ref(s, values.stageUid), drop: false };
  });

  const lessons = payload.lessons.map(({ uid, stageUid: s, ...rest }) => {
    const values = { ...rest, stageUid: stageUid(s, stagesInFile) };
    return { uid, label: rest.eventText, values, lostRefs: ref(s, values.stageUid), drop: false };
  });

  const reports = payload.reports.map(({ uid, stageUid: s, workPackageUids, ...rest }) => {
    const named = [...new Set(workPackageUids)];
    const workPackageIds = [...new Set(named.flatMap((u) => deliverableId(u, local) ?? []))];
    const values = { ...rest, stageUid: stageUid(s, stagesInFile), workPackageIds };
    return {
      uid,
      label: rest.title,
      values,
      lostRefs: ref(s, values.stageUid) || workPackageIds.length < named.length,
      drop: false,
    };
  });

  return {
    stages,
    tolerances,
    qualityRecords,
    productDescriptions,
    benefits,
    followOnActions,
    lessons,
    reports,
  };
}

/**
 * What an import of a governance file would do, decided before anything is written. A row the file
 * does not know is left alone; a row changed here after the file was made keeps what it has; a row
 * deleted here is not brought back; and the tables are planned parents first, so a stage exists
 * before the tolerance, record, description, action, lesson or report that names it.
 */
export function planGovernance(input: GovernancePlanInput): GovernancePlan {
  const builder = new ReportBuilder();
  const resolved = resolveAll(input);
  const ops: GovernanceOp[] = [];
  const localIds: Array<[string, { id: number; rowVer: number }]> = [];

  for (const table of GOVERNANCE_TABLES) {
    const locals = new Map(input.local[table].map((row) => [row.uid, row]));
    for (const row of input.local[table]) {
      localIds.push([key(table, row.uid), { id: row.id, rowVer: row.rowVer }]);
    }

    for (const entry of resolved[table]) {
      const here = locals.get(entry.uid);
      if (entry.drop) {
        builder.dropped({ uid: entry.uid, label: entry.label });
        continue;
      }
      if (entry.lostRefs) builder.dropped({ uid: entry.uid, label: entry.label });

      if (!here) {
        ops.push({ table, uid: entry.uid, id: null, rowVer: null, values: entry.values, keep: {} });
        builder.added();
        continue;
      }
      if (here.isDeleted) {
        builder.keptDeleted({ uid: entry.uid, label: entry.label });
        continue;
      }
      if (here.updatedAtMs > input.exportedAtMs) {
        builder.keptLocal({ uid: entry.uid, label: entry.label });
        continue;
      }
      if (canonicalJson(here.values) === canonicalJson(entry.values)) {
        builder.unchanged();
        continue;
      }
      /**
       * A report released as Final is frozen: the proc refuses to edit one, so an import that
       * tried would roll the whole file back. The issued document stands and the file's version
       * of it is named in the report instead.
       */
      if (table === "reports" && here.values.releaseState === "Final") {
        builder.keptLocal({ uid: entry.uid, label: entry.label });
        continue;
      }
      ops.push({
        table,
        uid: entry.uid,
        id: here.id,
        rowVer: here.rowVer,
        values: entry.values,
        keep: here.keep ?? {},
      });
      builder.updated();
    }
  }

  return { report: builder.build(), ops, localIds };
}
