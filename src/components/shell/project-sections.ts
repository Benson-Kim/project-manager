import { OVERRIDABLE_MODULES, type OverridableModule } from "@/lib/auth/rbac";
import type { Permission } from "@/lib/auth/types";
import { financials as financialsMessages } from "@/lib/messages/financials";
import { governance as governanceMessages } from "@/lib/messages/governance";
import {
  projects as projectsMessages,
  stakeholders as stakeholdersMessages,
} from "@/lib/messages/projects";
import { projectOverviewHref } from "@/lib/project-links";

export type SectionModule = OverridableModule | "projects";

/**
 * Project section registry: every built page of a project workspace, then the
 * menu groups that show them. A new page is one entry here plus its place in a
 * group; pages that are not built are left out (no placeholders in the menu).
 */
export interface ProjectSection {
  /** Route segment under /projects/[id]; "." is the overview index route. */
  segment: string;
  label: string;
  /** RBAC module whose `:read` permission gates this section. */
  module: SectionModule;
  /** "exact" for the index, "prefix" for sections with nested routes. */
  match: "exact" | "prefix";
  /** A labelled sub-list inside the group panel (the Financials views). */
  subgroup?: string;
  /**
   * Shown only while the project runs under PRINCE2 (migration 116). The six groups are
   * unchanged either way: a Standard project simply does not list these pages.
   */
  requiresPrince2?: boolean;
}

/** A named group of sections shown as a collapsible disclosure in the nav. */
export interface ProjectSectionGroup {
  key: string;
  label: string;
  sections: ProjectSection[];
}

const P = projectsMessages;
const F = financialsMessages;

const financialsView = (segment: string, label: string): ProjectSection => ({
  segment: `financials/${segment}`,
  label,
  module: "financials",
  match: "prefix",
  subgroup: P.financialsSection,
});

export const projectSections: ProjectSection[] = [
  { segment: ".", label: P.charterSection, module: "projects", match: "exact" },
  {
    segment: "requirements",
    label: P.requirementsSection,
    module: "requirements",
    match: "prefix",
  },
  { segment: "objectives", label: P.objectivesSection, module: "objectives", match: "prefix" },
  {
    segment: "deliverables",
    label: P.deliverablesSection,
    module: "key-deliverables",
    match: "prefix",
  },
  {
    segment: "deliverables/canvas",
    label: P.requirementsBoardSection,
    module: "requirements",
    match: "prefix",
  },
  {
    segment: "stakeholders",
    label: P.stakeholderCommsSection,
    module: "stakeholders",
    match: "prefix",
  },
  {
    segment: "stakeholders/matrix",
    label: stakeholdersMessages.matrix.title,
    module: "stakeholders",
    match: "prefix",
  },
  {
    segment: "responsibility",
    label: P.responsibilitySection,
    module: "stakeholders",
    match: "prefix",
  },
  { segment: "suppliers", label: P.suppliersSection, module: "suppliers", match: "prefix" },
  {
    segment: "daily-activities",
    label: P.dailyActivitiesSection,
    module: "daily-activities",
    match: "prefix",
  },
  { segment: "todos", label: P.todoAlertsMenuSection, module: "todo-items", match: "prefix" },
  { segment: "calendar", label: P.calendarSection, module: "todo-items", match: "prefix" },
  { segment: "keywords", label: P.keywordsSection, module: "keywords", match: "prefix" },
  {
    segment: "questions-answers",
    label: P.questionsAnswersSection,
    module: "questions-answers",
    match: "prefix",
  },
  { segment: "parking-lot", label: P.parkingLotSection, module: "parking-lot", match: "prefix" },
  {
    segment: "assumptions-constraints",
    label: P.assumptionsConstraintsSection,
    module: "assumptions-constraints",
    match: "prefix",
  },
  {
    segment: "risks-issues",
    label: P.risksIssuesSection,
    module: "risks-issues",
    match: "prefix",
  },
  { segment: "decisions", label: P.decisionsSection, module: "decisions", match: "prefix" },
  {
    segment: "governance/stages",
    label: governanceMessages.stages.section,
    module: "governance",
    match: "prefix",
    requiresPrince2: true,
  },
  {
    segment: "governance/products",
    label: governanceMessages.products.section,
    module: "governance",
    match: "prefix",
    requiresPrince2: true,
  },
  {
    segment: "governance/quality",
    label: governanceMessages.quality.section,
    module: "governance",
    match: "prefix",
    requiresPrince2: true,
  },
  {
    segment: "governance/benefits",
    label: governanceMessages.benefits.section,
    module: "governance",
    match: "prefix",
    requiresPrince2: true,
  },
  {
    segment: "governance/lessons",
    label: governanceMessages.lessons.section,
    module: "governance",
    match: "prefix",
    requiresPrince2: true,
  },
  {
    segment: "governance/reports",
    label: governanceMessages.reports.section,
    module: "governance",
    match: "prefix",
  },
  { segment: "whiteboard", label: P.whiteboardSection, module: "whiteboard", match: "prefix" },
  { segment: "bpmn", label: P.bpmnSection, module: "bpmn", match: "prefix" },
  { segment: "meetings", label: P.meetingsSection, module: "meetings", match: "prefix" },
  { segment: "boards", label: P.boardsSection, module: "boards", match: "prefix" },
  { segment: "checklists", label: P.checklistsSection, module: "checklists", match: "prefix" },
  { segment: "notes", label: P.notesSection, module: "notes", match: "prefix" },
  financialsView("budget", F.budgetTab),
  financialsView("monitoring", F.monitoringTab),
  financialsView("documents", F.documentsTab),
  financialsView("settings", F.settings),
  financialsView("project-math", F.projectMath.title),
];

