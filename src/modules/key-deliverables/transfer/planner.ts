import { ReportBuilder, type TransferReport } from "@/modules/transfer/report";
import type { WbsDependencyEntry, WbsEntry } from "./payload";

export interface LocalWbs {
  id: number;
  uid: string;
  parentUid: string | null;
  title: string;
  requestedDate: string | null;
  startDate: string | null;
  deadline: string | null;
  actualDate: string | null;
  priority: string | null;
  status: string | null;
  color: string | null;
  isMilestone: boolean;
  budget: number | null;
  note: string | null;
  hasChildren: boolean;
  assigneeIds: string | null;
  isDeleted: boolean;
  updatedAtMs: number;
  rowVer: number;
}

export interface LocalDependency {
  predecessorUid: string;
  successorUid: string;
}

export interface PlanInput {
  local: LocalWbs[];
  localDependencies: LocalDependency[];
  entries: WbsEntry[];
  dependencies: WbsDependencyEntry[];
  priorities: string[];
  statuses: string[];
  exportedAtMs: number;
}

export interface CreateOp {
  uid: string;
  parentUid: string | null;
  title: string;
  requestedDate: string | null;
  startDate: string | null;
  deadline: string | null;
  actualDate: string | null;
  priority: string | null;
  status: string | null;
  color: string | null;
  isMilestone: boolean;
  budget: number | null;
  note: string | null;
}

export interface FullUpdate {
  title: string;
  requestedDate: string | null;
  deadline: string | null;
  actualDate: string | null;
  priority: string | null;
  status: string | null;
  color: string | null;
  colorSet: boolean;
  budget: number | null;
  budgetSet: boolean;
  assigneeIds: string | null;
  /** True when the item has or gains children; its rolled-up deadline/budget must be read live. */
  summary?: boolean;
}

export interface UpdateOp {
  uid: string;
  endMilestone: boolean;
  dates: { startDate: string; deadline: string } | null;
  makeMilestone: boolean;
  full: FullUpdate | null;
  rename: string | null;
  setStatus: string | null;
  note: string | null;
}

export interface LinkOp {
  predecessorUid: string;
  successorUid: string;
  type: WbsDependencyEntry["type"];
  lagDays: number;
}

export interface WbsPlan {
  creates: CreateOp[];
  updates: UpdateOp[];
  links: LinkOp[];
  localRows: ReadonlyMap<string, { id: number; rowVer: number }>;
  report: TransferReport;
}

const lower = (value: string) => value.toLowerCase();
const sameAmount = (a: number | null, b: number | null) =>
  a === b || (a !== null && b !== null && Math.abs(a - b) < 0.005);
const blankToNull = (value: string | null) =>
  value === null || value.trim() === "" ? null : value;
const MAX_DEPTH = 10_000;

function lookup(options: string[]) {
  const byLower = new Map(options.map((option) => [lower(option), option]));
  return (label: string) => byLower.get(lower(label.trim()));
}

/**
 * Works out what a merge would do to the work breakdown. Pure: it reads rows already loaded and writes
 * nothing. A value the file leaves empty says nothing, so the local one stays; a row's place in the
 * tree stays as it is here; a row changed here after the file was made, or deleted here, is left alone.
 */
