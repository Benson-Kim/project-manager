import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { OVERRIDABLE_MODULES, requiredLevel } from "@/lib/auth/rbac";
import { sourceFiles } from "./import-graph";

/**
 * Guardrail (ADR-0021): the stored procedures enforce per-project access with a
 * literal @MinLevel, and the UI decides which buttons to show with
 * requiredLevel() in src/lib/auth/rbac.ts. This test reads db/procs and fails
 * when the two disagree, or when a project-scoped proc stops checking access.
 */

/** Proc folder -> permission module (rbac.ts names). */
const MODULES: Record<string, string> = {
  board: "boards",
  "bpmn-diagram": "bpmn",
  checklist: "checklists",
  "checklist-column": "checklists",
  "checklist-item": "checklists",
  "checklist-cell": "checklists",
  "cross-link": "cross-links",
  "board-column": "boards",
  "board-card": "boards",
  "board-phase": "boards",
  "board-sprint": "boards",
  "daily-activity": "daily-activities",
  decision: "decisions",
  "key-deliverable": "key-deliverables",
  "key-deliverable-dependency": "key-deliverables",
  // Management stages and the tolerances the board sets on them (migration 117).
  "project-stage": "governance",
  tolerance: "governance",
  // Quality checks, benefits and closure follow-on actions (migration 119).
  "quality-record": "governance",
  "project-benefit": "governance",
  "follow-on-action": "governance",
  // The product register: one description per product of the plan (migration 147).
  "product-description": "governance",
  // The lessons log and the cross-project lessons library (migration 120).
  lesson: "governance",
  // The governance reports a board reads, and the cover block they carry (migration 121).
  "governance-report": "governance",
  keyword: "keywords",
  objective: "objectives",
  "page-note": "page-notes",
  requirement: "requirements",
  "question-answer": "questions-answers",
  "risk-issue": "risks-issues",
  stakeholder: "stakeholders",
  responsibility: "stakeholders",
  supplier: "suppliers",
  "parking-lot-item": "parking-lot",
  note: "notes",
  "note-tab": "notes",
  "note-section": "notes",
  notebook: "notes",
  "note-page-comment": "notes",
  "assumption-constraint": "assumptions-constraints",
  "todo-item": "todo-items",
  "todo-alert": "todo-alerts",
  financial: "financials",
  "financial-line": "financials",
  "financial-document": "financials",
  "financial-transaction": "financial-tax-invoices",
  "financial-tax-profile": "financial-tax-invoices",
  "project-math": "financials",
  // Baselines freeze the work breakdown, so they are read and written under its permissions.
  "project-baseline": "key-deliverables",
  project: "projects",
  "project-assignee": "projects",
  "project-audit": "projects",
  "recycle-bin": "projects",
  search: "projects",
  // The project calendar (ADR-0091): Viewer on the project, each kind filtered by its own
  // section's read permission and visibility inside.
  "project-calendar": "projects",
  // Escalation rules shape how the project raises alerts, so only its Manager changes them.
  "escalation-rule": "projects",
  meeting: "meetings",
  // @ mentions (migration 106): written from the meeting minutes today, and
  // guarded as the text that carries them is.
  mention: "meetings",
  "meeting-agenda-item": "meetings",
  "meeting-discussion-point": "meetings",
  "meeting-action-item": "meetings",
  "meeting-minutes-section": "meetings",
  "meeting-action-followup": "meetings",
  "meeting-participant": "meetings",
  whiteboard: "whiteboard",
};

/** Proc name suffix -> permission verb. */
const VERBS: Record<string, string> = {
  GetById: "read",
  GetByIdForProject: "audit",
  List: "read",
  ListForProject: "audit",
  Restore: "restore",
  ListForLocation: "read",
  ListCalendar: "read",
  // The planner's placed to-dos (migration 082).
  ListSchedule: "read",
  ListOptions: "read",
  ListPackagingOptions: "read",
  GanttData: "read",
  // Meetings (ADR-0028): the workspace, the participant panel and the printed minutes' lists.
  GetWorkspace: "read",
  GetParticipants: "read",
  GetRoster: "read",
  GetAttendees: "read",
  GetApologies: "read",
  // Financials calculator (ADR-0029).
  GetSheet: "read",
  GetWithTabs: "read",
  // Boards (ADR-0038): the whole board in five sets, and the card sheet's assignee picker.
  GetBoard: "read",
  ListAssignees: "read",
  // What a stakeholder still holds, read before removing them (ADR-0083).
  GetUsage: "read",
  Create: "create",
  // Packaging adds board cards, with read access to each source requirement project.
  Package: "create",
  // The same for deliverables (ADR-0052), with read access to each deliverable's project.
  PackageDeliverables: "create",
  // Copying a template's documents into a financial adds rows (ADR-0030).
  CreateFromTemplate: "create",
  ImportWbs: "create",
  BuildFromDailyActivity: "create",
  BuildFromBoardCard: "create",
  BuildFromChecklist: "create",
  Update: "update",
  Reorder: "update",
  // Work breakdown (ADR-0027): placing, dating and naming an item edit it.
  Move: "update",
  Reschedule: "update",
  // Placing, moving or clearing a to-do's planner slot edits the to-do.
  Schedule: "update",
  Rename: "update",
  // Requirements (ADR-0037): taking a requirement off one deliverable is an update of it.
  Unallocate: "update",
  // Notebook tabs (ADR-0053): removing them keeps every page, so it edits the notebook.
  Ungroup: "update",
  // Boards (ADR-0038): running a sprint is editing the board's work, not administering it, so
  // both lifecycle steps are Contributor verbs — the same level as moving a card.
  Start: "update",
  Complete: "update",
  // Status picked from the WBS or Gantt menu (ADR-0036).
  SetStatus: "update",
  // Placing a budget line in a management stage, or taking it out of one, edits the line.
  SetStage: "update",
  // Turning an item into a milestone, or back into a task, edits it (ADR-0046).
  SetMilestone: "update",
  // Planning (ADR-0052): a requirement's MoSCoW chip and its criteria, estimate and owner edit it;
  // an item's note edits the item, and the plan's sticky note edits the plan.
  SetMoSCoW: "update",
  SetPlanning: "update",
  SetNote: "update",
  SetPlanNote: "update",
  // Attaching a requirement to an existing card, or taking it off, edits the card.
  LinkRequirement: "update",
  // Sequencing two items, retyping the link or taking it away all edit the plan, never the
  // deliverables themselves, so all three are an update (ADR-0046).
  Link: "update",
  Relink: "update",
  Unlink: "update",
  Dismiss: "update",
  Snooze: "update",
  // Stopping a to-do repeating edits the to-do.
  Clear: "update",
  Set: "update",
  SetDetails: "update",
  // Opting a project in to the PRINCE2 surfaces edits the project (migration 116).
  SetGovernanceMode: "update",
  // Recording the board's authorisation at a stage gate edits that stage (migration 117).
  AuthorizeGate: "update",
  // Recording the board's decision on an issue edits that issue (migration 118).
  LinkDecision: "update",
  // Approving a product edits its quality record (migration 119).
  Approve: "update",
  // The review-of-products roll-up only reads the quality register (migration 119).
  ReviewOfProducts: "read",
  // Starting a governance report writes one (migration 121).
  CreateDraft: "create",
  // Releasing a report as final, and the cover block's two tables, all edit that report.
  Finalize: "update",
  SetApprovals: "update",
  SetDistribution: "update",
  SetRevisions: "update",
  Delete: "delete",
  // Attachments (ADR-0026): reading them is reading the record; adding, renaming or removing one
  // edits it, so even RemoveFile is the owner's update (user decision 2026-10-10).
  ListFiles: "read",
  GetFile: "read",
  CanAddFile: "update",
  AddFile: "update",
  RenameFile: "update",
  RemoveFile: "update",
};

