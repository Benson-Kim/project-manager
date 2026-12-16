import { ReportBuilder, type TransferReport } from "@/modules/transfer/report";
import { MAX_LINKS_PER_ROW, type RequirementEntry } from "./payload";

export interface LocalRequirement {
  id: number;
  uid: string;
  parentUid: string | null;
  type: string;
  requirement: string;
  isMet: boolean;
  moscow: string | null;
  acceptanceCriteria: string | null;
  estimateDays: number | null;
  isDeleted: boolean;
  updatedAtMs: number;
  rowVer: number;
}

export interface LocalLink {
  uid: string;
  validatesUid: string;
}

export interface LinkRule {
  downstreamType: string;
  upstreamType: string;
}

export interface PlanInput {
  local: LocalRequirement[];
  localLinks: LocalLink[];
  rules: LinkRule[];
  entries: RequirementEntry[];
  exportedAtMs: number;
}

export interface CreateOp {
  uid: string;
  parentUid: string | null;
  type: string | null;
  requirement: string;
  isMet: boolean;
  moscow: string | null;
  acceptanceCriteria: string | null;
  estimateDays: number | null;
}

export interface UpdateOp {
  uid: string;
  type: string;
  requirement: string;
  isMet: boolean;
  rowChanged: boolean;
  links: string[] | null;
  moscow: { value: string | null } | null;
  planning: { acceptanceCriteria: string | null; estimateDays: number | null } | null;
}

export interface LinkOp {
  uid: string;
  links: string[];
}

export interface RequirementPlan {
  creates: CreateOp[];
  updates: UpdateOp[];
  createdLinks: LinkOp[];
  localRows: ReadonlyMap<string, { id: number; rowVer: number }>;
  report: TransferReport;
}

const lower = (value: string) => value.toLowerCase();
const blankToNull = (value: string | null) =>
  value === null || value.trim() === "" ? null : value;

/**
 * Works out what a merge would do. Pure: it reads rows already loaded and writes nothing.
 * Rows are matched by key; a row deleted here stays deleted, a row changed here after the file
 * was made is kept, and links are only ever added.
 */
