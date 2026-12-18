import { projectSectionGroups } from "@/components/shell/project-sections";
import {
  canInProject,
  OVERRIDABLE_MODULES,
  OVERRIDE_VERBS,
  type OverridableModule,
  type OverrideVerb,
  type PermissionOverride,
} from "@/lib/auth/rbac";
import { ACCESS_LEVELS, type AccessLevel } from "@/lib/auth/types";
import { messages } from "@/lib/messages";
import type { PermissionTemplate } from "../schemas/permission-template";

/**
 * Pure rules of the team's permissions window (ADR-0024, ADR-0099): a grid of
 * sections × view / add / edit / delete where each cell is the level's default,
 * Allow or Deny. DOM-free so Vitest covers it (ADR-0013); the window renders it.
 */

const P = messages.projects;

/** Section names as the project's section nav shows them. */
export const SECTION_LABELS: Record<OverridableModule, string> = {
  "assumptions-constraints": P.assumptionsConstraintsSection,
  boards: P.boardsSection,
  bpmn: P.bpmnSection,
  checklists: P.checklistsSection,
  "cross-links": P.permissions.crossLinksSection,
  "daily-activities": P.dailyActivitiesSection,
  decisions: P.decisionsSection,
  "financial-tax-invoices": P.financialTaxInvoicesSection,
  financials: P.financialsSection,
  governance: messages.governance.stages.section,
  "key-deliverables": P.deliverablesSection,
  keywords: P.keywordsSection,
  meetings: P.meetingsSection,
  notes: P.notesSection,
  objectives: P.objectivesSection,
  "page-notes": P.permissions.pageNotesSection,
  "parking-lot": P.parkingLotSection,
  "questions-answers": P.questionsAnswersSection,
  requirements: P.requirementsSection,
  "risks-issues": P.risksIssuesSection,
  stakeholders: P.stakeholdersSection,
  suppliers: P.suppliersSection,
  "todo-alerts": P.permissions.todoAlertsSection,
  "todo-items": P.todosSection,
  whiteboard: P.whiteboardSection,
};

/** Sections without a page of their own in the project menu, after the one they belong with. */
const LISTED_AFTER: Partial<Record<OverridableModule, readonly OverridableModule[]>> = {
  financials: ["financial-tax-invoices"],
  "todo-items": ["todo-alerts"],
  notes: ["page-notes", "cross-links"],
};

export interface PermissionGroup {
  key: string;
  label: string;
  modules: readonly OverridableModule[];
}

/** The sections in the project menu's groups and order; the charter never takes overrides. */
export const PERMISSION_GROUPS: readonly PermissionGroup[] = projectSectionGroups.map((group) => ({
  key: group.key,
  label: group.label,
  modules: [...new Set(group.sections.map((section) => section.module))]
    .filter((module) => module !== "projects")
    .flatMap((module) => [module, ...(LISTED_AFTER[module] ?? [])]),
}));

export const VERB_LABELS: Record<OverrideVerb, string> = {
  read: P.permissions.read,
  create: P.permissions.create,
  update: P.permissions.update,
  delete: P.permissions.delete,
};

/** A cell's choice: the level's default, or an override. */
export type Choice = "" | "allow" | "deny";
export type Choices = Partial<Record<`${OverridableModule}:${OverrideVerb}`, Choice>>;

export const cellKey = (module: OverridableModule, verb: OverrideVerb) =>
  `${module}:${verb}` as const;

/** Whether View (`read`) is explicitly denied on a module in the draft matrix. */
export function isReadDenied(choices: Choices, module: OverridableModule): boolean {
  return choices[cellKey(module, "read")] === "deny";
}

/**
 * Updates one cell. Denying `read` leaves the section's other choices in place: they do nothing
 * while it is denied, are not saved, and are back if it is allowed again before saving.
 */
export function withChoice(
  choices: Choices,
  module: OverridableModule,
  verb: OverrideVerb,
  value: Choice,
): Choices {
  return { ...choices, [cellKey(module, verb)]: value };
}

export function choicesFrom(overrides: readonly PermissionOverride[]): Choices {
  return Object.fromEntries(
    overrides.map((o) => [cellKey(o.module, o.verb), o.allowed ? "allow" : "deny"]),
  );
}

/** Converts a role preset template into clean matrix choices. */
export function choicesFromTemplate(template: Pick<PermissionTemplate, "overrides">): Choices {
  return choicesFrom(template.overrides);
}

/**
 * The overrides to save: only cells that differ from the level's default — an
 * "Allow" of something the level already allows is no override. When `read` is
 * denied on a section, only `{ module, verb: "read", allowed: false }` is saved
 * so write grants can never collide with denied view access.
 */
export function overridesFrom(level: AccessLevel, choices: Choices): PermissionOverride[] {
  return OVERRIDABLE_MODULES.flatMap((module): PermissionOverride[] => {
    if (isReadDenied(choices, module)) {
      return [{ module, verb: "read", allowed: false }];
    }
    return OVERRIDE_VERBS.flatMap((verb): PermissionOverride[] => {
      const choice = choices[cellKey(module, verb)];
      if (!choice) return [];
      const allowed = choice === "allow";
      return allowed === levelAllows(level, module, verb) ? [] : [{ module, verb, allowed }];
    });
  });
}