/** Procs that legitimately call no access helper, and why. */
const EXEMPT: Record<string, string> = {
  usp_TodoItem_FollowSource:
    "internal: runs inside internal.usp_Assignment_SyncRecord, in a source save that checked access",
  usp_Project_GetCreateRoom:
    "tells the actor whether they may create one more project: about themselves, names no project",
  usp_TodoItem_AssertSlot:
    "internal: runs inside the to-do create and schedule procs, after their access check",
  usp_RequirementColumn_AssertName:
    "internal: runs inside the register label and column write procs, after their access check",
  usp_DailyActivityColumn_AssertName:
    "internal: runs inside the daily activity label and column write procs, after their access check",
  usp_DailyActivityColumn_LockSpace:
    "internal: holds one space's daily activity column names inside those same write procs",
  usp_TodoItemColumn_AssertName:
    "internal: runs inside the to-do label and column write procs, after their access check",
  usp_TodoItemColumn_LockSpace:
    "internal: holds one space's to-do column names inside those same write procs",
  usp_KeywordColumn_AssertName:
    "internal: runs inside the keyword label and column write procs, after their access check",
  usp_SupplierColumn_AssertName:
    "internal: runs inside the supplier label and column write procs, after their access check",
  usp_Checklist_AssertName:
    "internal: runs inside the checklist create and rename procs, after their access check",
  usp_BpmnDiagram_AssertName:
    "internal: runs inside the diagram create and rename procs, after their access check",
  usp_Whiteboard_AssertName:
    "internal: runs inside the whiteboard create and rename procs, after their access check",
  usp_Whiteboard_LockSpace:
    "internal: holds one space's whiteboard names inside the create and rename procs, after their access check",
  usp_Whiteboard_SyncFiles:
    "internal: matches the stored pictures to the drawing inside the save, delete and restore procs, after their access check",
  usp_RequirementCanvas_AssertDetails:
    "internal: runs inside the canvas write procs, after their access check",
  usp_ProductDescription_AssertFields:
    "internal: runs inside the product description create and update procs, after their access check",
  usp_Todo_FollowBoardCards:
    "internal: runs inside usp_Board_SetProject and usp_BoardCard_Delete, after their access check",
  usp_RequirementLinkRule_List: "app-wide settings, not project data; any active user reads them",
  usp_RequirementLinkRule_Set: "app-wide settings, not project data; checks the Admin role itself",
  usp_Project_Create: "any user may create a project; the creator becomes its Manager",
  usp_Project_List: "filters to Admin-or-assigned projects instead of asserting one",
  usp_Project_ListOptions: "filters to Admin-or-assigned projects instead of asserting one",
  usp_Project_Search: "filters to Admin-or-assigned projects instead of asserting one",
  usp_Search_Global:
    "filters every branch to active projects the actor can read via ufn_AccessLevel_Resolve (plus shared projectless keywords) and p.IsDeleted = 0; enforced by search-sql-guardrails.test.ts",
  usp_Search_Browse:
    "filters every branch to active projects the actor can read via ufn_AccessLevel_Resolve (plus shared projectless keywords) and p.IsDeleted = 0, the same predicates as usp_Search_Global; enforced by search-sql-guardrails.test.ts",
  usp_CrossLink_ListForLocation:
    "filters every row across both live endpoints via ufn_CrossLink_ResolveEndpoint (including p.IsDeleted = 0) and silently omits unreadable pairs; enforced by cross-link-sql-guardrails.test.ts",
  usp_Todo_GetDueAlerts:
    "returns the actor's alerts and own to-dos, filtered by the to-do rule (ufn_TodoItem_AccessLevel)",
  usp_Todo_GetUpcomingAlerts: "returns only the actor's own to-dos (CreatedBy)",
  usp_Mention_ListForMe:
    "returns only the actor's own mentions, filtered to projects they can read via ufn_AccessLevel_Resolve; enforced by mention-sql-guardrails.test.ts",
  usp_Lesson_ListPortfolio:
    "the cross-project lessons library: it takes no project, and returns only lessons of projects the actor can read via ufn_AccessLevel_Resolve",
  usp_GovernanceReport_ListPortfolio:
    "the global reports hub: it takes no project, and returns only the actor's own documents in projects they can read via ufn_AccessLevel_Resolve",
  usp_ProjectStage_ListPortfolio:
    "the global reports hub's stage health tab: it takes no project, and returns only projects the actor can read via ufn_AccessLevel_Resolve",
  usp_KeyDeliverable_AssertPlacement:
    "checks a parent inside the write procs' transaction, after their own access check",
  usp_Financial_AssertLabelList: "checks a JSON list of labels; no data access",
  usp_FinancialDocument_AssertSuggestions: "checks a JSON list of suggestion rules; no data access",
  usp_FinancialLine_SetAmounts:
    "replaces a line's amounts inside the line write procs' transaction, after their own access check",
  usp_KeyDeliverable_RollUp:
    "recomputes parent dates inside the write procs' transaction, after their own access check",
  usp_KeyDeliverable_CascadeDependencies:
    "pushes dependent items inside the write procs' transaction, after their own access check",
  usp_Project_ReplaceObjectiveAlignment:
    "replaces a project's strategic objectives inside the project write procs' transaction, after their own access check; it refuses to run outside one",
  usp_Requirement_AssertNoLinkLoop:
    "Internal: runs inside a requirement write proc, after that proc's own access check.",
  usp_Requirement_ReplaceTraces:
    "replaces links inside the requirement write procs' transaction, after their own access check",
  usp_Requirement_ReplaceAllocations:
    "replaces allocations inside the requirement write procs' transaction, after their own access check",
  usp_Decision_ReplaceImpactedAreas:
    "replaces the areas a decision affects inside the decision write procs' transaction, after their own access check; it refuses to run outside one",
  usp_Decision_ReplaceStakeholders:
    "replaces the people consulted inside the decision write procs' transaction, after their own access check; it refuses to run outside one",
  usp_Board_AssertRoom:
    "checks a column's work-in-progress limit inside the card write procs' transaction, after their own access check; it refuses to run outside one",
  usp_BoardCard_AssertAssignee:
    "checks an assignee against the board's project inside the card write procs' transaction, after their own access check; it refuses to run outside one",
  usp_Project_PortfolioSummary:
    "filters active projects via ufn_AccessLevel_Resolve + per-module ufn_Permission_CanRead + ufn_Visibility_CanSee",
  usp_Requirement_AssertPlanning:
    "checks the planning fields inside the requirement write procs' transaction, after their own access check; it refuses to run outside one",
  // Purchase orders and logged time (migration 132).
  usp_FinancialTransaction_AssertLinks:
    "checks a transaction's kind, purchase order and supplier inside the transaction write procs' transaction, after their own access check; it refuses to run outside one",
  usp_DailyActivity_AssertTimeLinks:
    "checks logged hours, rate and what they are logged against inside the activity write procs' transaction, after their own access check; it refuses to run outside one",
  // Project templates (migration 138): the gates every way of making a project shares.
  usp_Project_AssertCreateRoom:
    "the create limit inside usp_Project_Create and usp_Project_Clone's transaction; any user may create a project, and it refuses to run outside one",
  usp_Project_AddCreator:
    "makes the creator the new project's Manager inside usp_Project_Create and usp_Project_Clone's transaction; it refuses to run outside one",
  usp_Project_CloneColumns:
    "copies register columns inside usp_Project_Clone's transaction, after its access check, skipping a register the actor cannot read; it refuses to run outside one",
};

