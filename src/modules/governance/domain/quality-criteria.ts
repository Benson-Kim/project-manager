import type { ReportType } from "../schemas/report";

/**
 * What each document has to satisfy before it goes to the board, and what its overview page says
 * it is for. The editor shows the criteria as a checklist and the gate refuses to release a
 * report as Final while one is unticked, which is the method's own quality review carried out on
 * the document rather than on the product.
 *
 * The wording is the method's, not any one organisation's: nothing here carries a house style.
 */

export interface ReportTemplateGuide {
  /** The document's full name, as the title page prints it. */
  name: string;
  /** What this document is for, one or two sentences. */
  purpose: string;
  /** What it contains, in the order the body lays it out. */
  contents: string;
  /** Which other management products it is built from. */
  derivedFrom: string;
  /** The criteria the author ticks before releasing it. */
  qualityCriteria: readonly string[];
}

export const REPORT_GUIDES: Record<ReportType, ReportTemplateGuide> = {
  CKR: {
    name: "Checkpoint Report",
    purpose:
      "Reports the progress of one work package to the project manager at the agreed frequency.",
    contents:
      "Date and period covered, follow-ups from earlier periods, the products worked on this period and planned for the next, quality management, lessons identified, work package tolerance status, and the issues and risks raised.",
    derivedFrom:
      "The work package, the team plan and its actuals, and the previous checkpoint report.",
    qualityCriteria: [
      "Every product named is one the work package actually covers",
      "The dates completed are the dates the work was finished, not the dates it was reported",
      "The tolerance status says plainly whether the work package is still within tolerance",
      "Anything escalated to the project manager appears in the issues and risks section",
      "The next period is a forecast the team can be held to, not a restatement of the plan",
    ],
  },
  HGR: {
    name: "Highlight Report",
    purpose:
      "Gives the project board a summary of the stage's progress at the frequency the board asked for.",
    contents:
      "Status summary, the work packages and products of this period and the next, corrective actions taken and planned, project and stage tolerance status, requests for change, key issues and risks, and lessons where they are worth reporting.",
    derivedFrom:
      "The project initiation documentation, the checkpoint reports, the issue, quality and risk registers, the stage plan and its actuals, and the communication approach.",
    qualityCriteria: [
      "The status summary is an honest reading, not a restatement of the plan",
      "Both tolerance sections are answered, at project and at stage level",
      "Every exception that has been escalated is named here",
      "Requests for change carry enough for the board to decide, or say what is still needed",
      "The report covers the whole period since the last one, with no gap",
    ],
  },
  ESR: {
    name: "End Stage Report",
    purpose:
      "Reports the stage just finished to the project board, so it can decide whether to authorise the next one.",
    contents:
      "The project manager's report, a review of the business case, of the project and stage objectives and of team performance, a lessons report, issues and risks, the forecast, the review of products, any phased handover, and the follow-on action recommendations.",
    derivedFrom:
      "The stage plan and its actuals, the business case, the quality register, the issue and risk registers, the lessons log and the benefits records.",
    qualityCriteria: [
      "The business case review compares against the version the board approved",
      "Benefits achieved to date are measured figures, not expectations restated",
      "The review of products accounts for every product the stage was to deliver",
      "Any off-specification is recorded, with what was decided about it",
      "The forecast for the next stage is current, and its tolerances are stated",
      "Follow-on action recommendations name an owner and a date",
    ],
  },
  EPR: {
    name: "End Project Report",
    purpose:
      "Reports the whole project to the project board as it closes, so the board can confirm the project may be closed.",
    contents:
      "The project manager's report, a review of the business case, of the project objectives and of team performance, a lessons report, issues and risks still open, the review of products, the project product handover, and the follow-on action recommendations.",
    derivedFrom:
      "The project initiation documentation, the business case, the benefits records, the quality register, the issue and risk registers and the lessons log.",
    qualityCriteria: [
      "The business case review compares against the version the board approved",
      "Every product the project was to deliver is accounted for, accepted or not",
      "Issues and risks still open are handed on as follow-on actions, not left hanging",
      "The handover names who is taking the project product and on what terms",
      "The lessons are written so another project can act on them",
    ],
  },
  EXR: {
    name: "Exception Report",
    purpose:
      "Tells the project board that a plan is forecast to go outside its tolerance, and asks for a decision.",
    contents:
      "The exception, its cause, its consequences, the options, a recommendation and the lessons.",
    derivedFrom:
      "The current plan and its actuals, the issue and risk registers, and the tolerances set.",
    qualityCriteria: [
      "The exception names which tolerance is forecast to be breached, and by how much",
      "The cause is the cause, not the symptom that revealed it",
      "At least two options are given, with the consequences of each",
      "The recommendation says which option is recommended and why",
      "The board has everything it needs to decide without asking for more",
    ],
  },
  ISR: {
    name: "Issue Report",
    purpose:
      "Records one issue being handled formally: what it is, what it would cost, and what was decided.",
    contents:
      "The issue reference, type, date raised, who raised it, the author, the description, impact analysis, recommendation, priority and severity, the decision, its date, who approved it and the closure date.",
    derivedFrom: "The issue register entry and the impact analysis carried out on it.",
    qualityCriteria: [
      "The issue type is one the change approach recognises",
      "The impact analysis covers time, cost, quality, scope, benefit and risk",
      "The recommendation follows from the analysis rather than preceding it",
      "The decision names who took it and when",
      "The register entry and this report say the same thing",
    ],
  },
  LER: {
    name: "Lessons Report",
    purpose:
      "Passes what this project learned to the organisation, so other projects do not learn it again.",
    contents:
      "An executive summary, an overall review, a review of useful measures, and the table of significant lessons.",
    derivedFrom:
      "The lessons log, the quality register, the issue and risk registers, and the plans with their actuals.",
    qualityCriteria: [
      "Every lesson says what happened, what it caused and what to do differently",
      "Estimates are compared against actuals where the figures exist",
      "A lesson that was seen coming says which risk saw it",
      "The recommendations are addressed to someone who can act on them",
      "Nothing here is a complaint; every entry is usable by another project",
    ],
  },
  PID: {
    name: "Project Initiation Documentation",
    purpose:
      "Gathers what the project is, why it is worth doing and how it will be run, as the board approved it.",
    contents:
      "The project definition, the business case, the approach, the management team, the quality, risk, change and communication approaches, the plan summary and the tailoring.",
    derivedFrom:
      "The project brief, the project plan, the business case, the registers and the approaches agreed at initiation.",
    qualityCriteria: [
      "The project definition says what is in scope and what is out of it",
      "The business case states the expected benefits and how they will be measured",
      "Every board role is named with a person against it",
      "Each approach says who does what, and when",
      "The tailoring says what was left out of the method and why",
    ],
  },
  PSR: {
    name: "Status Pack",
    purpose:
      "Tells the sponsor, and the client when it is shared, where the project stands and what it needs from them.",
    contents:
      "An executive summary, the overall and per-area status, progress, what was done this period and what comes next, the milestones, the key risks, and the decisions needed.",
    derivedFrom:
      "The work breakdown and its milestones, the risks and issues register, and the project's budget figures.",
    qualityCriteria: [
      "The overall status matches what the schedule, budget, scope and risk sections say",
      "Every amber or red area says what is being done about it",
      "The milestones show their real dates, not the planned ones where they slipped",
      "Each decision needed names who has to make it and by when",
      "Nothing marked internal is in a pack shared with the client",
    ],
  },
};

/** The criteria for one report type, as unticked checklist entries. */
export function qualityCriteriaFor(reportType: ReportType): { text: string; met: boolean }[] {
  return REPORT_GUIDES[reportType].qualityCriteria.map((text) => ({ text, met: false }));
}

/** Whether every criterion has been ticked, which is the gate before a report may go Final. */
export function qualityGatePassed(criteria: readonly { text: string; met: boolean }[]): boolean {
  return criteria.length > 0 && criteria.every((criterion) => criterion.met);
}

/** The criteria still unticked, which is what the editor shows when the gate refuses. */
export function unmetCriteria(criteria: readonly { text: string; met: boolean }[]): string[] {
  return criteria.filter((criterion) => !criterion.met).map((criterion) => criterion.text);
}