export function planRequirements(input: PlanInput): RequirementPlan {
  const report = new ReportBuilder();
  const localByUid = new Map(input.local.map((row) => [row.uid, row]));
  const liveLocal = input.local.filter((row) => !row.isDeleted);
  const typeOf = new Map(liveLocal.map((row) => [row.uid, row.type]));
  const labelOf = new Map(input.local.map((row) => [row.uid, row.requirement]));

  const seen = new Set<string>();
  const rows: RequirementEntry[] = [];
  for (const entry of input.entries) {
    const row = {
      ...entry,
      uid: lower(entry.uid),
      parentUid: entry.parentUid === null ? null : lower(entry.parentUid),
      validatesUids: entry.validatesUids.map(lower),
    };
    if (seen.has(row.uid)) {
      report.dropped({ uid: row.uid, label: row.requirement });
      continue;
    }
    seen.add(row.uid);
    if (!labelOf.has(row.uid)) labelOf.set(row.uid, row.requirement);
    rows.push(row);
  }

  const fresh: RequirementEntry[] = [];
  const matched: Array<{ file: RequirementEntry; local: LocalRequirement }> = [];
  for (const row of rows) {
    const local = localByUid.get(row.uid);
    if (!local) fresh.push(row);
    else if (local.isDeleted) report.keptDeleted({ uid: row.uid, label: local.requirement });
    else matched.push({ file: row, local });
  }

  const creates: CreateOp[] = [];
  const created: RequirementEntry[] = [];
  let pending = fresh;
  while (pending.length > 0) {
    const waiting: RequirementEntry[] = [];
    for (const row of pending) {
      const parentType = row.parentUid === null ? null : typeOf.get(row.parentUid);
      if (row.parentUid !== null && parentType === undefined) {
        waiting.push(row);
        continue;
      }
      typeOf.set(row.uid, parentType ?? row.type);
      creates.push({
        uid: row.uid,
        parentUid: row.parentUid,
        type: row.parentUid === null ? row.type : null,
        requirement: row.requirement,
        isMet: row.isMet,
        moscow: row.moscow,
        acceptanceCriteria: blankToNull(row.acceptanceCriteria),
        estimateDays: row.estimateDays,
      });
      created.push(row);
      report.added();
    }
    if (waiting.length === pending.length) {
      for (const row of waiting) report.dropped({ uid: row.uid, label: row.requirement });
      break;
    }
    pending = waiting;
  }

  const parentsHere = new Set(
    liveLocal.flatMap((row) => (row.parentUid === null ? [] : [row.parentUid])),
  );
  for (const row of created) if (row.parentUid !== null) parentsHere.add(row.parentUid);
  const finalType = new Map<string, string>();
  for (const { file, local } of matched) {
    const keepType =
      local.updatedAtMs > input.exportedAtMs ||
      local.parentUid !== null ||
      parentsHere.has(local.uid);
    const type = keepType ? local.type : file.type;
    finalType.set(local.uid, type);
    typeOf.set(local.uid, type);
  }

  const rules = new Set(input.rules.map((rule) => `${rule.downstreamType}|${rule.upstreamType}`));
  const liveLinks = new Map<string, Set<string>>();
  const addGraphLink = (from: string, to: string) => {
    const set = liveLinks.get(from) ?? new Set<string>();
    set.add(to);
    liveLinks.set(from, set);
  };
  for (const link of input.localLinks) {
    addGraphLink(link.uid, link.validatesUid);
  }

  // Matches dbo.usp_Requirement_AssertNoLinkLoop: reject links that would introduce a cycle.
  const reaches = (from: string, target: string): boolean => {
    const seen = new Set<string>([from]);
    const stack = [from];
    for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
      if (current === target) return true;
      for (const next of liveLinks.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return false;
  };

  function newLinks(
    uid: string,
    wanted: string[],
    existing: ReadonlySet<string>,
    commitToGraph: boolean,
  ) {
    const accepted: string[] = [];
    const refused: string[] = [];
    for (const target of wanted) {
      const targetType = typeOf.get(target);
      if (existing.has(target) || accepted.includes(target) || targetType === undefined) continue;
      const allowed =
        target !== uid &&
        existing.size + accepted.length < MAX_LINKS_PER_ROW &&
        rules.has(`${typeOf.get(uid)}|${targetType}`) &&
        !reaches(target, uid);
      if (allowed) {
        accepted.push(target);
        if (commitToGraph) addGraphLink(uid, target);
      } else {
        refused.push(target);
      }
    }
    return { accepted, refused };
  }

  function reportRefused(uid: string, refused: string[]) {
    for (const target of refused) {
      report.dropped({ uid, label: `${labelOf.get(uid) ?? ""} > ${labelOf.get(target) ?? ""}` });
    }
  }

  const updates: UpdateOp[] = [];
  for (const { file, local } of matched) {
    const type = finalType.get(local.uid) ?? local.type;
    const existing = new Set(liveLinks.get(local.uid) ?? []);
    const willKeepLocal = local.updatedAtMs > input.exportedAtMs;
    const { accepted, refused } = newLinks(local.uid, file.validatesUids, existing, !willKeepLocal);
    const rowChanged =
      file.requirement !== local.requirement || file.isMet !== local.isMet || type !== local.type;
    const moscowChanged = file.moscow !== local.moscow;
    const planningChanged =
      blankToNull(file.acceptanceCriteria) !== blankToNull(local.acceptanceCriteria) ||
      file.estimateDays !== local.estimateDays;
    if (!rowChanged && !moscowChanged && !planningChanged && accepted.length === 0) {
      report.unchanged();
      continue;
    }
    if (willKeepLocal) {
      report.keptLocal({ uid: local.uid, label: local.requirement });
      continue;
    }
    reportRefused(local.uid, refused);
    report.updated();
    updates.push({
      uid: local.uid,
      type,
      requirement: file.requirement,
      isMet: file.isMet,
      rowChanged,
      links: accepted.length > 0 ? [...existing, ...accepted] : null,
      moscow: moscowChanged ? { value: file.moscow } : null,
      planning: planningChanged
        ? {
            acceptanceCriteria: blankToNull(file.acceptanceCriteria),
            estimateDays: file.estimateDays,
          }
        : null,
    });
  }

  const createdLinks: LinkOp[] = [];
  for (const row of created) {
    const { accepted, refused } = newLinks(row.uid, row.validatesUids, new Set(), true);
    reportRefused(row.uid, refused);
    if (accepted.length > 0) createdLinks.push({ uid: row.uid, links: accepted });
  }

  const localRows = new Map(liveLocal.map((row) => [row.uid, { id: row.id, rowVer: row.rowVer }]));
  return { creates, updates, createdLinks, localRows, report: report.build() };
}