/**
 * Procs that cross two scopes and so ask two different questions, with a
 * different level and permission on each. The one-level rule below cannot read
 * them, so each entry lists every call the proc must make, in order, and the
 * last block in this file asserts that set exactly — a call added, dropped or
 * re-levelled fails there rather than quietly widening what the proc accepts.
 * This registry is the stricter replacement for the generic rule, not an escape
 * from it: a proc listed here is checked against this table and against
 * requiredLevel(), which is more than the generic blocks ask of anything else.
 */
const CROSS_SCOPE: Record<
  string,
  { entity: string; level: string; permission: `${string}:${string}` }[]
> = {
  usp_BoardCard_Package: [
    { entity: "Board", level: "Contributor", permission: "boards:create" },
    { entity: "Project", level: "Viewer", permission: "requirements:read" },
  ],
  usp_BoardCard_PackageDeliverables: [
    { entity: "Board", level: "Contributor", permission: "boards:create" },
    { entity: "Project", level: "Viewer", permission: "key-deliverables:read" },
  ],
  usp_ChecklistItem_AddToCalendar: [
    { entity: "Project", level: "Contributor", permission: "checklists:update" },
    { entity: "Project", level: "Contributor", permission: "todo-items:create" },
  ],
  usp_Board_CreateFromChecklist: [
    { entity: "Project", level: "Contributor", permission: "boards:create" },
    { entity: "Project", level: "Viewer", permission: "checklists:read" },
  ],
  usp_MeetingDiscussionPoint_LogDecision: [
    { entity: "Project", level: "Contributor", permission: "meetings:update" },
    { entity: "Project", level: "Contributor", permission: "decisions:create" },
  ],
  usp_MeetingDiscussionPoint_LogAssumption: [
    { entity: "Project", level: "Contributor", permission: "meetings:update" },
    { entity: "Project", level: "Contributor", permission: "assumptions-constraints:create" },
  ],
  usp_MeetingActionItem_SetLogLinks: [
    { entity: "Project", level: "Contributor", permission: "meetings:update" },
    { entity: "Project", level: "Contributor", permission: "decisions:create" },
    { entity: "Project", level: "Contributor", permission: "decisions:update" },
    { entity: "Project", level: "Contributor", permission: "assumptions-constraints:create" },
    { entity: "Project", level: "Contributor", permission: "assumptions-constraints:update" },
    { entity: "Project", level: "Contributor", permission: "risks-issues:create" },
    { entity: "Project", level: "Contributor", permission: "risks-issues:update" },
    { entity: "Project", level: "Contributor", permission: "questions-answers:create" },
    { entity: "Project", level: "Contributor", permission: "questions-answers:update" },
    { entity: "Project", level: "Contributor", permission: "parking-lot:create" },
    { entity: "Project", level: "Contributor", permission: "parking-lot:update" },
  ],
  usp_MeetingActionItem_SetWbsLinks: [
    { entity: "Project", level: "Contributor", permission: "meetings:update" },
    { entity: "Project", level: "Viewer", permission: "key-deliverables:read" },
  ],
  usp_KeyDeliverable_ListMeetingActions: [
    { entity: "Project", level: "Viewer", permission: "key-deliverables:read" },
    { entity: "Project", level: "Viewer", permission: "meetings:read" },
  ],
  usp_BoardCard_LinkRequirement: [
    { entity: "Board", level: "Contributor", permission: "boards:update" },
    { entity: "Project", level: "Viewer", permission: "requirements:read" },
  ],
  usp_Board_SetProject: [
    // Taking a board out of a project removes it from everyone who reached it there.
    { entity: "Board", level: "Manager", permission: "boards:delete" },
    // Landing it in one is creating a board there, so it asks what usp_Board_Create asks.
    { entity: "Project", level: "Contributor", permission: "boards:create" },
  ],
  usp_DailyActivity_SetProject: [
    // Leaving a project (or unlinking to the shared space) removes project-scoped attachments from that scope.
    { entity: "DailyActivity", level: "Manager", permission: "daily-activities:delete" },
    // Landing in the destination project asks what usp_DailyActivity_Create asks.
    { entity: "Project", level: "Contributor", permission: "daily-activities:create" },
  ],
  usp_DailyActivity_Update: [
    // Same-project edits require Contributor + update.
    { entity: "Project", level: "Contributor", permission: "daily-activities:update" },
    // Moving between projects or to the shared space requires Manager + delete on source and Contributor + create on destination.
    { entity: "Project", level: "Manager", permission: "daily-activities:delete" },
    { entity: "Project", level: "Contributor", permission: "daily-activities:create" },
  ],
  usp_ResponsibilityAssignment_Set: [
    { entity: "Project", level: "Manager", permission: "stakeholders:update" },
    // Setting or clearing the assignee role changes the WBS item's assignees.
    { entity: "Project", level: "Manager", permission: "key-deliverables:update" },
  ],
  usp_CrossLink_GetById: [
    { entity: "CrossLink", level: "Viewer", permission: "cross-links:read" },
    { entity: "CrossLink", level: "Viewer", permission: "cross-links:read" },
  ],
  usp_CrossLink_Create: [
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:create" },
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:create" },
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:create" },
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:create" },
  ],
  usp_CrossLink_Update: [
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:update" },
    { entity: "CrossLink", level: "Contributor", permission: "cross-links:update" },
  ],
  usp_CrossLink_Delete: [
    { entity: "CrossLink", level: "Viewer", permission: "cross-links:read" },
    { entity: "CrossLink", level: "Viewer", permission: "cross-links:read" },
  ],
};