/** Keeps the external flag consistent across every team role sharing one userId. */
export function syncExternalForUser<T extends { userId: number | null; isExternal: boolean }>(
  members: readonly T[],
  userId: number,
  isExternal: boolean,
): T[] {
  return members.map((m) => (m.userId === userId ? { ...m, isExternal } : m));
}

/** What the level gives without an override. */
export function levelAllows(level: AccessLevel, module: OverridableModule, verb: OverrideVerb) {
  return canInProject(level, `${module}:${verb}`);
}

/** The level the procs enforce for someone with several titles: the highest one. */
export function highestLevel(levels: readonly AccessLevel[]): AccessLevel {
  return ACCESS_LEVELS[Math.max(0, ...levels.map((level) => ACCESS_LEVELS.indexOf(level)))]!;
}

/** What the window edits: the access level, and the choices that differ from it. */
export interface Draft {
  level: AccessLevel;
  choices: Choices;
}

export interface CellState {
  /** What the person may do now. */
  allowed: boolean;
  /** What the level gives. */
  byDefault: boolean;
  /** Set only where the person differs from their level. */
  override: Exclude<Choice, ""> | null;
  /** View is denied, so nothing else in the section counts. */
  locked: boolean;
}

export function cellState(
  { level, choices }: Draft,
  module: OverridableModule,
  verb: OverrideVerb,
): CellState {
  const byDefault = levelAllows(level, module, verb);
  if (verb !== "read" && isReadDenied(choices, module)) {
    return { allowed: false, byDefault, override: null, locked: true };
  }
  const choice = choices[cellKey(module, verb)];
  const allowed = choice ? choice === "allow" : byDefault;
  const override = allowed === byDefault ? null : allowed ? "allow" : "deny";
  return { allowed, byDefault, override, locked: false };
}

/** Allows or denies a cell; what the level already gives goes back to the default. */
export function withAllowed(
  draft: Draft,
  module: OverridableModule,
  verb: OverrideVerb,
  allowed: boolean,
): Draft {
  const byDefault = levelAllows(draft.level, module, verb);
  const choice = allowed === byDefault ? "" : allowed ? "allow" : "deny";
  return { ...draft, choices: withChoice(draft.choices, module, verb, choice) };
}

export type CellAction = "allow" | "deny" | "default";

export function withCell(
  draft: Draft,
  module: OverridableModule,
  verb: OverrideVerb,
  action: CellAction,
): Draft {
  return action === "default"
    ? { ...draft, choices: withChoice(draft.choices, module, verb, "") }
    : withAllowed(draft, module, verb, action === "allow");
}

export type SectionAction = "full" | "read" | "hide" | "reset";

/** Changes whole sections: one row's action, or a group's on its rows in view. */
export function withSections(
  draft: Draft,
  modules: readonly OverridableModule[],
  action: SectionAction,
): Draft {
  return modules.reduce((current, module) => {
    if (action === "hide") return withAllowed(current, module, "read", false);
    return OVERRIDE_VERBS.reduce(
      (next, verb) =>
        action === "reset"
          ? withCell(next, module, verb, "default")
          : withAllowed(next, module, verb, action === "full" || verb === "read"),
      current,
    );
  }, draft);
}

/** Changes one column on the rows in view. A locked cell stays as it is: it has no say now. */
export function withColumn(
  draft: Draft,
  modules: readonly OverridableModule[],
  verb: OverrideVerb,
  action: CellAction,
): Draft {
  return modules
    .filter((module) => !cellState(draft, module, verb).locked)
    .reduce((current, module) => withCell(current, module, verb, action), draft);
}

/** A preset sets its own level and replaces every cell. */
export function draftFromTemplate(
  template: Pick<PermissionTemplate, "defaultAccessLevel" | "overrides">,
): Draft {
  return { level: template.defaultAccessLevel, choices: choicesFromTemplate(template) };
}

export const draftOverrides = ({ level, choices }: Draft) => overridesFrom(level, choices);

/** The sections with something that differs from the level. */
export function changedSections(draft: Draft): ReadonlySet<OverridableModule> {
  return new Set(draftOverrides(draft).map((override) => override.module));
}

/** Whether saving would change anything: the level, or what is stored for the person. */
export function hasChanges(saved: Draft, draft: Draft): boolean {
  const stored = (d: Draft) => JSON.stringify(draftOverrides(d));
  return saved.level !== draft.level || stored(saved) !== stored(draft);
}

/**
 * The groups and rows in view. `only` is the "Overrides only" filter: the sections it lets
 * through, or null when it is off. The words match a section's name or its group's.
 */
export function groupsInView(
  search: string,
  only: ReadonlySet<OverridableModule> | null,
): PermissionGroup[] {
  const words = search.trim().toLowerCase();
  const has = (text: string) => text.toLowerCase().includes(words);
  return PERMISSION_GROUPS.map((group) => ({
    ...group,
    modules: group.modules.filter(
      (module) =>
        (has(SECTION_LABELS[module]) || has(group.label)) && (only === null || only.has(module)),
    ),
  })).filter((group) => group.modules.length > 0);
}