function sectionsIn(segments: readonly string[]): ProjectSection[] {
  return segments.map((segment) => {
    const section = projectSections.find((s) => s.segment === segment);
    if (!section) throw new Error(`Unknown project section: ${segment}`);
    return section;
  });
}

const G = P.sectionGroups;

/** The client's six menu groups, each listing its pages in the client's order. */
export const projectSectionGroups: ProjectSectionGroup[] = [
  {
    key: "strategy",
    label: G.strategy,
    sections: sectionsIn([
      ".",
      "objectives",
      "financials/budget",
      "financials/monitoring",
      "financials/documents",
      "financials/settings",
      "financials/project-math",
    ]),
  },
  {
    key: "requirements",
    label: G.requirements,
    sections: sectionsIn(["deliverables", "requirements", "deliverables/canvas"]),
  },
  {
    key: "execution",
    label: G.execution,
    sections: sectionsIn(["boards", "checklists", "daily-activities", "todos", "calendar"]),
  },
  {
    key: "governance",
    label: G.governance,
    sections: sectionsIn([
      "decisions",
      "risks-issues",
      "assumptions-constraints",
      "parking-lot",
      "questions-answers",
      "governance/stages",
      "governance/products",
      "governance/quality",
      "governance/benefits",
      "governance/lessons",
      "governance/reports",
    ]),
  },
  {
    key: "workspace",
    label: G.workspace,
    sections: sectionsIn(["whiteboard", "bpmn", "meetings", "notes"]),
  },
  {
    key: "communication",
    label: G.communication,
    sections: sectionsIn([
      "stakeholders/matrix",
      "stakeholders",
      "responsibility",
      "suppliers",
      "keywords",
    ]),
  },
];

/**
 * The groups as one project sees them. The six groups and their order never change; a project
 * that is not on PRINCE2 simply does not list the pages that only exist under it (ADR-0065).
 */
export function projectSectionGroupsFor(governanceMode: string): ProjectSectionGroup[] {
  if (governanceMode === "PRINCE2") return projectSectionGroups;
  return projectSectionGroups.map((group) => ({
    ...group,
    sections: group.sections.filter((section) => !section.requiresPrince2),
  }));
}

export interface SectionRun {
  subgroup?: string;
  sections: ProjectSection[];
}

/** Consecutive sections of a group that share a sub-list label, in order. */
export function sectionRuns(sections: readonly ProjectSection[]): SectionRun[] {
  const runs: SectionRun[] = [];
  for (const section of sections) {
    const last = runs.at(-1);
    if (last && last.subgroup === section.subgroup) last.sections.push(section);
    else runs.push({ subgroup: section.subgroup, sections: [section] });
  }
  return runs;
}

export function sectionHref(projectId: number, section: ProjectSection): string {
  return section.segment === "."
    ? projectOverviewHref(projectId)
    : `${projectOverviewHref(projectId)}/${section.segment}`;
}

/** The nav link: a Financials view keeps the open financial (?f=<id>) when switching views. */
export function sectionLinkHref(
  projectId: number,
  section: ProjectSection,
  financialId: string | null,
): string {
  const href = sectionHref(projectId, section);
  return financialId && /^\d+$/.test(financialId) && section.segment.startsWith("financials/")
    ? `${href}?f=${financialId}`
    : href;
}

function routeMatches(path: string, projectId: number, section: ProjectSection): boolean {
  const href = sectionHref(projectId, section);
  if (section.match === "exact") return path === href;
  return path === href || path.startsWith(`${href}/`);
}

/** A section nested under another (the canvas under deliverables) is current on its own routes. */
export function isCurrentSection(
  pathname: string,
  projectId: number,
  section: ProjectSection,
): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (!routeMatches(path, projectId, section)) return false;
  return !projectSections.some(
    (nested) =>
      nested.segment.startsWith(`${section.segment}/`) && routeMatches(path, projectId, nested),
  );
}

/**
 * Returns true when any section in the group is the current route.
 * Used by the disclosure nav to keep a group open when one of its sections
 * is active.
 */
export function isGroupActive(
  pathname: string,
  projectId: number,
  group: ProjectSectionGroup,
): boolean {
  return group.sections.some((s) => isCurrentSection(pathname, projectId, s));
}

/** Serialisable map of overridable modules → whether the actor has `<module>:read`. */
export function allowedModulesMap(allows: (p: Permission) => boolean): Record<string, boolean> {
  return Object.fromEntries(OVERRIDABLE_MODULES.map((m) => [m, allows(`${m}:read`)]));
}

/** Filters project nav groups by allowed `<module>:read`, dropping empty groups. */
export function visibleSectionGroups(
  allowedSections?: Readonly<Record<string, boolean>>,
  groups: readonly ProjectSectionGroup[] = projectSectionGroups,
): ProjectSectionGroup[] {
  if (!allowedSections) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      sections: group.sections.filter((s) => allowedSections[s.module] !== false),
    }))
    .filter((group) => group.sections.length > 0);
}