/**
 * Deletes that only the row's creator can make, so reading the live ends is enough and a row whose
 * record is gone can still be removed. Each names the access helper it must call.
 */
const CREATOR_DELETE: Record<string, string> = {
  usp_PageNote_Delete: "PageNote",
};

/**
 * Deletes the row's maker may make with a lower level than anyone else. Each lists every level it
 * asks, the maker's first, and the SQL function that says who the maker is.
 */
const MAKER_DELETE: Record<string, { levels: string[]; makerRule: string }> = {
  usp_Whiteboard_Delete: {
    levels: ["Contributor", "Manager"],
    makerRule: "dbo.ufn_Whiteboard_MakerMayDelete(@RowProjectId, @CreatedBy, @ActorUserId)",
  },
};

/** The procs whose second check is in another module (a card's source, a WBS item's assignees). */
const SECOND_CHECK_MODULE: Record<string, string | readonly string[]> = {
  usp_MeetingActionItem_SetLogLinks: [
    "decisions",
    "assumptions-constraints",
    "risks-issues",
    "questions-answers",
    "parking-lot",
  ],
  usp_BoardCard_Package: "requirements",
  usp_MeetingActionItem_SetWbsLinks: "key-deliverables",
  usp_KeyDeliverable_ListMeetingActions: "meetings",
  usp_ChecklistItem_AddToCalendar: "todo-items",
  usp_BoardCard_LinkRequirement: "requirements",
  usp_BoardCard_PackageDeliverables: "key-deliverables",
  usp_Board_CreateFromChecklist: "checklists",
  usp_MeetingDiscussionPoint_LogDecision: "decisions",
  usp_MeetingDiscussionPoint_LogAssumption: "assumptions-constraints",
  usp_ResponsibilityAssignment_Set: "key-deliverables",
};

/** The access helpers themselves (they take @MinLevel as a parameter). */
const HELPER = /_(AssertAccess|ResolveAccess|GetAccess)$/;

const ASSERT_CALL = /EXEC\s+dbo\.(usp_(\w+?)_AssertAccess)\b[\s\S]*?@MinLevel\s*=\s*N'(\w+)'/g;

