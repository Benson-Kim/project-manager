import { toDateInput } from "@/lib/format";
import type { RiskIssueRow } from "./risk-issue";

interface DecisionDetails {
  decisionSummary: string;
  decisionDate: string;
  approvedBy: string;
}

export interface BoardDecisionForm extends DecisionDetails {
  decisionId: string;
  /** The saved details emptied when their decision was taken off, kept until a decision is chosen. */
  setAside: DecisionDetails | null;
}

type SavedDecision = Pick<
  RiskIssueRow,
  "DecisionId" | "DecisionSummary" | "DecisionDate" | "ApprovedBy"
>;

const NO_DETAILS: DecisionDetails = { decisionSummary: "", decisionDate: "", approvedBy: "" };

const detailsOf = ({ decisionSummary, decisionDate, approvedBy }: DecisionDetails) => ({
  decisionSummary,
  decisionDate,
  approvedBy,
});

const sameDetails = (a: DecisionDetails, b: DecisionDetails) =>
  a.decisionSummary === b.decisionSummary &&
  a.decisionDate === b.decisionDate &&
  a.approvedBy === b.approvedBy;

/** The form as the record holds it. */
export function savedBoardDecision(saved: SavedDecision): BoardDecisionForm {
  return {
    decisionId: saved.DecisionId ? String(saved.DecisionId) : "",
    decisionSummary: saved.DecisionSummary ?? "",
    decisionDate: toDateInput(saved.DecisionDate),
    approvedBy: saved.ApprovedBy ?? "",
    setAside: null,
  };
}

/**
 * The form after the decision picker changes. Taking a saved decision off empties
 * its summary, date and approver, because a save clears them too; choosing a
 * decision again brings them back while the fields are still empty. Anything
 * typed stays.
 */
export function chooseBoardDecision(
  form: BoardDecisionForm,
  decisionId: string,
  saved: SavedDecision,
): BoardDecisionForm {
  if (decisionId === "") {
    const stored = savedBoardDecision(saved);
    return stored.decisionId !== "" && sameDetails(form, stored)
      ? { decisionId, ...NO_DETAILS, setAside: detailsOf(form) }
      : { ...form, decisionId };
  }
  const details = form.setAside && sameDetails(form, NO_DETAILS) ? form.setAside : detailsOf(form);
  return { decisionId, ...details, setAside: null };
}
