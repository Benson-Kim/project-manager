import { toDateInput } from "@/lib/format";
import type { RiskIssueRow } from "./risk-issue";

export interface BoardDecisionFormValues {
  decisionId: string;
  decisionSummary: string;
  decisionDate: string;
  approvedBy: string;
}

type SavedDecision = Pick<
  RiskIssueRow,
  "DecisionId" | "DecisionSummary" | "DecisionDate" | "ApprovedBy"
>;

/**
 * What the board decision form shows for what has been entered. Taking a saved
 * decision off shows its summary, date and approver empty, because a save clears
 * them too; choosing a decision again brings them back. Anything typed since
 * stays on screen.
 */
export function shownBoardDecision(
  entered: BoardDecisionFormValues,
  saved: SavedDecision,
): BoardDecisionFormValues {
  const removesSavedDecision =
    entered.decisionId === "" &&
    saved.DecisionId !== null &&
    entered.decisionSummary === (saved.DecisionSummary ?? "") &&
    entered.decisionDate === toDateInput(saved.DecisionDate) &&
    entered.approvedBy === (saved.ApprovedBy ?? "");
  return removesSavedDecision
    ? { decisionId: "", decisionSummary: "", decisionDate: "", approvedBy: "" }
    : entered;
}