interface Proc {
  folder: string;
  name: string;
  source: string;
}

const procs: Proc[] = Object.keys(MODULES).flatMap((folder) =>
  readdirSync(join("db", "procs", folder))
    // Procs only: inline functions (ufn_*) hold the access rule itself (ADR-0023) and are
    // called by the helpers and list procs checked here.
    .filter((f) => f.startsWith("usp_") && f.endsWith(".sql"))
    .map((f) => ({
      folder,
      name: basename(f, ".sql"),
      source: readFileSync(join("db", "procs", folder, f), "utf8"),
    }))
    .filter((p) => !HELPER.test(p.name)),
);

/** The entity a folder's own helper checks, e.g. "todo-item" -> "TodoItem". */
const entityOf = (folder: string) =>
  folder.replace(/(^|-)(\w)/g, (_, __, c: string) => c.toUpperCase());

/** Writes a level below the register's own: each entry is the one check the proc must make. */
const BELOW_REGISTER: Record<string, { entity: string; level: string; permission: string }> = {
  // Only offered to those who may then pick, so nobody is shown a choice that is refused.
  usp_Stakeholder_ListTeamCandidates: {
    entity: "Project",
    level: "Contributor",
    permission: "stakeholders:read",
  },
  // A Contributor picking a team member for a record: adds that member and nobody else.
  usp_Stakeholder_EnsureForMember: {
    entity: "Project",
    level: "Contributor",
    permission: "stakeholders:read",
  },
};

/**
 * Procs whose name does not say their permission. A link belongs to its requirement, so adding
 * or removing one edits that requirement, as saving its links through usp_Requirement_Update does.
 */
const VERB_BY_PROC: Record<string, string> = {
  usp_Stakeholder_GetTeamCandidate: "create",
  // A note joins or leaves a shelf: the note itself is changed, nothing is made or removed.
  usp_Note_MoveToNotebook: "update",
  // Raising a comment on a page, or replying to one, changes the page it hangs on.
  usp_NotePageComment_Create: "update",
  usp_NotePageCommentReply_Create: "update",
  usp_MeetingActionItem_SetLogLinks: "update",
  usp_MeetingMinutesSection_Save: "update",
  usp_MeetingActionItem_SetWbsLinks: "update",
  usp_KeyDeliverable_ListMeetingActions: "read",
  usp_KeyDeliverable_ListForTransfer: "read",
  usp_Requirement_ListForTransfer: "read",
  usp_ProjectStage_ListForTransfer: "read",
  usp_Tolerance_ListForTransfer: "read",
  usp_QualityRecord_ListForTransfer: "read",
  usp_ProjectBenefit_ListForTransfer: "read",
  usp_FollowOnAction_ListForTransfer: "read",
  usp_Lesson_ListForTransfer: "read",
  usp_GovernanceReport_ListForTransfer: "read",
  usp_ProductDescription_ListForTransfer: "read",
  // The product register's tiles read the register.
  usp_ProductDescription_Summary: "read",
  usp_Financial_ExportProject: "read",
  usp_ResponsibilityAssignment_SetBatch: "update",
  usp_RequirementLink_Create: "update",
  usp_RequirementLink_Delete: "update",
  usp_Requirement_DeleteImpact: "delete",
  usp_RequirementCanvas_Items: "read",
  usp_RequirementCanvas_Links: "read",
  usp_RequirementCanvas_SetLanes: "update",
  usp_RequirementCanvasLink_SetStyle: "update",
  usp_RequirementCanvasNode_Add: "update",
  usp_RequirementCanvasNode_Remove: "update",
  usp_Requirement_Allocate: "update",
  // The matrix reads a project's register; placing a stakeholder is a restricted update of its row.
  usp_Stakeholder_Matrix: "read",
  usp_Stakeholder_Place: "update",
  // A matrix belongs to the stakeholder register; adding or removing a column edits that matrix.
  usp_ResponsibilityMember_Add: "update",
  usp_ResponsibilityMember_Remove: "update",
  // Changing what an added register column holds edits the register's columns (ADR-0067).
  usp_RequirementColumn_SetKind: "update",
  usp_DailyActivityColumn_SetKind: "update",
  usp_TodoItemColumn_SetKind: "update",
  usp_KeywordColumn_SetKind: "update",
  usp_SupplierColumn_SetKind: "update",
  // Project Math inputs (one row per project, under financials).
  usp_ProjectMathState_Get: "read",
  usp_ProjectMathState_Save: "update",
  usp_RecycleBin_List: "restore",
  // Choosing Standard or PRINCE2 governance reshapes the project, so only its Manager does it.
  usp_Project_SetGovernanceMode: "manage",
  // Viewer on the charter; each metric block is gated by ufn_Permission_CanRead inside.
  usp_Project_HealthSummary: "read",
  usp_Project_HealthCauses: "read",
  usp_Project_SectionMarkers: "read",
  // Capturing a baseline makes a new snapshot of the plan.
  usp_ProjectBaseline_Capture: "create",
  // Budget control (migration 132): syncing rewrites linked lines' amounts; the reconciliation
  // and earned value read the financials; copying a figure into the charter edits the charter.
  usp_FinancialLine_SyncFromWbs: "update",
  usp_Financial_GetReconciliation: "read",
  usp_Financial_GetEvmSnapshot: "read",
  usp_Project_SetCharterEstimate: "update",
  // Turning an escalation on or off, or changing its threshold, edits the project's settings.
  usp_EscalationRule_Upsert: "update",
  // Marking a project as a template is a charter setting, so only its Manager does it.
  usp_Project_SetTemplate: "manage",
  // Cloning reads the source project; the new project is made through the create gate.
  usp_Project_Clone: "read",
  // Flow metrics read the board.
  usp_Board_GetMetrics: "read",
  // A meeting's print layout is part of its minutes.
  usp_Meeting_SetPrintLayout: "update",
  // Noting that the reader downloaded a to-do to their own calendar changes only their own row,
  // never the to-do: anyone who can read it may add it (ADR-0086 step 1).
  usp_TodoItem_RecordCalendarAdd: "read",
};