export function planWbs(input: PlanInput): WbsPlan {
  const report = new ReportBuilder();
  const priorityOf = lookup(input.priorities);
  const statusOf = lookup(input.statuses);
  const localByUid = new Map(input.local.map((row) => [row.uid, row]));
  const liveLocal = new Set(input.local.filter((row) => !row.isDeleted).map((row) => row.uid));
  const titleOf = new Map(input.local.map((row) => [row.uid, row.title]));

  const seen = new Set<string>();
  const rows: WbsEntry[] = [];
  for (const entry of input.entries) {
    const row = {
      ...entry,
      uid: lower(entry.uid),
      parentUid: entry.parentUid === null ? null : lower(entry.parentUid),
    };
    if (seen.has(row.uid)) {
      report.dropped({ uid: row.uid, label: row.title });
      continue;
    }
    seen.add(row.uid);
    if (!titleOf.has(row.uid)) titleOf.set(row.uid, row.title);
    rows.push(row);
  }

  const fresh: WbsEntry[] = [];
  const matched: Array<{ file: WbsEntry; local: LocalWbs }> = [];
  for (const row of rows) {
    const local = localByUid.get(row.uid);
    if (!local) fresh.push(row);
    else if (local.isDeleted) report.keptDeleted({ uid: row.uid, label: local.title });
    else matched.push({ file: row, local });
  }

  const listed = (
    value: string | null,
    find: (label: string) => string | undefined,
    current: string | null,
  ) => {
    if (value === null || lower(value.trim()) === lower(current ?? ""))
      return { value: current, refused: false };
    const label = find(value);
    return label === undefined
      ? { value: current, refused: true }
      : { value: label, refused: false };
  };

  const createOp = (row: WbsEntry): { op: CreateOp; trimmed: boolean } => {
    const priority = listed(row.priority, priorityOf, null);
    const status = listed(row.status, statusOf, null);
    let trimmed = priority.refused || status.refused;
    let requestedDate = row.requestedDate;
    let startDate = row.startDate;
    if (row.deadline !== null && requestedDate !== null && row.deadline < requestedDate) {
      requestedDate = null;
      trimmed = true;
    }
    if (row.deadline !== null && startDate !== null && row.deadline < startDate) {
      startDate = null;
      trimmed = true;
    }
    const isMilestone = row.isMilestone && startDate !== null && startDate === row.deadline;
    if (row.isMilestone && !isMilestone) trimmed = true;
    return {
      trimmed,
      op: {
        uid: row.uid,
        parentUid: row.parentUid,
        title: row.title,
        requestedDate,
        startDate,
        deadline: row.deadline,
        actualDate: row.actualDate,
        priority: priority.value,
        status: status.value,
        color: row.color,
        isMilestone,
        budget: row.budget,
        note: blankToNull(row.note),
      },
    };
  };

  const freshUids = new Set(fresh.map((row) => row.uid));
  const childrenOf = new Map<string, WbsEntry[]>();
  const roots: WbsEntry[] = [];
  for (const row of fresh) {
    if (row.parentUid !== null && freshUids.has(row.parentUid)) {
      const list = childrenOf.get(row.parentUid) ?? [];
      list.push(row);
      childrenOf.set(row.parentUid, list);
    } else if (row.parentUid === null || liveLocal.has(row.parentUid)) {
      roots.push(row);
    }
  }
  const creates: CreateOp[] = [];
  const stack = [...roots].reverse();
  const emitted = new Set<string>();
  for (let row = stack.pop(); row; row = stack.pop()) {
    const made = createOp(row);
    emitted.add(row.uid);
    creates.push(made.op);
    report.added();
    if (made.trimmed) report.dropped({ uid: row.uid, label: row.title });
    const kids = childrenOf.get(row.uid) ?? [];
    for (let index = kids.length - 1; index >= 0; index -= 1) stack.push(kids[index] as WbsEntry);
  }
  for (const row of fresh) {
    if (!emitted.has(row.uid)) report.dropped({ uid: row.uid, label: row.title });
  }

  const gainsChildren = new Set(
    creates.flatMap((op) => (op.parentUid === null ? [] : [op.parentUid])),
  );
  const updates: UpdateOp[] = [];
  const kept = new Set<string>();
  for (const { file, local } of matched) {
    if (local.updatedAtMs > input.exportedAtMs) {
      kept.add(local.uid);
      report.keptLocal({ uid: local.uid, label: local.title });
      continue;
    }
    const { op, trimmed } = diff(file, local, local.hasChildren || gainsChildren.has(local.uid));
    if (trimmed) report.dropped({ uid: local.uid, label: local.title });
    if (op) {
      updates.push(op);
      report.updated();
    } else {
      report.unchanged();
    }
  }

  function diff(
    file: WbsEntry,
    local: LocalWbs,
    summary: boolean,
  ): { op: UpdateOp | null; trimmed: boolean } {
    const priority = listed(file.priority, priorityOf, local.priority);
    const status = listed(file.status, statusOf, local.status);
    let trimmed = priority.refused || status.refused;

    let dates: UpdateOp["dates"] = null;
    if (!summary && file.startDate !== null && file.deadline !== null) {
      if (file.startDate !== local.startDate || file.deadline !== local.deadline) {
        const ordered = file.startDate <= file.deadline;
        const afterRequest = local.requestedDate === null || file.deadline >= local.requestedDate;
        // endMilestone runs before Reschedule, so a milestone being un-milestoned may take a range.
        const keepsDay = !file.isMilestone || file.startDate === file.deadline;
        if (ordered && afterRequest && keepsDay)
          dates = { startDate: file.startDate, deadline: file.deadline };
        else trimmed = true;
      }
    }
    const endStart = dates?.startDate ?? local.startDate;
    const endDeadline = dates?.deadline ?? local.deadline;

    let endMilestone = false;
    let makeMilestone = false;
    if (file.isMilestone !== local.isMilestone) {
      if (!file.isMilestone) endMilestone = true;
      else if (!summary && endStart !== null && endStart === endDeadline) makeMilestone = true;
      else trimmed = true;
    }

    const title = file.title !== local.title.trim() ? file.title : null;
    const newStatus = status.value !== local.status ? status.value : null;
    const actualDate = file.actualDate ?? local.actualDate;
    const color = file.color ?? local.color;
    const budgetSet = !summary && file.budget !== null && !sameAmount(file.budget, local.budget);
    const needsFull =
      priority.value !== local.priority ||
      actualDate !== local.actualDate ||
      color !== local.color ||
      budgetSet;
    const note =
      file.note !== null && file.note.trim() !== "" && file.note !== local.note ? file.note : null;

    const full: FullUpdate | null = needsFull
      ? {
          title: title ?? local.title,
          requestedDate: local.requestedDate,
          deadline: endDeadline,
          actualDate,
          priority: priority.value,
          status: newStatus ?? local.status,
          color,
          colorSet: color !== local.color,
          budget: budgetSet ? file.budget : local.budget,
          budgetSet,
          assigneeIds: local.assigneeIds,
          summary,
        }
      : null;
    const op: UpdateOp = {
      uid: local.uid,
      endMilestone,
      dates,
      makeMilestone,
      full,
      rename: full ? null : title,
      setStatus: full ? null : newStatus,
      note,
    };
    const changes =
      endMilestone || makeMilestone || dates || full || op.rename || op.setStatus || note;
    return { op: changes ? op : null, trimmed };
  }

  const parentOf = new Map<string, string | null>();
  const childrenByParent = new Map<string, string[]>();
  const registerNode = (uid: string, parentUid: string | null) => {
    parentOf.set(uid, parentUid);
    if (parentUid !== null) {
      const kids = childrenByParent.get(parentUid);
      if (kids) kids.push(uid);
      else childrenByParent.set(parentUid, [uid]);
    }
  };
  for (const row of input.local) if (!row.isDeleted) registerNode(row.uid, row.parentUid);
  for (const op of creates) registerNode(op.uid, op.parentUid);
  const isAncestor = (maybe: string, of: string) => {
    let current = parentOf.get(of) ?? null;
    for (let step = 0; current !== null && step < MAX_DEPTH; step += 1) {
      if (current === maybe) return true;
      current = parentOf.get(current) ?? null;
    }
    return false;
  };

  const after = new Map<string, string[]>();
  const have = new Set<string>();
  const addEdge = (predecessor: string, successor: string) => {
    have.add(`${predecessor}|${successor}`);
    after.set(predecessor, [...(after.get(predecessor) ?? []), successor]);
  };
  for (const edge of input.localDependencies) addEdge(edge.predecessorUid, edge.successorUid);

  // Coupled WBS + dependency cycle check matching dbo.usp_KeyDeliverableDependency_Link:
  // each frontier node expands strictly UP (ancestors) and strictly DOWN (descendants),
  // never up-then-down (preserving sibling links), then follows outgoing dependency edges.
  const reaches = (from: string, target: string) => {
    const reached = new Set<string>([from]);
    let frontier: string[] = [from];
    for (let iter = 0; frontier.length > 0 && iter < MAX_DEPTH; iter += 1) {
      const lineage = new Set<string>();
      for (const id of frontier) {
        lineage.add(id);
        // Strictly UP
        let up = parentOf.get(id) ?? null;
        for (let step = 0; up !== null && !lineage.has(up) && step < MAX_DEPTH; step += 1) {
          lineage.add(up);
          up = parentOf.get(up) ?? null;
        }
        // Strictly DOWN
        const downStack = [...(childrenByParent.get(id) ?? [])];
        for (let child = downStack.pop(); child !== undefined; child = downStack.pop()) {
          if (lineage.has(child)) continue;
          lineage.add(child);
          for (const grand of childrenByParent.get(child) ?? []) downStack.push(grand);
        }
      }
      if (lineage.has(target)) return true;

      const nextFrontier: string[] = [];
      for (const id of lineage) {
        for (const succ of after.get(id) ?? []) {
          if (!reached.has(succ)) {
            reached.add(succ);
            nextFrontier.push(succ);
          }
        }
      }
      frontier = nextFrontier;
    }
    return false;
  };

  const links: LinkOp[] = [];
  for (const dependency of input.dependencies) {
    const predecessor = lower(dependency.predecessorUid);
    const successor = lower(dependency.successorUid);
    if (!parentOf.has(predecessor) || !parentOf.has(successor)) continue;
    if (have.has(`${predecessor}|${successor}`)) continue;
    const refused =
      kept.has(successor) ||
      predecessor === successor ||
      isAncestor(predecessor, successor) ||
      isAncestor(successor, predecessor) ||
      reaches(successor, predecessor);
    if (refused) {
      report.dropped({
        uid: successor,
        label: `${titleOf.get(predecessor) ?? ""} > ${titleOf.get(successor) ?? ""}`,
      });
      continue;
    }
    addEdge(predecessor, successor);
    links.push({
      predecessorUid: predecessor,
      successorUid: successor,
      type: dependency.type,
      lagDays: dependency.lagDays,
    });
  }

  const localRows = new Map(
    input.local
      .filter((row) => !row.isDeleted)
      .map((row) => [row.uid, { id: row.id, rowVer: row.rowVer }] as const),
  );
  return { creates, updates, links, localRows, report: report.build() };
}