const verbOf = (name: string) => {
  const suffix = Object.keys(VERBS).find((s) => name.endsWith(`_${s}`));
  return VERB_BY_PROC[name] ?? (suffix && VERBS[suffix]);
};

/**
 * The levels a proc demands for its own operation. In a write, a Viewer check
 * through another entity's helper only confirms the actor may read a linked
 * record (e.g. a to-do's daily activity), so it is not the operation's level.
 */
function operationLevels(proc: Proc): string[] {
  const isWrite = verbOf(proc.name) !== "read";
  return [...proc.source.matchAll(ASSERT_CALL)]
    .filter(([, , entity, level]) => {
      const linkedRead =
        isWrite && level === "Viewer" && entity !== "Project" && entity !== entityOf(proc.folder);
      return !linkedRead;
    })
    .map(([, , , level]) => level);
}

describe("stored procedure access levels match rbac.ts (ADR-0021)", () => {
  it("finds the project-scoped procs", () => {
    expect(procs.length).toBeGreaterThan(50);
  });

  it.each(procs.map((p) => [p.name, p] as const))(
    "%s checks access or is exempt for a stated reason",
    (name, proc) => {
      if (name in EXEMPT) {
        expect(proc.source).not.toMatch(ASSERT_CALL);
        return;
      }
      expect(operationLevels(proc), `${name} must call an AssertAccess helper`).not.toHaveLength(0);
    },
  );

  it.each(
    procs
      .filter(
        (p) =>
          !(p.name in EXEMPT) &&
          !(p.name in CROSS_SCOPE) &&
          !(p.name in CREATOR_DELETE) &&
          !(p.name in MAKER_DELETE) &&
          !(p.name in BELOW_REGISTER),
      )
      .map((p) => [p.name, p] as const),
  )("%s demands the level requiredLevel() gives the UI", (name, proc) => {
    const verb = verbOf(name);
    expect(verb, `${name}: map its verb in VERBS`).toBeDefined();
    const expected = requiredLevel(`${MODULES[proc.folder]}:${verb}`);
    for (const level of operationLevels(proc)) expect(level, name).toBe(expected);
  });
});

/** A whole access-helper call, up to its semicolon. */
const WHOLE_CALL = /EXEC\s+dbo\.usp_\w+?_AssertAccess\b[^;]*;/g;
const writeChecks = (proc: Proc) =>
  [...proc.source.matchAll(WHOLE_CALL)]
    .map(([call]) => call)
    .filter((call) => /@MinLevel\s*=\s*N'(Contributor|Manager)'/.test(call));
const readChecks = (proc: Proc) =>
  [...proc.source.matchAll(WHOLE_CALL)]
    .map(([call]) => call)
    .filter((call) => /@MinLevel\s*=\s*N'Viewer'/.test(call));

describe("read checks name their permission for per-person read denials", () => {
  const reads = procs.filter(
    (p) =>
      !(p.name in EXEMPT) &&
      !(p.name in CROSS_SCOPE) &&
      !(p.name in CREATOR_DELETE) &&
      !(p.name in BELOW_REGISTER) &&
      verbOf(p.name) === "read",
  );

  it.each(
    reads
      .filter((p) => (OVERRIDABLE_MODULES as readonly string[]).includes(MODULES[p.folder]!))
      .map((p) => [p.name, p] as const),
  )("%s passes exactly <module>:read on every Viewer read check", (name, proc) => {
    const permission = `${MODULES[proc.folder]}:read`;
    const checks = readChecks(proc);
    expect(checks, name).not.toHaveLength(0);
    for (const call of checks) expect(call, name).toContain(`@Permission = N'${permission}'`);
  });

  it.each(
    reads
      .filter((p) => !(OVERRIDABLE_MODULES as readonly string[]).includes(MODULES[p.folder]!))
      .map((p) => [p.name, p] as const),
  )("%s (charter / team) never lets an override decide", (name, proc) => {
    for (const call of readChecks(proc)) expect(call, name).not.toContain("@Permission");
  });
});

describe("write checks name their permission for per-person overrides (ADR-0024)", () => {
  const writes = procs.filter(
    (p) =>
      !(p.name in EXEMPT) &&
      !(p.name in CROSS_SCOPE) &&
      !(p.name in CREATOR_DELETE) &&
      !(p.name in BELOW_REGISTER) &&
      verbOf(p.name) !== "read",
  );

  it.each(
    writes
      .filter((p) => (OVERRIDABLE_MODULES as readonly string[]).includes(MODULES[p.folder]!))
      .map((p) => [p.name, p] as const),
  )("%s passes exactly its own permission on every write-level check", (name, proc) => {
    const permission = `${MODULES[proc.folder]}:${verbOf(name)}`;
    const checks = writeChecks(proc);
    expect(checks, name).not.toHaveLength(0);
    for (const call of checks) expect(call, name).toContain(`@Permission = N'${permission}'`);
  });

  it.each(
    writes
      .filter((p) => !(OVERRIDABLE_MODULES as readonly string[]).includes(MODULES[p.folder]!))
      .map((p) => [p.name, p] as const),
  )("%s (charter / team) never lets an override decide", (name, proc) => {
    for (const call of writeChecks(proc)) expect(call, name).not.toContain("@Permission");
  });

  it("the override set proc accepts exactly the overridable sections", () => {
    const setProc = readFileSync(
      join("db", "procs", "project-permission", "usp_ProjectPermission_Set.sql"),
      "utf8",
    );
    const listed = setProc.match(/\[Module\] NOT IN \(([^)]*)\)/)?.[1] ?? "";
    const modules = [...listed.matchAll(/N'([a-z-]+)'/g)].map((m) => m[1]);
    expect(modules.sort()).toEqual([...OVERRIDABLE_MODULES].sort());
  });
});

describe("a cross-scope proc asks every scope it crosses (ADR-0038 decision 23)", () => {
  it.each(Object.entries(CROSS_SCOPE))("%s makes exactly its registered checks", (name, wanted) => {
    const proc = procs.find((p) => p.name === name);
    expect(proc, `${name}: no such proc under db/procs`).toBeDefined();

    const calls = [...proc!.source.matchAll(WHOLE_CALL)].map(([call]) => call);
    expect(calls, `${name}: one call per registered scope, in order`).toHaveLength(wanted.length);

    wanted.forEach((want, i) => {
      const call = calls[i]!;
      expect(call, `${name} call ${i + 1}`).toContain(`dbo.usp_${want.entity}_AssertAccess`);
      expect(call, `${name} call ${i + 1}`).toContain(`@MinLevel = N'${want.level}'`);
      expect(call, `${name} call ${i + 1}`).toContain(`@Permission = N'${want.permission}'`);
      // The level the UI computes for that permission, so proc and cog cannot drift apart.
      expect(requiredLevel(want.permission), `${name}: ${want.permission}`).toBe(want.level);
      const scope = want.permission.split(":")[0];
      if (i > 0 && name in SECOND_CHECK_MODULE)
        expect([SECOND_CHECK_MODULE[name]!].flat(), `${name}: ${want.permission}`).toContain(scope);
      else expect(scope, `${name}: ${want.permission}`).toBe(MODULES[proc!.folder]);
    });
  });

  it.each(Object.entries(CREATOR_DELETE))(
    "%s lets the creator delete their own at Viewer level, orphans included",
    (name, entity) => {
      const source = procs.find((p) => p.name === name)?.source ?? "";
      const calls = [...source.matchAll(WHOLE_CALL)].map(([call]) => call);
      expect(calls, name).toHaveLength(1);
      for (const fragment of [
        `dbo.usp_${entity}_AssertAccess`,
        "@MinLevel = N'Viewer'",
        "@CreatedBy = @CreatedBy",
        "@AllowOrphan = 1",
      ])
        expect(calls[0], name).toContain(fragment);
    },
  );

  it.each(Object.entries(MAKER_DELETE))(
    "%s lowers the level for the row's maker only",
    (name, { levels, makerRule }) => {
      const proc = procs.find((p) => p.name === name)!;
      expect(operationLevels(proc), name).toEqual(levels);
      expect(levels.at(-1), name).toBe(requiredLevel(`${MODULES[proc.folder]}:${verbOf(name)}`));
      expect(proc.source, name).toContain(makerRule);
      expect(proc.source, name).toMatch(/@CreatedBy = CreatedBy\b/);
    },
  );

  it.each(Object.entries(BELOW_REGISTER))("%s makes exactly its one check", (name, want) => {
    const source = procs.find((p) => p.name === name)?.source ?? "";
    const calls = [...source.matchAll(WHOLE_CALL)].map(([call]) => call);
    expect(calls, name).toHaveLength(1);
    for (const fragment of [
      `dbo.usp_${want.entity}_AssertAccess`,
      `@MinLevel = N'${want.level}'`,
      `@Permission = N'${want.permission}'`,
    ])
      expect(calls[0], name).toContain(fragment);
  });

  it("registers every proc whose checks disagree with each other", () => {
    // The generic rule reads one level per proc. Any proc that asks two different levels must be
    // registered above, or it would pass that rule by accident on whichever call it reads first.
    // A proc may also be registered for a second module at the same level.
    const disagreeing = procs
      .filter((p) => !(p.name in EXEMPT))
      .filter((p) => new Set(operationLevels(p)).size > 1)
      .map((p) => p.name);
    expect([...Object.keys(CROSS_SCOPE), ...Object.keys(MAKER_DELETE)]).toEqual(
      expect.arrayContaining(disagreeing),
    );
  });
});

/**
 * Folder coverage. Everything above iterates `Object.keys(MODULES)`, so a folder in
 * no map is not passing the access checks — it is never read by them at all. That is
 * how app.RiskIssue's five procs reached ADR-0050 from module #3 having never checked
 * access, with every guardrail green. 14 of 48 folders were unclassified when this was
 * written; these two maps account for them.
 */

/** Folders with no project scope of their own, and the reason each needs no check. */
const UNSCOPED: Record<string, string> = {
  "access-level": "the access helpers themselves — they resolve the rule every other proc calls",
  "alert-subscription": "per-user push endpoints, keyed by the authenticated actor",
  assignment:
    "the actor's own work across projects, each row passing ufn_AccessLevel_Resolve, the section's read permission and ufn_Visibility_CanSee; the index writers are internal and run inside the register writers after their checks",
  "calendar-connection":
    "each person's own connected calendar accounts and the event links under them, keyed by the actor's user id; the background list returns ids only and each sync then runs as that user",
  "calendar-sync":
    "each person's own calendar link, keyed by the session's user id; Resolve is keyed by the token's hash and only names whose calendar it opens (ADR-0086)",
  audit:
    "the append-only audit writer for app-layer events, and the audit log reads, Admin only in the procs",
  "file-attachment": "owner-scoped (ADR-0026): its own helper asserts the owner's access",
  "financial-template": "global templates, not any project's rows",
  licence:
    "per-install licence state keyed by machine hash, read by the licence gate outside any user session",
  "login-attempt": "pre-authentication lockout counters keyed by IP; there is no actor yet",
  "lookup-list":
    "global dropdown lists; usp_LookupList_Set lets Admins and Managers of a live project through in-proc (ufn_LookupList_CanEdit)",
  "non-working-day":
    "each person's own vacation and days off, keyed by the authenticated actor; the statutory holidays are app-wide and Admin-only in-proc; someone's time off is gated by ufn_Person_CanSetTimeOff (an Admin, or a Manager of a project they are on, ADR-0089); the team view says only who is away (ADR-0090)",
  "permission-template":
    "global role permission presets readable by active users to configure project teams",
  person:
    "the app-wide people directory (ADR-0083, ADR-0089): reads masked per actor, project membership resolved through ufn_AccessLevel_Resolve; writes Admin, project Manager or whoever added a person with no account, an account's person only through Users",
  "project-permission": "per-person overrides; it asserts the project itself",
  resource:
    "workload across the actor's readable projects; a named project asserts Viewer, and work on any other project is only summed and counted in one unnamed row",
  "governance-settings":
    "the one row of workspace governance settings and the PRINCE2 dropdown presets, which belong to no project: usp_GovernanceSettings_Get serves any signed-in account, and usp_GovernanceSettings_Update and usp_Governance_ApplyPrince2Presets check the Admin role themselves, as the dropdown lists and the link rules do",
  role: "the reference list of roles, holding no project's rows",
  "search-document":
    "the search index (ADR-0091): its writers are internal and run inside the register writers after their checks, refusing to run outside a transaction; its access rule (ufn_SearchDocument_CanSee) is applied by the search procs",
  "project-calendar-feed":
    "the actor's own calendar links: list and revoke are keyed by the actor, create asserts Viewer on the project itself, and resolve re-checks the link's user's access on every fetch",
  escalation:
    "the system evaluation run, with no actor; each recipient must pass ufn_AccessLevel_Resolve, the section's read permission and ufn_Visibility_CanSee before an alert is raised",
  "escalation-alert":
    "the actor's own alerts, each re-checked through ufn_AccessLevel_Resolve and the project's live state; dismissing someone else's is refused",
  user: "identity; Admin only at the action gate and in the procs (user-sql-guardrails), not per project",
  "view-preference": "per-user UI preference, keyed by the session's own user id",
  "user-preference": "the user's own settings, keyed by the session's own user id",
  "project-field-label":
    "the installation's names for the four built-in project fields, no project's rows: any signed-in account reads them, and usp_ProjectFieldLabel_Save checks dbo.ufn_LookupList_CanEdit, as the dropdown lists do",
  "minutes-print-template":
    "minutes print layouts (ADR-0092): personal ones keyed by their owner, shared ones listed through ufn_AccessLevel_Resolve and ufn_Permission_CanRead(meetings), written by their owner or a Manager of their project via usp_Project_AssertAccess",
  "edit-session":
    "who has a record open (ADR-0092): the heartbeat asserts read on the record's project as its GetById does, and release removes only the actor's own row",
  "note-page-template":
    "page templates (ADR-0093): personal ones keyed by their owner, shared ones listed through ufn_AccessLevel_Resolve and ufn_Permission_CanRead(notes), written by their owner or a Manager of their project via usp_Project_AssertAccess; hidden starters keyed by the actor",
};

/**
 * Module #3 unguarded scaffold folders were retired in migration 100 and deleted from
 * db/procs so app_executor cannot execute procedures lacking ADR-0021 authorization checks.
 */
const RETIRED_SCAFFOLD_PROCS: Record<string, string[]> = {
  "existing-system-interface": [
    "usp_ExistingSystemInterface_Create",
    "usp_ExistingSystemInterface_Update",
    "usp_ExistingSystemInterface_Delete",
    "usp_ExistingSystemInterface_GetById",
    "usp_ExistingSystemInterface_List",
  ],
  "it-resource-category": [
    "usp_ItResourceCategory_Create",
    "usp_ItResourceCategory_Update",
    "usp_ItResourceCategory_Delete",
    "usp_ItResourceCategory_GetById",
    "usp_ItResourceCategory_List",
  ],
  "it-resource-item": [
    "usp_ItResourceItem_Create",
    "usp_ItResourceItem_Update",
    "usp_ItResourceItem_Delete",
    "usp_ItResourceItem_GetById",
    "usp_ItResourceItem_List",
  ],
};

const procFolders = readdirSync(join("db", "procs")).filter((f) =>
  statSync(join("db", "procs", f)).isDirectory(),
);

describe("every db/procs folder is classified", () => {
  it.each(procFolders)("%s is in exactly one of MODULES or UNSCOPED", (folder) => {
    const maps = [folder in MODULES, folder in UNSCOPED];
    expect(
      maps.filter(Boolean).length,
      `db/procs/${folder} is in no map, so none of the access checks above ever reads it`,
    ).toBe(1);
  });

  it.each(Object.keys(UNSCOPED))(
    "%s still exists, so a classification cannot outlive its folder",
    (folder) => {
      expect(procFolders).toContain(folder);
    },
  );
});

describe("the retired unprotected scaffold stays removed (migration 100)", () => {
  const texts = sourceFiles.map((file) => readFileSync(file, "utf8"));
  const migration = readFileSync(
    join("db", "migrations", "100_internal_schema_and_hardening.sql"),
    "utf8",
  );

  it.each(Object.entries(RETIRED_SCAFFOLD_PROCS))(
    "%s is absent from db/procs, dropped in migration 100, and unreferenced in src/",
    (folder, names) => {
      expect(procFolders).not.toContain(folder);
      for (const name of names) {
        expect(migration).toContain(`DROP PROCEDURE IF EXISTS dbo.${name};`);
        expect(texts.some((text) => text.includes(name))).toBe(false);
      }
    },
  );
});
